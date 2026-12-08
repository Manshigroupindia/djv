import type { VercelRequest, VercelResponse } from '@vercel/node';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { getAdminDb, HttpError, verifyDirectorRequest } from './firebaseAdmin.js';
import { parseRequestBody, sendErrorResponse, sendJson } from './http.js';
import {
  createSharedPrivateAccessUrls,
  destroySharedPrivateAsset,
  isSharedPrivateCloudinaryConfigured,
  signSharedPrivateUpload,
  verifySharedPrivateUploadAsset,
} from './sharedPrivateCloudinary.js';
import {
  bumpSharedPrivateSessionEpoch,
  enforcePinRateLimit,
  getSharedPrivateSessionEpoch,
  getSharedPrivateSigningSecret,
  hashPinScrypt,
  issueSharedPrivateFolderToken,
  issueSharedPrivateMasterToken,
  recordSharedPrivateEvent,
  SHARED_PRIVATE_EVENTS_COLLECTION,
  SHARED_PRIVATE_FOLDERS_COLLECTION,
  SHARED_PRIVATE_LOCK_DURATION_MS,
  SHARED_PRIVATE_MASTER_SECRET_DOC,
  SHARED_PRIVATE_MAX_PIN_ATTEMPTS,
  SHARED_PRIVATE_MEDIA_COLLECTION,
  SHARED_PRIVATE_SECRETS_COLLECTION,
  SHARED_PRIVATE_SECURITY_COLLECTION,
  SHARED_PRIVATE_SECURITY_DOC,
  verifyPinScrypt,
  verifySharedPrivateFolderAccess,
  verifySharedPrivateMasterHeader,
} from './sharedPrivateSession.js';

const RECOVERY_REAUTH_MAX_AGE_SECONDS = 300;
const PIN_REGEX = /^\d{4}$/;

type SharedPrivatePostBody = {
  action?: unknown;
  pin?: unknown;
  currentPin?: unknown;
  folderId?: unknown;
  name?: unknown;
  mediaType?: unknown;
  accountKey?: unknown;
  fileName?: unknown;
  fileSize?: unknown;
  mimeType?: unknown;
  originalName?: unknown;
  cloudinaryPublicId?: unknown;
  format?: unknown;
  mediaId?: unknown;
  mediaIds?: unknown;
};

function assertValidFourDigitPin(pin: unknown, label = 'PIN'): string {
  if (typeof pin !== 'string' || !PIN_REGEX.test(pin)) {
    throw new HttpError(400, `${label} must be exactly 4 numeric digits.`, 'INVALID_PIN_FORMAT');
  }
  return pin;
}

function assertValidFolderName(name: unknown): string {
  if (typeof name !== 'string' || !name.trim()) {
    throw new HttpError(400, 'Folder name is required.', 'INVALID_FOLDER_NAME');
  }
  const trimmed = name.trim();
  if (trimmed.length > 120) {
    throw new HttpError(400, 'Folder name cannot exceed 120 characters.', 'INVALID_FOLDER_NAME');
  }
  return trimmed;
}

