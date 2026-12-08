import crypto from 'node:crypto';
import type { VercelRequest } from '@vercel/node';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { HttpError } from './firebaseAdmin.js';
import { getVaultSessionSecret, hashPinScrypt, verifyPinScrypt } from './vaultSession.js';

export { hashPinScrypt, verifyPinScrypt };

export const SHARED_PRIVATE_SECURITY_COLLECTION = 'sharedPrivateSecurity';
export const SHARED_PRIVATE_SECURITY_DOC = 'config';
export const SHARED_PRIVATE_FOLDERS_COLLECTION = 'sharedPrivateFolders';
export const SHARED_PRIVATE_MEDIA_COLLECTION = 'sharedPrivateMedia';
export const SHARED_PRIVATE_SECRETS_COLLECTION = 'sharedPrivateFolderSecrets';
export const SHARED_PRIVATE_EVENTS_COLLECTION = 'sharedPrivateSecurityEvents';
export const SHARED_PRIVATE_MASTER_SECRET_DOC = 'masterPin';

export const SHARED_PRIVATE_SESSION_TTL_SECONDS = 1800; // 30 minutes
export const SHARED_PRIVATE_MAX_PIN_ATTEMPTS = 3;
export const SHARED_PRIVATE_LOCK_DURATION_MS = 5 * 60 * 1000;

export interface SharedPrivateMasterPayload {
  kind: 'shared_private_master';
  scope: 'shared_private';
  epoch: number;
  iat: number;
  exp: number;
}

export interface SharedPrivateFolderPayload {
  kind: 'shared_private_folder';
  scope: 'shared_private';
  folderId: string;
  epoch: number;
  folderEpoch: number;
  iat: number;
  exp: number;
}

export type SharedPrivateSecurityEventType =
  | 'master_pin_configured'
  | 'master_pin_changed'
  | 'master_pin_recovered'
  | 'master_pin_success'
  | 'master_pin_failed'
  | 'master_pin_locked'
  | 'session_revoked'
  | 'folder_created'
  | 'folder_renamed'
  | 'folder_deleted'
  | 'folder_pin_configured'
  | 'folder_pin_changed'
  | 'folder_pin_removed'
  | 'folder_pin_success'
  | 'folder_pin_failed'
  | 'folder_locked'
  | 'media_uploaded'
  | 'media_deleted'
  | 'unauthorized_access_attempt';

// In-memory burst rate limiter keyed by salted IP hash + bucket (never stores raw IP or PIN)
const rateBuckets = new Map<string, { count: number; resetAtMs: number }>();
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_WINDOW = 10;

export function resetSharedPrivateRateLimiterForTests(): void {
  rateBuckets.clear();
}

export function getSharedPrivateSigningSecret(): string {
  const dedicated = (process.env.SHARED_PRIVATE_SESSION_SECRET || '').trim();
  if (dedicated.length >= 32) {
    return dedicated;
  }
  const vaultSecret = getVaultSessionSecret();
  // Cryptographically domain-separated HMAC key so Private Vault tokens can never verify here
  return crypto
    .createHmac('sha256', vaultSecret)
    .update('djv:shared-private:isolated-domain-key:v1')
    .digest('hex');
}

function signSharedToken<T extends SharedPrivateMasterPayload | SharedPrivateFolderPayload>(
  payload: T
): string {
  const secret = getSharedPrivateSigningSecret();
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySharedToken<T extends SharedPrivateMasterPayload | SharedPrivateFolderPayload>(
  token: string,
  expectedKind: T['kind']
): T {
  const secret = getSharedPrivateSigningSecret();
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new HttpError(
      403,
      'Malformed Shared Private authorization token.',
      'INVALID_SHARED_PRIVATE_TOKEN'
    );
  }
  const [encoded, providedSig] = parts;
  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new HttpError(
      403,
      'Invalid Shared Private authorization signature.',
      'INVALID_SHARED_PRIVATE_TOKEN'
    );
  }

  let payload: T;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
  } catch {
    throw new HttpError(
      403,
      'Unreadable Shared Private authorization token.',
      'INVALID_SHARED_PRIVATE_TOKEN'
    );
  }

  if (payload.scope !== 'shared_private' || payload.kind !== expectedKind) {
    throw new HttpError(
      403,
      'Shared Private token scope mismatch.',
      'SHARED_PRIVATE_SCOPE_MISMATCH'
    );
  }

  if (!Number.isFinite(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) {
    throw new HttpError(
      403,
      'Shared Private session has expired. Re-enter the Shared Private PIN.',
      'SHARED_PRIVATE_SESSION_EXPIRED'
    );
  }

  return payload;
}

