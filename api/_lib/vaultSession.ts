import crypto from 'node:crypto';
import type { VercelRequest } from '@vercel/node';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { HttpError } from './firebaseAdmin.js';

interface BaseTokenPayload {
  kind: 'pin' | 'vault' | 'folder' | 'bio_challenge';
  uid: string;
  epoch?: number;
  exp: number;
}

export interface PinProofPayload extends BaseTokenPayload {
  kind: 'pin';
  pinVerified: true;
}

export interface VaultSessionPayload extends BaseTokenPayload {
  kind: 'vault';
  pinVerified: true;
  faceVerified: true;
}

export interface FolderTokenPayload extends BaseTokenPayload {
  kind: 'folder';
  folderId: string;
}

export interface BioChallengePayload extends BaseTokenPayload {
  kind: 'bio_challenge';
  templateId: string;
  templateVersion: number;
  challenges: string[];
  nonce: string;
}

export function getVaultSessionSecret(): string {
  const secret = (process.env.VAULT_SESSION_SECRET || '').trim();
  if (secret.length < 32) {
    throw new HttpError(
      503,
      'VAULT_SESSION_SECRET (min 32 chars) is not configured on the server.',
      'VAULT_SESSION_SECRET_MISSING'
    );
  }
  return secret;
}

function signTokenPayload<T extends BaseTokenPayload>(payload: T): string {
  const secret = getVaultSessionSecret();
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyTokenString<T extends BaseTokenPayload>(
  token: string,
  expectedKind: T['kind'],
  expectedUid: string
): T {
  const secret = getVaultSessionSecret();
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new HttpError(403, 'Malformed vault authorization token.', 'INVALID_VAULT_TOKEN');
  }
  const [encoded, providedSig] = parts;
  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new HttpError(403, 'Invalid vault authorization signature.', 'INVALID_VAULT_TOKEN');
  }

  let payload: T;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
  } catch {
    throw new HttpError(403, 'Unreadable vault authorization payload.', 'INVALID_VAULT_TOKEN');
  }

  if (payload.kind !== expectedKind || payload.uid !== expectedUid) {
    throw new HttpError(403, 'Vault token scope mismatch.', 'INVALID_VAULT_TOKEN');
  }

  if (!Number.isFinite(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) {
    throw new HttpError(
      403,
      'Vault verification session has expired. Re-verify PIN and face.',
      'VAULT_SESSION_EXPIRED'
    );
  }

  return payload;
}

export async function getVaultSessionEpoch(db: Firestore): Promise<number> {
  if (!db || typeof db.collection !== 'function') return 1;
  try {
    const col = db.collection('securitySettings');
    if (!col || typeof col.doc !== 'function') return 1;
    const snap = await col.doc('vaultSecurity').get();
    if (!snap || !snap.exists) return 1;
    const val = snap.data()?.vaultSessionEpoch;
    return typeof val === 'number' && Number.isFinite(val) && val >= 1 ? val : 1;
  } catch {
    return 1;
  }
}