function toIsoTimestamp(value: unknown): string | null {
  if (!value) return null;
  if (typeof (value as { toDate?: unknown }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (value instanceof Date) return value.toISOString();
  return null;
}

function toMillisOrNull(value: unknown): number | null {
  if (!value) return null;
  if (typeof (value as { toMillis?: unknown }).toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis();
  }
  if (value instanceof Date) return value.getTime();
  return null;
}

function isRecentAuthTime(authTimeSeconds: unknown): boolean {
  if (typeof authTimeSeconds !== 'number' || !Number.isFinite(authTimeSeconds)) {
    return false;
  }
  const age = Math.floor(Date.now() / 1000) - authTimeSeconds;
  return age >= 0 && age <= RECOVERY_REAUTH_MAX_AGE_SECONDS;
}

function mapSharedMediaDoc(
  doc: FirebaseFirestore.DocumentSnapshot | FirebaseFirestore.QueryDocumentSnapshot,
  includeThumbnail: boolean
) {
  const data = doc.data()!;
  const type = data.type === 'video' ? 'video' : 'image';
  const format = typeof data.format === 'string' ? data.format : '';
  const publicId = typeof data.cloudinaryPublicId === 'string' ? data.cloudinaryPublicId : '';
  let thumbnailUrl: string | null = null;
  if (includeThumbnail && type === 'image' && publicId) {
    try {
      thumbnailUrl = createSharedPrivateAccessUrls('image', publicId, format, 120).previewUrl;
    } catch {
      thumbnailUrl = null;
    }
  }
  return {
    id: doc.id,
    folderId: typeof data.folderId === 'string' ? data.folderId : null,
    type,
    visibility: 'shared_private' as const,
    originalName: typeof data.originalName === 'string' ? data.originalName : 'Untitled Media',
    resourceType: type,
    cloudinaryPublicId: publicId,
    cloudinaryAccount:
      type === 'video' ? ('shared_private_videos' as const) : ('shared_private_photos' as const),
    publicUrl: null,
    thumbnailUrl,
    createdAt: toIsoTimestamp(data.createdAt),
    fileSize: typeof data.fileSize === 'number' ? data.fileSize : 0,
    format,
    width: typeof data.width === 'number' ? data.width : undefined,
    height: typeof data.height === 'number' ? data.height : undefined,
    duration: typeof data.duration === 'number' ? data.duration : undefined,
  };
}

async function handleGetAction(req: VercelRequest, res: VercelResponse, db: Firestore): Promise<void> {
  const rawAction = req.query?.action;
  const action = Array.isArray(rawAction) ? rawAction[0] : rawAction;

  if (!action || action === 'status') {
    const [configSnap, masterSecretSnap] = await Promise.all([
      db.collection(SHARED_PRIVATE_SECURITY_COLLECTION).doc(SHARED_PRIVATE_SECURITY_DOC).get(),
      db.collection(SHARED_PRIVATE_SECRETS_COLLECTION).doc(SHARED_PRIVATE_MASTER_SECRET_DOC).get(),
    ]);
    const data = configSnap.exists ? configSnap.data() || {} : {};
    const lockUntilMs = toMillisOrNull(data.lockUntil);
    const now = Date.now();
    const isLocked = Boolean(lockUntilMs && lockUntilMs > now);
    const failedAttempts = typeof data.failedAttempts === 'number' ? data.failedAttempts : 0;

    sendJson(res, 200, {
      ok: true,
      pinConfigured: Boolean(data.pinConfigured && masterSecretSnap.exists),
      locked: isLocked,
      lockedUntilMs: isLocked ? lockUntilMs : null,
      remainingAttempts: isLocked ? 0 : Math.max(0, SHARED_PRIVATE_MAX_PIN_ATTEMPTS - failedAttempts),
      cloudinary: isSharedPrivateCloudinaryConfigured(),
    });
    return;
  }

  if (action === 'securityEvents') {
    await verifyDirectorRequest(req);
    const snap = await db
      .collection(SHARED_PRIVATE_EVENTS_COLLECTION)
      .orderBy('timestamp', 'desc')
      .limit(150)
      .get();

    const events = snap.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        type: String(data.type || 'unauthorized_access_attempt'),
        details: String(data.details || ''),
        folderId: typeof data.folderId === 'string' ? data.folderId : null,
        folderName: typeof data.folderName === 'string' ? data.folderName : null,
        timestamp: toIsoTimestamp(data.timestamp),
        userAgent: typeof data.userAgent === 'string' ? data.userAgent : null,
      };
    });

    sendJson(res, 200, { ok: true, events });
    return;
  }

  if (action === 'folders') {
    await verifySharedPrivateMasterHeader(req, db);
    const [foldersSnap, mediaSnap] = await Promise.all([
      db.collection(SHARED_PRIVATE_FOLDERS_COLLECTION).orderBy('createdAt', 'desc').get(),
      db.collection(SHARED_PRIVATE_MEDIA_COLLECTION).get(),
    ]);

    const counts = new Map<string, number>();
    for (const mDoc of mediaSnap.docs) {
      const fId = mDoc.data()?.folderId;
      if (typeof fId === 'string' && fId) {
        counts.set(fId, (counts.get(fId) || 0) + 1);
      }
    }

    const folders = foldersSnap.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        name: typeof data.name === 'string' ? data.name : 'Untitled Folder',
        hasPin: Boolean(data.hasPin),
        failedAttempts: typeof data.failedAttempts === 'number' ? data.failedAttempts : 0,
        lockUntilMs: toMillisOrNull(data.lockUntil),
        mediaCount: counts.get(doc.id) || 0,
        createdAt: toIsoTimestamp(data.createdAt),
        updatedAt: toIsoTimestamp(data.updatedAt),
      };
    });

    sendJson(res, 200, { ok: true, folders });
    return;
  }

  if (action === 'listMedia') {
    const masterPayload = await verifySharedPrivateMasterHeader(req, db);
    const rawFolderId = req.query?.folderId;
    const folderId = (Array.isArray(rawFolderId) ? rawFolderId[0] : rawFolderId || '').trim();
    if (!folderId) {
      throw new HttpError(400, 'folderId query parameter is required.', 'FOLDER_ID_REQUIRED');
    }

    const { folderSnap, folderData } = await verifySharedPrivateFolderAccess({
      req,
      db,
      folderId,
      masterEpoch: masterPayload.epoch,
    });

    const mediaSnap = await db
      .collection(SHARED_PRIVATE_MEDIA_COLLECTION)
      .where('folderId', '==', folderId)
      .orderBy('createdAt', 'desc')
      .get();

    const cloudStatus = isSharedPrivateCloudinaryConfigured();
    const items = mediaSnap.docs.map((doc) => mapSharedMediaDoc(doc, cloudStatus.photosConfigured));

    sendJson(res, 200, {
      ok: true,
      folder: {
        id: folderSnap.id,
        name: typeof folderData.name === 'string' ? folderData.name : 'Untitled Folder',
        hasPin: Boolean(folderData.hasPin),
        failedAttempts: typeof folderData.failedAttempts === 'number' ? folderData.failedAttempts : 0,
        lockUntilMs: toMillisOrNull(folderData.lockUntil),
        createdAt: toIsoTimestamp(folderData.createdAt),
        updatedAt: toIsoTimestamp(folderData.updatedAt),
      },
      items,
      cloudinaryConfigured: cloudStatus.allConfigured,
    });
    return;
  }

  throw new HttpError(400, 'Unsupported Shared Private GET action.', 'INVALID_ACTION');
}