export function enforcePinRateLimit(req: VercelRequest, bucketKey: string): void {
  const forwarded = req.headers?.['x-forwarded-for'];
  const rawIp = Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
      ? forwarded.split(',')[0]
      : req.socket?.remoteAddress || 'unknown';

  const ipHash = crypto
    .createHash('sha256')
    .update(`djv-sp-rl:${rawIp.trim()}:${bucketKey}`)
    .digest('hex')
    .slice(0, 24);

  const now = Date.now();
  const entry = rateBuckets.get(ipHash);
  if (!entry || entry.resetAtMs <= now) {
    rateBuckets.set(ipHash, { count: 1, resetAtMs: now + RATE_WINDOW_MS });
    return;
  }

  if (entry.count >= RATE_MAX_PER_WINDOW) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAtMs - now) / 1000));
    throw new HttpError(
      429,
      `Too many PIN attempts. Try again in ${retryAfterSec} seconds.`,
      'RATE_LIMITED'
    );
  }

  entry.count += 1;
}

export async function getSharedPrivateSessionEpoch(db: Firestore): Promise<number> {
  const snap = await db
    .collection(SHARED_PRIVATE_SECURITY_COLLECTION)
    .doc(SHARED_PRIVATE_SECURITY_DOC)
    .get();
  if (!snap.exists) return 1;
  const val = snap.data()?.sessionEpoch;
  return typeof val === 'number' && Number.isFinite(val) && val >= 1 ? val : 1;
}