export async function bumpVaultSessionEpoch(
  db: Firestore,
  extraSettingsFields: Record<string, unknown> = {}
): Promise<number> {
  const current = await getVaultSessionEpoch(db);
  const nextEpoch = current + 1;
  await db.collection('securitySettings').doc('vaultSecurity').set(
    {
      ...extraSettingsFields,
      vaultSessionEpoch: nextEpoch,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  return nextEpoch;
}

export async function assertEpochCurrent(
  db: Firestore,
  payload: BaseTokenPayload
): Promise<void> {
  if (typeof payload.epoch !== 'number') return;
  const currentEpoch = await getVaultSessionEpoch(db);
  if (payload.epoch !== currentEpoch) {
    throw new HttpError(
      403,
      'Previous Vault session was invalidated after credential changes. Re-verify PIN and face.',
      'VAULT_SESSION_REVOKED'
    );
  }
}

export function issuePinProofToken(uid: string, ttlSeconds = 600, epoch = 1): string {
  return signTokenPayload<PinProofPayload>({
    kind: 'pin',
    uid,
    pinVerified: true,
    epoch,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  });
}

export function verifyPinProofHeader(req: VercelRequest, expectedUid: string): PinProofPayload {
  const raw = req.headers['x-pin-token'];
  const token = Array.isArray(raw) ? raw[0] : raw;
  if (!token || !token.trim()) {
    throw new HttpError(
      403,
      'Server-verified PIN proof token is required before face verification.',
      'PIN_VERIFICATION_REQUIRED'
    );
  }
  const payload = verifyTokenString<PinProofPayload>(token.trim(), 'pin', expectedUid);
  if (!payload.pinVerified) {
    throw new HttpError(403, 'PIN verification incomplete.', 'PIN_VERIFICATION_REQUIRED');
  }
  return payload;
}

export function issueBiometricChallengeToken(params: {
  uid: string;
  templateId: string;
  templateVersion: number;
  challenges: string[];
  epoch: number;
  ttlSeconds?: number;
}): string {
  return signTokenPayload<BioChallengePayload>({
    kind: 'bio_challenge',
    uid: params.uid,
    templateId: params.templateId,
    templateVersion: params.templateVersion,
    challenges: params.challenges,
    nonce: crypto.randomBytes(12).toString('hex'),
    epoch: params.epoch,
    exp: Math.floor(Date.now() / 1000) + (params.ttlSeconds ?? 120),
  });
}

export function verifyBiometricChallengeToken(
  token: string,
  expectedUid: string
): BioChallengePayload {
  if (!token || !token.trim()) {
    throw new HttpError(
      403,
      'Signed verification challenge token is required.',
      'CHALLENGE_TOKEN_REQUIRED'
    );
  }
  return verifyTokenString<BioChallengePayload>(token.trim(), 'bio_challenge', expectedUid);
}

export function issueVaultSessionToken(uid: string, ttlSeconds = 1800, epoch = 1): string {
  return signTokenPayload<VaultSessionPayload>({
    kind: 'vault',
    uid,
    pinVerified: true,
    faceVerified: true,
    epoch,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  });
}

export function verifyVaultSessionHeader(
  req: VercelRequest,
  expectedUid: string
): VaultSessionPayload {
  const raw = req.headers['x-vault-session'];
  const token = Array.isArray(raw) ? raw[0] : raw;
  if (!token || !token.trim()) {
    throw new HttpError(
      403,
      'Private Vault access requires verified PIN and face recognition session authorization.',
      'VAULT_VERIFICATION_REQUIRED'
    );
  }
  const payload = verifyTokenString<VaultSessionPayload>(token.trim(), 'vault', expectedUid);
  if (!payload.pinVerified || !payload.faceVerified) {
    throw new HttpError(
      403,
      'Incomplete Private Vault verification state.',
      'VAULT_VERIFICATION_REQUIRED'
    );
  }
  return payload;
}

export function issueFolderAccessToken(
  uid: string,
  folderId: string,
  ttlSeconds = 1800,
  epoch = 1
): string {
  return signTokenPayload<FolderTokenPayload>({
    kind: 'folder',
    uid,
    folderId,
    epoch,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  });
}

export async function verifyFolderAccessIfProtected(params: {
  req: VercelRequest;
  db: Firestore;
  uid: string;
  folderId: string;
}): Promise<void> {
  const { req, db, uid, folderId } = params;
  const folderSnap = await db.collection('privateFolders').doc(folderId).get();
  if (!folderSnap.exists) {
    throw new HttpError(404, 'Target private folder does not exist.', 'FOLDER_NOT_FOUND');
  }

  const data = folderSnap.data()!;
  const lockUntil = data.lockUntil;
  if (lockUntil && typeof lockUntil.toMillis === 'function' && lockUntil.toMillis() > Date.now()) {
    throw new HttpError(
      423,
      'Private folder is locked for 5 minutes due to repeated failed PIN attempts.',
      'FOLDER_LOCKED'
    );
  }

  if (data.hasPin === true) {
    const raw = req.headers['x-folder-token'];
    const token = Array.isArray(raw) ? raw[0] : raw;
    if (!token || !token.trim()) {
      throw new HttpError(
        403,
        'Folder PIN verification is required to access this protected folder.',
        'FOLDER_PIN_REQUIRED'
      );
    }
    const payload = verifyTokenString<FolderTokenPayload>(token.trim(), 'folder', uid);
    await assertEpochCurrent(db, payload);
    if (payload.folderId !== folderId) {
      throw new HttpError(403, 'Folder token does not match requested folder.', 'FOLDER_PIN_REQUIRED');
    }
  }
}

export function hashPinScrypt(pin: string): { salt: string; hash: string; algorithm: 'scrypt-v1' } {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return { salt, hash: derived, algorithm: 'scrypt-v1' };
}

export function verifyPinScrypt(pin: string, salt: string, expectedHashHex: string): boolean {
  if (!salt || !expectedHashHex || expectedHashHex.length % 2 !== 0 || !/^[a-f0-9]+$/i.test(expectedHashHex)) {
    return false;
  }
  try {
    const derived = crypto.scryptSync(pin, salt, 64, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