export async function handleSharedPrivateRequest(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  try {
    const db = getAdminDb();

    if (req.method === 'GET') {
      await handleGetAction(req, res, db);
      return;
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      sendJson(res, 405, {
        error: 'Method Not Allowed. Use GET or POST.',
        code: 'METHOD_NOT_ALLOWED',
      });
      return;
    }

    const body = parseRequestBody<SharedPrivatePostBody>(req);
    const action = body.action;

    // -------------------------------------------------------------------------
    // Director-Only Shared Private Master PIN Administration
    // -------------------------------------------------------------------------
    if (
      action === 'directorSetupPin' ||
      action === 'directorChangePin' ||
      action === 'directorRecoverPin' ||
      action === 'directorRevokeSessions'
    ) {
      const directorSession = await verifyDirectorRequest(req);
      getSharedPrivateSigningSecret();

      const masterSecretRef = db
        .collection(SHARED_PRIVATE_SECRETS_COLLECTION)
        .doc(SHARED_PRIVATE_MASTER_SECRET_DOC);
      const configRef = db
        .collection(SHARED_PRIVATE_SECURITY_COLLECTION)
        .doc(SHARED_PRIVATE_SECURITY_DOC);

      if (action === 'directorRevokeSessions') {
        const epoch = await bumpSharedPrivateSessionEpoch(db, {
          failedAttempts: 0,
          lockUntil: null,
        });
        await recordSharedPrivateEvent(db, {
          type: 'session_revoked',
          details: 'Director revoked all active Shared Private viewer sessions.',
          req,
        });
        sendJson(res, 200, {
          ok: true,
          status: 'revoked',
          sessionEpoch: epoch,
          message: 'All Shared Private sessions have been locked and invalidated.',
        });
        return;
      }

      const newPin = assertValidFourDigitPin(body.pin, 'Shared Private PIN');

      if (action === 'directorSetupPin') {
        const existing = await masterSecretRef.get();
        if (existing.exists) {
          throw new HttpError(
            403,
            'Shared Private master PIN is already configured. Use Change PIN or Director Recovery.',
            'PIN_ALREADY_CONFIGURED'
          );
        }
        const { salt, hash, algorithm } = hashPinScrypt(newPin);
        await masterSecretRef.set({
          configuredByUid: directorSession.uid,
          salt,
          hash,
          algorithm,
          updatedAt: FieldValue.serverTimestamp(),
        });
        const epoch = await bumpSharedPrivateSessionEpoch(db, {
          pinConfigured: true,
          pinHashAlgorithm: algorithm,
          failedAttempts: 0,
          lockUntil: null,
        });
        await recordSharedPrivateEvent(db, {
          type: 'master_pin_configured',
          details: 'Director configured the Shared Private master PIN.',
          req,
        });
        sendJson(res, 200, {
          ok: true,
          status: 'configured',
          sessionEpoch: epoch,
          message: 'Shared Private master PIN configured securely.',
        });
        return;
      }

      if (action === 'directorChangePin') {
        const currentPin = assertValidFourDigitPin(body.currentPin, 'Current Shared Private PIN');
        const secretSnap = await masterSecretRef.get();
        if (!secretSnap.exists) {
          throw new HttpError(
            400,
            'Shared Private master PIN is not configured yet.',
            'PIN_NOT_CONFIGURED'
          );
        }
        const secretData = secretSnap.data()!;
        const valid = verifyPinScrypt(
          currentPin,
          String(secretData.salt || ''),
          String(secretData.hash || '')
        );
        if (!valid) {
          await recordSharedPrivateEvent(db, {
            type: 'master_pin_failed',
            details: 'Incorrect current Shared Private PIN supplied during Director change attempt.',
            req,
          });
          sendJson(res, 401, {
            ok: false,
            status: 'invalid',
            message: 'Current Shared Private PIN is incorrect.',
          });
          return;
        }
        const { salt, hash, algorithm } = hashPinScrypt(newPin);
        await masterSecretRef.set({
          configuredByUid: directorSession.uid,
          salt,
          hash,
          algorithm,
          updatedAt: FieldValue.serverTimestamp(),
        });
        const epoch = await bumpSharedPrivateSessionEpoch(db, {
          pinConfigured: true,
          pinHashAlgorithm: algorithm,
          failedAttempts: 0,
          lockUntil: null,
        });
        await recordSharedPrivateEvent(db, {
          type: 'master_pin_changed',
          details: 'Director changed Shared Private master PIN and revoked active sessions.',
          req,
        });
        sendJson(res, 200, {
          ok: true,
          status: 'changed',
          sessionEpoch: epoch,
          message: 'Shared Private master PIN updated. Active sessions have been invalidated.',
        });
        return;
      }

      // directorRecoverPin
      if (!isRecentAuthTime(directorSession.token?.auth_time)) {
        throw new HttpError(
          403,
          'Re-authenticate with your Director Firebase password before resetting Shared Private PIN.',
          'REAUTH_REQUIRED'
        );
      }
      const { salt, hash, algorithm } = hashPinScrypt(newPin);
      await masterSecretRef.set({
        configuredByUid: directorSession.uid,
        salt,
        hash,
        algorithm,
        updatedAt: FieldValue.serverTimestamp(),
      });
      await configRef.set(
        {
          pinConfigured: true,
          pinHashAlgorithm: algorithm,
          failedAttempts: 0,
          lockUntil: null,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      const epoch = await bumpSharedPrivateSessionEpoch(db, {
        pinConfigured: true,
        pinHashAlgorithm: algorithm,
        failedAttempts: 0,
        lockUntil: null,
      });
      await recordSharedPrivateEvent(db, {
        type: 'master_pin_recovered',
        details: 'Director reset Shared Private master PIN using Firebase re-authentication.',
        req,
      });
      sendJson(res, 200, {
        ok: true,
        status: 'recovered',
        sessionEpoch: epoch,
        message: 'Shared Private master PIN reset. All previous sessions have been invalidated.',
      });
      return;
    }

    // -------------------------------------------------------------------------
    // Viewer Master PIN Entry (PIN-only: NO Firebase login, NO face recognition)
    // -------------------------------------------------------------------------
    if (action === 'verifyMasterPin') {
      enforcePinRateLimit(req, 'shared_private_master');
      getSharedPrivateSigningSecret();
      const pin = assertValidFourDigitPin(body.pin, 'Shared Private PIN');

      const configRef = db
        .collection(SHARED_PRIVATE_SECURITY_COLLECTION)
        .doc(SHARED_PRIVATE_SECURITY_DOC);
      const secretRef = db
        .collection(SHARED_PRIVATE_SECRETS_COLLECTION)
        .doc(SHARED_PRIVATE_MASTER_SECRET_DOC);

      const txResult = await db.runTransaction(async (tx) => {
        const [configSnap, secretSnap] = await Promise.all([
          tx.get(configRef),
          tx.get(secretRef),
        ]);

        if (!secretSnap.exists) {
          throw new HttpError(
            400,
            'Shared Private PIN has not been configured by the Director yet.',
            'PIN_NOT_CONFIGURED'
          );
        }

        const configData = configSnap.exists ? configSnap.data()! : {};
        const now = Date.now();
        const lockUntilMs = toMillisOrNull(configData.lockUntil);
        if (lockUntilMs && lockUntilMs > now) {
          return {
            ok: false as const,
            status: 'locked' as const,
            lockedUntilMs: lockUntilMs,
            remainingAttempts: 0,
          };
        }

        const secretData = secretSnap.data()!;
        const matches = verifyPinScrypt(
          pin,
          String(secretData.salt || ''),
          String(secretData.hash || '')
        );

        const epoch =
          typeof configData.sessionEpoch === 'number' && configData.sessionEpoch >= 1
            ? configData.sessionEpoch
            : 1;

        if (matches) {
          tx.set(
            configRef,
            {
              pinConfigured: true,
              failedAttempts: 0,
              lockUntil: null,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
          return { ok: true as const, status: 'verified' as const, epoch };
        }

        const nextAttempts =
          (typeof configData.failedAttempts === 'number' ? configData.failedAttempts : 0) + 1;
        if (nextAttempts >= SHARED_PRIVATE_MAX_PIN_ATTEMPTS) {
          const lockedUntilMs = now + SHARED_PRIVATE_LOCK_DURATION_MS;
          tx.set(
            configRef,
            {
              pinConfigured: true,
              failedAttempts: 0,
              lockUntil: Timestamp.fromMillis(lockedUntilMs),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
          return {
            ok: false as const,
            status: 'locked' as const,
            lockedUntilMs,
            remainingAttempts: 0,
          };
        }

        tx.set(
          configRef,
          {
            pinConfigured: true,
            failedAttempts: nextAttempts,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        return {
          ok: false as const,
          status: 'invalid' as const,
          remainingAttempts: SHARED_PRIVATE_MAX_PIN_ATTEMPTS - nextAttempts,
          lockedUntilMs: null,
        };
      });

      if (!txResult.ok) {
        await recordSharedPrivateEvent(db, {
          type: txResult.status === 'locked' ? 'master_pin_locked' : 'master_pin_failed',
          details:
            txResult.status === 'locked'
              ? 'Shared Private locked for 5 minutes after 3 consecutive failed master PIN attempts.'
              : `Incorrect Shared Private master PIN attempt. ${txResult.remainingAttempts} attempt(s) remaining.`,
          req,
        });
        sendJson(res, txResult.status === 'locked' ? 423 : 401, {
          ok: false,
          status: txResult.status,
          remainingAttempts: txResult.remainingAttempts,
          lockedUntilMs: txResult.lockedUntilMs,
          message:
            txResult.status === 'locked'
              ? 'Shared Private locked for 5 minutes after 3 incorrect PIN attempts.'
              : `Incorrect Shared Private PIN. ${txResult.remainingAttempts} attempt(s) remaining before 5-minute lockout.`,
        });
        return;
      }

      const issued = issueSharedPrivateMasterToken(txResult.epoch);
      await recordSharedPrivateEvent(db, {
        type: 'master_pin_success',
        details: 'Viewer unlocked Shared Private section via master PIN.',
        req,
      });

      sendJson(res, 200, {
        ok: true,
        status: 'verified',
        sessionToken: issued.token,
        expiresAt: issued.expiresAt,
        message: 'Shared Private unlocked.',
      });
      return;
    }

    // -------------------------------------------------------------------------
    // All remaining actions require active Shared Private Master Session Token
    // -------------------------------------------------------------------------
    const masterPayload = await verifySharedPrivateMasterHeader(req, db);
    const currentEpoch = await getSharedPrivateSessionEpoch(db);

    if (action === 'createFolder') {
      const name = assertValidFolderName(body.name);
      const hasOptionalPin = typeof body.pin === 'string' && body.pin.trim().length > 0;
      const pin = hasOptionalPin ? assertValidFourDigitPin(body.pin, 'Folder PIN') : null;

      const folderRef = db.collection(SHARED_PRIVATE_FOLDERS_COLLECTION).doc();
      const folderDoc = {
        name,
        hasPin: Boolean(pin),
        pinEpoch: 1,
        failedAttempts: 0,
        lockUntil: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };
      await folderRef.set(folderDoc);

      let folderToken: string | null = null;
      let folderTokenExpiresAt: number | null = null;

      if (pin) {
        const { salt, hash, algorithm } = hashPinScrypt(pin);
        await db.collection(SHARED_PRIVATE_SECRETS_COLLECTION).doc(folderRef.id).set({
          folderId: folderRef.id,
          salt,
          hash,
          algorithm,
          updatedAt: FieldValue.serverTimestamp(),
        });
        const issued = issueSharedPrivateFolderToken({
          folderId: folderRef.id,
          epoch: currentEpoch,
          folderEpoch: 1,
        });
        folderToken = issued.token;
        folderTokenExpiresAt = issued.expiresAt;
        await recordSharedPrivateEvent(db, {
          type: 'folder_pin_configured',
          folderId: folderRef.id,
          folderName: name,
          details: `Created Shared Private folder "${name}" with individual PIN.`,
          req,
        });
      }

      await recordSharedPrivateEvent(db, {
        type: 'folder_created',
        folderId: folderRef.id,
        folderName: name,
        details: `Created Shared Private folder "${name}".`,
        req,
      });

      sendJson(res, 200, {
        ok: true,
        folder: {
          id: folderRef.id,
          name,
          hasPin: Boolean(pin),
          failedAttempts: 0,
          lockUntilMs: null,
          mediaCount: 0,
        },
        folderToken,
        folderTokenExpiresAt,
      });
      return;
    }

    const folderId = typeof body.folderId === 'string' ? body.folderId.trim() : '';

    if (action === 'verifyFolderPin') {
      if (!folderId) throw new HttpError(400, 'folderId is required.', 'FOLDER_ID_REQUIRED');
      enforcePinRateLimit(req, `shared_private_folder:${folderId}`);
      const pin = assertValidFourDigitPin(body.pin, 'Folder PIN');

      const folderRef = db.collection(SHARED_PRIVATE_FOLDERS_COLLECTION).doc(folderId);
      const secretRef = db.collection(SHARED_PRIVATE_SECRETS_COLLECTION).doc(folderId);

      const txResult = await db.runTransaction(async (tx) => {
        const [folderSnap, secretSnap] = await Promise.all([
          tx.get(folderRef),
          tx.get(secretRef),
        ]);
        if (!folderSnap.exists) {
          throw new HttpError(404, 'Shared Private folder not found.', 'FOLDER_NOT_FOUND');
        }
        const folderData = folderSnap.data()!;
        const folderName = String(folderData.name || 'Untitled Folder');
        const now = Date.now();
        const lockUntilMs = toMillisOrNull(folderData.lockUntil);

        if (lockUntilMs && lockUntilMs > now) {
          return {
            ok: false as const,
            status: 'locked' as const,
            lockedUntilMs: lockUntilMs,
            remainingAttempts: 0,
            folderName,
          };
        }

        if (!folderData.hasPin || !secretSnap.exists) {
          throw new HttpError(400, 'This folder does not have a folder PIN configured.', 'FOLDER_PIN_NOT_CONFIGURED');
        }

        const secretData = secretSnap.data()!;
        const matches = verifyPinScrypt(
          pin,
          String(secretData.salt || ''),
          String(secretData.hash || '')
        );

        const folderEpoch =
          typeof folderData.pinEpoch === 'number' && folderData.pinEpoch >= 1
            ? folderData.pinEpoch
            : 1;

        if (matches) {
          tx.update(folderRef, { failedAttempts: 0, lockUntil: null });
          return {
            ok: true as const,
            status: 'verified' as const,
            folderName,
            folderEpoch,
          };
        }

        const nextAttempts =
          (typeof folderData.failedAttempts === 'number' ? folderData.failedAttempts : 0) + 1;
        if (nextAttempts >= SHARED_PRIVATE_MAX_PIN_ATTEMPTS) {
          const lockedUntilMs = now + SHARED_PRIVATE_LOCK_DURATION_MS;
          tx.update(folderRef, {
            failedAttempts: 0,
            lockUntil: Timestamp.fromMillis(lockedUntilMs),
          });
          return {
            ok: false as const,
            status: 'locked' as const,
            lockedUntilMs,
            remainingAttempts: 0,
            folderName,
          };
        }

        tx.update(folderRef, { failedAttempts: nextAttempts });
        return {
          ok: false as const,
          status: 'invalid' as const,
          lockedUntilMs: null,
          remainingAttempts: SHARED_PRIVATE_MAX_PIN_ATTEMPTS - nextAttempts,
          folderName,
        };
      });

      if (!txResult.ok) {
        await recordSharedPrivateEvent(db, {
          type: txResult.status === 'locked' ? 'folder_locked' : 'folder_pin_failed',
          folderId,
          folderName: txResult.folderName,
          details:
            txResult.status === 'locked'
              ? `Shared Private folder "${txResult.folderName}" locked for 5 minutes after 3 failed PIN attempts.`
              : `Incorrect folder PIN entered for "${txResult.folderName}". ${txResult.remainingAttempts} attempt(s) remaining.`,
          req,
        });
        sendJson(res, txResult.status === 'locked' ? 423 : 401, {
          ok: false,
          status: txResult.status,
          remainingAttempts: txResult.remainingAttempts,
          lockedUntilMs: txResult.lockedUntilMs,
          message:
            txResult.status === 'locked'
              ? 'Folder locked for 5 minutes after 3 incorrect PIN attempts.'
              : `Incorrect folder PIN. ${txResult.remainingAttempts} attempt(s) remaining before 5-minute lockout.`,
        });
        return;
      }

      const issued = issueSharedPrivateFolderToken({
        folderId,
        epoch: masterPayload.epoch,
        folderEpoch: txResult.folderEpoch,
      });

      await recordSharedPrivateEvent(db, {
        type: 'folder_pin_success',
        folderId,
        folderName: txResult.folderName,
        details: `Folder PIN verified for "${txResult.folderName}".`,
        req,
      });

      sendJson(res, 200, {
        ok: true,
        status: 'verified',
        folderToken: issued.token,
        expiresAt: issued.expiresAt,
        message: 'Folder PIN verified.',
      });
      return;
    }

    if (action === 'renameFolder') {
      if (!folderId) throw new HttpError(400, 'folderId is required.', 'FOLDER_ID_REQUIRED');
      const newName = assertValidFolderName(body.name);
      const { folderData } = await verifySharedPrivateFolderAccess({
        req,
        db,
        folderId,
        masterEpoch: masterPayload.epoch,
      });
      await db.collection(SHARED_PRIVATE_FOLDERS_COLLECTION).doc(folderId).update({
        name: newName,
        updatedAt: FieldValue.serverTimestamp(),
      });
      await recordSharedPrivateEvent(db, {
        type: 'folder_renamed',
        folderId,
        folderName: newName,
        details: `Renamed Shared Private folder "${String(folderData.name || '')}" to "${newName}".`,
        req,
      });
      sendJson(res, 200, { ok: true, name: newName });
      return;
    }

    if (action === 'setFolderPin') {
      if (!folderId) throw new HttpError(400, 'folderId is required.', 'FOLDER_ID_REQUIRED');
      const newPin = assertValidFourDigitPin(body.pin, 'Folder PIN');
      const { folderData } = await verifySharedPrivateFolderAccess({
        req,
        db,
        folderId,
        masterEpoch: masterPayload.epoch,
      });

      const secretRef = db.collection(SHARED_PRIVATE_SECRETS_COLLECTION).doc(folderId);
      const folderRef = db.collection(SHARED_PRIVATE_FOLDERS_COLLECTION).doc(folderId);
      const hadPin = folderData.hasPin === true;

      if (hadPin) {
        const currentPin = assertValidFourDigitPin(body.currentPin, 'Current folder PIN');
        const secretSnap = await secretRef.get();
        const secretData = secretSnap.data();
        const ok =
          secretSnap.exists &&
          secretData &&
          verifyPinScrypt(currentPin, String(secretData.salt || ''), String(secretData.hash || ''));
        if (!ok) {
          throw new HttpError(401, 'Current folder PIN is incorrect.', 'INVALID_FOLDER_PIN');
        }
      }

      const nextFolderEpoch =
        (typeof folderData.pinEpoch === 'number' && folderData.pinEpoch >= 1
          ? folderData.pinEpoch
          : 1) + 1;
      const { salt, hash, algorithm } = hashPinScrypt(newPin);
      await secretRef.set({
        folderId,
        salt,
        hash,
        algorithm,
        updatedAt: FieldValue.serverTimestamp(),
      });
      await folderRef.update({
        hasPin: true,
        pinEpoch: nextFolderEpoch,
        failedAttempts: 0,
        lockUntil: null,
        updatedAt: FieldValue.serverTimestamp(),
      });

      const issued = issueSharedPrivateFolderToken({
        folderId,
        epoch: currentEpoch,
        folderEpoch: nextFolderEpoch,
      });

      await recordSharedPrivateEvent(db, {
        type: hadPin ? 'folder_pin_changed' : 'folder_pin_configured',
        folderId,
        folderName: String(folderData.name || ''),
        details: `${hadPin ? 'Changed' : 'Configured'} folder PIN for "${String(folderData.name || '')}".`,
        req,
      });

      sendJson(res, 200, {
        ok: true,
        hasPin: true,
        folderToken: issued.token,
        expiresAt: issued.expiresAt,
        message: hadPin ? 'Folder PIN updated.' : 'Folder PIN enabled.',
      });
      return;
    }

    if (action === 'removeFolderPin') {
      if (!folderId) throw new HttpError(400, 'folderId is required.', 'FOLDER_ID_REQUIRED');
      const { folderData } = await verifySharedPrivateFolderAccess({
        req,
        db,
        folderId,
        masterEpoch: masterPayload.epoch,
      });
      if (!folderData.hasPin) {
        sendJson(res, 200, { ok: true, hasPin: false, message: 'Folder PIN is already disabled.' });
        return;
      }
      const currentPin = assertValidFourDigitPin(body.currentPin, 'Current folder PIN');
      const secretRef = db.collection(SHARED_PRIVATE_SECRETS_COLLECTION).doc(folderId);
      const secretSnap = await secretRef.get();
      const secretData = secretSnap.data();
      const ok =
        secretSnap.exists &&
        secretData &&
        verifyPinScrypt(currentPin, String(secretData.salt || ''), String(secretData.hash || ''));
      if (!ok) {
        throw new HttpError(401, 'Current folder PIN is incorrect.', 'INVALID_FOLDER_PIN');
      }

      const nextFolderEpoch =
        (typeof folderData.pinEpoch === 'number' && folderData.pinEpoch >= 1
          ? folderData.pinEpoch
          : 1) + 1;

      await secretRef.delete();
      await db.collection(SHARED_PRIVATE_FOLDERS_COLLECTION).doc(folderId).update({
        hasPin: false,
        pinEpoch: nextFolderEpoch,
        failedAttempts: 0,
        lockUntil: null,
        updatedAt: FieldValue.serverTimestamp(),
      });

      await recordSharedPrivateEvent(db, {
        type: 'folder_pin_removed',
        folderId,
        folderName: String(folderData.name || ''),
        details: `Removed folder PIN from "${String(folderData.name || '')}".`,
        req,
      });

      sendJson(res, 200, { ok: true, hasPin: false, message: 'Folder PIN removed.' });
      return;
    }

    if (action === 'deleteFolder') {
      if (!folderId) throw new HttpError(400, 'folderId is required.', 'FOLDER_ID_REQUIRED');
      const { folderData } = await verifySharedPrivateFolderAccess({
        req,
        db,
        folderId,
        masterEpoch: masterPayload.epoch,
      });

      const mediaSnap = await db
        .collection(SHARED_PRIVATE_MEDIA_COLLECTION)
        .where('folderId', '==', folderId)
        .get();

      for (const mDoc of mediaSnap.docs) {
        const mData = mDoc.data();
        const publicId = typeof mData.cloudinaryPublicId === 'string' ? mData.cloudinaryPublicId : '';
        const mediaType = mData.type === 'video' ? 'video' : 'image';
        if (publicId) {
          try {
            const destroyResult = await destroySharedPrivateAsset(mediaType, publicId);
            if (destroyResult.result !== 'ok' && destroyResult.result !== 'not found') {
              throw new Error(`Cloudinary destroy returned "${destroyResult.result}"`);
            }
          } catch (err) {
            throw new HttpError(
              502,
              err instanceof Error
                ? `Failed to delete Cloudinary asset "${publicId}": ${err.message}`
                : 'Failed to delete Shared Private Cloudinary asset.',
              'CLOUDINARY_DELETE_FAILED'
            );
          }
        }
      }

      const batch = db.batch();
      for (const mDoc of mediaSnap.docs) {
        batch.delete(mDoc.ref);
      }
      batch.delete(db.collection(SHARED_PRIVATE_SECRETS_COLLECTION).doc(folderId));
      batch.delete(db.collection(SHARED_PRIVATE_FOLDERS_COLLECTION).doc(folderId));
      await batch.commit();

      await recordSharedPrivateEvent(db, {
        type: 'folder_deleted',
        folderId,
        folderName: String(folderData.name || ''),
        details: `Deleted Shared Private folder "${String(folderData.name || '')}" and ${mediaSnap.docs.length} media item(s).`,
        req,
      });

      sendJson(res, 200, { ok: true, deletedMediaCount: mediaSnap.docs.length });
      return;
    }

    if (action === 'uploadSignature') {
      if (!folderId) throw new HttpError(400, 'Folder selection is required.', 'FOLDER_ID_REQUIRED');
      if (typeof body.fileName !== 'string' || !body.fileName.trim()) {
        throw new HttpError(400, 'fileName is required.');
      }
      if (typeof body.fileSize !== 'number') {
        throw new HttpError(400, 'fileSize must be a valid number.');
      }

      await verifySharedPrivateFolderAccess({
        req,
        db,
        folderId,
        masterEpoch: masterPayload.epoch,
      });

      const signed = signSharedPrivateUpload({
        mediaType: body.mediaType === 'video' ? 'video' : 'image',
        folderId,
        fileName: body.fileName,
        fileSize: body.fileSize,
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
        requestedAccountKey: body.accountKey,
      });

      sendJson(res, 200, { ...signed, validatedFolderId: folderId });
      return;
    }

    if (action === 'registerMedia') {
      if (!folderId) throw new HttpError(400, 'folderId is required.', 'FOLDER_ID_REQUIRED');
      if (typeof body.cloudinaryPublicId !== 'string' || !body.cloudinaryPublicId.trim()) {
        throw new HttpError(400, 'cloudinaryPublicId is required.');
      }
      if (typeof body.originalName !== 'string' || !body.originalName.trim()) {
        throw new HttpError(400, 'originalName is required.');
      }

      const publicId = body.cloudinaryPublicId.trim();
      const expectedPrefix = `djv/shared-private/${folderId}/`;
      if (!publicId.startsWith(expectedPrefix)) {
        throw new HttpError(
          400,
          'Uploaded asset does not match Shared Private folder namespace.',
          'INVALID_ASSET_NAMESPACE'
        );
      }

      const { folderData } = await verifySharedPrivateFolderAccess({
        req,
        db,
        folderId,
        masterEpoch: masterPayload.epoch,
      });

      const mediaType = body.mediaType === 'video' ? 'video' : 'image';
      const { account, resource } = await verifySharedPrivateUploadAsset(
        mediaType,
        publicId,
        body.accountKey
      );

      const docRef = db.collection(SHARED_PRIVATE_MEDIA_COLLECTION).doc();
      const record: Record<string, unknown> = {
        id: docRef.id,
        folderId,
        originalName: body.originalName.trim(),
        type: mediaType,
        visibility: 'shared_private',
        resourceType: mediaType,
        cloudinaryPublicId: resource.public_id,
        cloudinaryAccount: account.key,
        fileSize:
          typeof resource.bytes === 'number'
            ? resource.bytes
            : typeof body.fileSize === 'number'
              ? body.fileSize
              : 0,
        format: resource.format || (typeof body.format === 'string' ? body.format : ''),
        createdAt: FieldValue.serverTimestamp(),
        ...(typeof resource.width === 'number' ? { width: resource.width } : {}),
        ...(typeof resource.height === 'number' ? { height: resource.height } : {}),
        ...(typeof resource.duration === 'number' ? { duration: resource.duration } : {}),
      };

      try {
        await docRef.set(record);
      } catch (err) {
        await destroySharedPrivateAsset(mediaType, resource.public_id).catch(() => undefined);
        throw err;
      }

      await recordSharedPrivateEvent(db, {
        type: 'media_uploaded',
        folderId,
        folderName: String(folderData.name || ''),
        details: `Uploaded ${mediaType} "${body.originalName.trim()}" to "${String(folderData.name || '')}".`,
        req,
      });

      const savedSnap = await docRef.get();
      sendJson(res, 200, {
        ok: true,
        media: mapSharedMediaDoc(savedSnap, mediaType === 'image'),
      });
      return;
    }

    if (action === 'accessMedia') {
      const requestedIds: string[] = [];
      if (typeof body.mediaId === 'string' && body.mediaId.trim()) {
        requestedIds.push(body.mediaId.trim());
      } else if (Array.isArray(body.mediaIds)) {
        for (const id of body.mediaIds) {
          if (typeof id === 'string' && id.trim()) {
            requestedIds.push(id.trim());
          }
        }
      }

      if (requestedIds.length === 0) {
        throw new HttpError(400, 'mediaId or mediaIds is required.');
      }
      if (requestedIds.length > 100) {
        throw new HttpError(400, 'Batch access supports at most 100 items per request.');
      }

      const verifiedFolderIds = new Set<string>();
      const accessItems: Array<{
        mediaId: string;
        originalName: string;
        previewUrl: string;
        downloadUrl: string;
        expiresAt: number;
      }> = [];

      for (const id of requestedIds) {
        const mediaSnap = await db.collection(SHARED_PRIVATE_MEDIA_COLLECTION).doc(id).get();
        if (!mediaSnap.exists) {
          throw new HttpError(404, `Shared Private media "${id}" not found.`, 'MEDIA_NOT_FOUND');
        }
        const mData = mediaSnap.data()!;
        const targetFolderId = typeof mData.folderId === 'string' ? mData.folderId : '';
        if (!targetFolderId) {
          throw new HttpError(403, 'Media item is missing folder association.');
        }

        if (!verifiedFolderIds.has(targetFolderId)) {
          await verifySharedPrivateFolderAccess({
            req,
            db,
            folderId: targetFolderId,
            masterEpoch: masterPayload.epoch,
          });
          verifiedFolderIds.add(targetFolderId);
        }

        const mediaType = mData.type === 'video' ? 'video' : 'image';
        const publicId = typeof mData.cloudinaryPublicId === 'string' ? mData.cloudinaryPublicId : '';
        if (!publicId) {
          throw new HttpError(422, 'Media item is missing Cloudinary reference.');
        }
        const format = typeof mData.format === 'string' ? mData.format : '';
        const urls = createSharedPrivateAccessUrls(mediaType, publicId, format, 120);
        accessItems.push({
          mediaId: mediaSnap.id,
          originalName: typeof mData.originalName === 'string' ? mData.originalName : 'file',
          previewUrl: urls.previewUrl,
          downloadUrl: urls.downloadUrl,
          expiresAt: urls.expiresAt,
        });
      }

      if (typeof body.mediaId === 'string') {
        const single = accessItems[0];
        sendJson(res, 200, {
          ok: true,
          mediaId: single.mediaId,
          previewUrl: single.previewUrl,
          downloadUrl: single.downloadUrl,
          expiresAt: single.expiresAt,
          ttlSeconds: 120,
        });
        return;
      }

      sendJson(res, 200, { ok: true, items: accessItems, ttlSeconds: 120 });
      return;
    }

    if (action === 'deleteMedia') {
      const mediaId = typeof body.mediaId === 'string' ? body.mediaId.trim() : '';
      if (!mediaId) throw new HttpError(400, 'mediaId is required.');

      const mediaRef = db.collection(SHARED_PRIVATE_MEDIA_COLLECTION).doc(mediaId);
      const mediaSnap = await mediaRef.get();
      if (!mediaSnap.exists) {
        throw new HttpError(404, 'Shared Private media item not found.', 'MEDIA_NOT_FOUND');
      }

      const mData = mediaSnap.data()!;
      const targetFolderId = typeof mData.folderId === 'string' ? mData.folderId : '';
      if (!targetFolderId) {
        throw new HttpError(403, 'Invalid media folder reference.');
      }

      const { folderData } = await verifySharedPrivateFolderAccess({
        req,
        db,
        folderId: targetFolderId,
        masterEpoch: masterPayload.epoch,
      });

      const mediaType = mData.type === 'video' ? 'video' : 'image';
      const publicId = typeof mData.cloudinaryPublicId === 'string' ? mData.cloudinaryPublicId : '';
      if (publicId) {
        const result = await destroySharedPrivateAsset(mediaType, publicId);
        if (result.result !== 'ok' && result.result !== 'not found') {
          throw new HttpError(
            502,
            `Cloudinary deletion returned unexpected result: "${result.result}".`,
            'CLOUDINARY_DELETE_FAILED'
          );
        }
      }

      await mediaRef.delete();

      await recordSharedPrivateEvent(db, {
        type: 'media_deleted',
        folderId: targetFolderId,
        folderName: String(folderData.name || ''),
        details: `Deleted ${mediaType} "${String(mData.originalName || '')}" from "${String(folderData.name || '')}".`,
        req,
      });

      sendJson(res, 200, { ok: true, mediaId });
      return;
    }

    throw new HttpError(400, 'Invalid Shared Private action.', 'INVALID_ACTION');
  } catch (err) {
    if (err instanceof HttpError && err.statusCode === 403) {
      try {
        const db = getAdminDb();
        await recordSharedPrivateEvent(db, {
          type: 'unauthorized_access_attempt',
          details: `Rejected Shared Private request (${err.code}): ${err.message}`,
          req,
        });
      } catch {
        // Ignore audit failure
      }
    }
    sendErrorResponse(res, err);
  }
}