export async function bumpSharedPrivateSessionEpoch(
  db: Firestore,
  extraFields: Record<string, unknown> = {}
): Promise<number> {
  const current = await getSharedPrivateSessionEpoch(db);
  const nextEpoch = current + 1;
  await db
    .collection(SHARED_PRIVATE_SECURITY_COLLECTION)
    .doc(SHARED_PRIVATE_SECURITY_DOC)
    .set(
      {
        ...extraFields,
        sessionEpoch: nextEpoch,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  return nextEpoch;
}

export function issueSharedPrivateMasterToken(
  epoch: number,
  ttlSeconds = SHARED_PRIVATE_SESSION_TTL_SECONDS
): { token: string; expiresAt: number } {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + ttlSeconds;
  const token = signSharedToken<SharedPrivateMasterPayload>({
    kind: 'shared_private_master',
    scope: 'shared_private',
    epoch,
    iat: now,
    exp,
  });
  return { token, expiresAt: exp * 1000 };
}

export function issueSharedPrivateFolderToken(params: {
  folderId: string;
  epoch: number;
  folderEpoch: number;
  ttlSeconds?: number;
}): { token: string; expiresAt: number } {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + (params.ttlSeconds ?? SHARED_PRIVATE_SESSION_TTL_SECONDS);
  const token = signSharedToken<SharedPrivateFolderPayload>({
    kind: 'shared_private_folder',
    scope: 'shared_private',
    folderId: params.folderId,
    epoch: params.epoch,
    folderEpoch: params.folderEpoch,
    iat: now,
    exp,
  });
  return { token, expiresAt: exp * 1000 };
}

export async function verifySharedPrivateMasterHeader(
  req: VercelRequest,
  db: Firestore
): Promise<SharedPrivateMasterPayload> {
  const raw = req.headers?.['x-shared-private-session'];
  const token = Array.isArray(raw) ? raw[0] : raw;
  if (!token || !token.trim()) {
    throw new HttpError(
      403,
      'Shared Private master PIN authorization is required.',
      'SHARED_PRIVATE_PIN_REQUIRED'
    );
  }
  const payload = verifySharedToken<SharedPrivateMasterPayload>(
    token.trim(),
    'shared_private_master'
  );
  const currentEpoch = await getSharedPrivateSessionEpoch(db);
  if (payload.epoch !== currentEpoch) {
    throw new HttpError(
      403,
      'Shared Private session has been locked or revoked. Enter the Shared Private PIN again.',
      'SHARED_PRIVATE_SESSION_REVOKED'
    );
  }
  return payload;
}

export async function verifySharedPrivateFolderAccess(params: {
  req: VercelRequest;
  db: Firestore;
  folderId: string;
  masterEpoch: number;
}): Promise<{ folderSnap: FirebaseFirestore.DocumentSnapshot; folderData: Record<string, unknown> }> {
  const { req, db, folderId, masterEpoch } = params;
  const folderSnap = await db.collection(SHARED_PRIVATE_FOLDERS_COLLECTION).doc(folderId).get();
  if (!folderSnap.exists) {
    throw new HttpError(404, 'Shared Private folder not found.', 'FOLDER_NOT_FOUND');
  }

  const folderData = folderSnap.data()!;
  const lockUntil = folderData.lockUntil as { toMillis?: () => number } | null | undefined;
  if (lockUntil && typeof lockUntil.toMillis === 'function' && lockUntil.toMillis() > Date.now()) {
    throw new HttpError(
      423,
      'This Shared Private folder is locked for 5 minutes after 3 failed PIN attempts.',
      'FOLDER_LOCKED'
    );
  }

  if (folderData.hasPin === true) {
    const raw = req.headers?.['x-shared-private-folder'];
    const token = Array.isArray(raw) ? raw[0] : raw;
    if (!token || !token.trim()) {
      throw new HttpError(
        403,
        'Folder PIN verification is required to open this Shared Private folder.',
        'FOLDER_PIN_REQUIRED'
      );
    }
    const folderPayload = verifySharedToken<SharedPrivateFolderPayload>(
      token.trim(),
      'shared_private_folder'
    );
    if (folderPayload.epoch !== masterEpoch) {
      throw new HttpError(
        403,
        'Folder session was invalidated after Shared Private master PIN changes.',
        'SHARED_PRIVATE_SESSION_REVOKED'
      );
    }
    if (folderPayload.folderId !== folderId) {
      throw new HttpError(
        403,
        'Folder PIN token does not grant access to this folder.',
        'FOLDER_TOKEN_MISMATCH'
      );
    }
    const currentFolderEpoch =
      typeof folderData.pinEpoch === 'number' ? folderData.pinEpoch : 1;
    if (folderPayload.folderEpoch !== currentFolderEpoch) {
      throw new HttpError(
        403,
        'Folder PIN has changed. Re-enter the current folder PIN.',
        'FOLDER_TOKEN_REVOKED'
      );
    }
  }

  return { folderSnap, folderData };
}

export async function recordSharedPrivateEvent(
  db: Firestore,
  params: {
    type: SharedPrivateSecurityEventType;
    details: string;
    folderId?: string | null;
    folderName?: string | null;
    req?: VercelRequest;
  }
): Promise<void> {
  try {
    await db.collection(SHARED_PRIVATE_EVENTS_COLLECTION).add({
      type: params.type,
      details: params.details,
      folderId: params.folderId ?? null,
      folderName: params.folderName ?? null,
      timestamp: FieldValue.serverTimestamp(),
      userAgent: params.req?.headers?.['user-agent'] || null,
    });
  } catch {
    // Never crash core handler if audit logging encounters a transient error
  }
}
