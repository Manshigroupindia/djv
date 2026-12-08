import type { VercelRequest, VercelResponse } from '@vercel/node';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAdminDb, HttpError, verifyDirectorRequest } from '../../_lib/firebaseAdmin.js';
import {
  assertEpochCurrent,
  getVaultSessionEpoch,
  hashPinScrypt,
  issueFolderAccessToken,
  verifyPinScrypt,
  verifyVaultSessionHeader,
} from '../../_lib/vaultSession.js';
import {
  assertPostMethod,
  parseRequestBody,
  sendErrorResponse,
  sendJson,
} from '../../_lib/http.js';

type FolderPinBody = {
  action?: unknown;
  folderId?: unknown;
  pin?: unknown;
};

const MAX_ATTEMPTS = 3;
const LOCK_DURATION_MS = 5 * 60 * 1000;

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    if (!assertPostMethod(req.method, res)) return;
    const session = await verifyDirectorRequest(req);
    const vaultPayload = verifyVaultSessionHeader(req, session.uid);

    const body = parseRequestBody<FolderPinBody>(req);
    const action = body.action;
    const folderId = typeof body.folderId === 'string' ? body.folderId.trim() : '';
    const pin = typeof body.pin === 'string' ? body.pin : '';

    if (!folderId) {
      throw new HttpError(400, 'folderId is required.');
    }
    if (!/^\d{4}$/.test(pin)) {
      throw new HttpError(400, 'Folder PIN must be exactly 4 numeric digits.');
    }

    const db = getAdminDb();
    await assertEpochCurrent(db, vaultPayload);
    const epoch = await getVaultSessionEpoch(db);
    const folderRef = db.collection('privateFolders').doc(folderId);
    const secretRef = db.collection('folderSecrets').doc(folderId);

    if (action === 'setup') {
      const folderSnap = await folderRef.get();
      if (!folderSnap.exists) {
        throw new HttpError(404, 'Private folder not found.');
      }
      const lockUntil = folderSnap.data()?.lockUntil;
      if (lockUntil && typeof lockUntil.toMillis === 'function' && lockUntil.toMillis() > Date.now()) {
        throw new HttpError(423, 'Cannot update PIN while folder is locked.', 'FOLDER_LOCKED');
      }

      const { salt, hash, algorithm } = hashPinScrypt(pin);
      await secretRef.set({
        folderId,
        uid: session.uid,
        salt,
        hash,
        algorithm,
        updatedAt: FieldValue.serverTimestamp(),
      });
      await folderRef.update({
        hasPin: true,
        failedAttempts: 0,
        lockUntil: null,
        updatedAt: FieldValue.serverTimestamp(),
      });

      const folderToken = issueFolderAccessToken(session.uid, folderId, 1800, epoch);
      sendJson(res, 200, {
        ok: true,
        status: 'verified',
        folderToken,
        message: 'Folder PIN saved securely on the server.',
      });
      return;
    }

    if (action === 'verify') {
      const result = await db.runTransaction(async (tx) => {
        const [folderSnap, secretSnap] = await Promise.all([
          tx.get(folderRef),
          tx.get(secretRef),
        ]);

        if (!folderSnap.exists) {
          throw new HttpError(404, 'Private folder not found.');
        }

        const folderData = folderSnap.data()!;
        const folderName = String(folderData.name || 'Untitled Folder');
        const now = Date.now();
        const lockUntil = folderData.lockUntil;

        if (lockUntil && typeof lockUntil.toMillis === 'function' && lockUntil.toMillis() > now) {
          return {
            ok: false as const,
            status: 'locked' as const,
            lockedUntilMs: lockUntil.toMillis(),
            remainingAttempts: 0,
            folderName,
          };
        }

        if (!secretSnap.exists) {
          throw new HttpError(400, 'Folder PIN is not configured on the server.');
        }

        const secretData = secretSnap.data()!;
        const matches = verifyPinScrypt(
          pin,
          String(secretData.salt || ''),
          String(secretData.hash || '')
        );

        if (matches) {
          tx.update(folderRef, {
            failedAttempts: 0,
            lockUntil: null,
          });
          return {
            ok: true as const,
            status: 'verified' as const,
            folderName,
          };
        }

        const nextAttempts = (typeof folderData.failedAttempts === 'number' ? folderData.failedAttempts : 0) + 1;
        if (nextAttempts >= MAX_ATTEMPTS) {
          const lockedUntilMs = now + LOCK_DURATION_MS;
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

        tx.update(folderRef, {
          failedAttempts: nextAttempts,
        });
        return {
          ok: false as const,
          status: 'invalid' as const,
          remainingAttempts: MAX_ATTEMPTS - nextAttempts,
          folderName,
        };
      });

      if (!result.ok) {
        await db.collection('securityEvents').add({
          type: result.status === 'locked' ? 'folder_locked' : 'incorrect_folder_pin',
          timestamp: FieldValue.serverTimestamp(),
          folderId,
          folderName: result.folderName,
          details:
            result.status === 'locked'
              ? `Folder "${result.folderName}" locked for 5 minutes after ${MAX_ATTEMPTS} failed PIN attempts.`
              : `Incorrect folder PIN entered for "${result.folderName}". ${result.remainingAttempts} attempt(s) remaining.`,
          status: 'open',
          threatImageRef: null,
          cameraCaptured: false,
          userAgent: req.headers['user-agent'] || null,
        });

        sendJson(res, result.status === 'locked' ? 423 : 401, {
          ok: false,
          status: result.status,
          remainingAttempts: result.remainingAttempts,
          lockedUntilMs: result.status === 'locked' ? result.lockedUntilMs : null,
          message:
            result.status === 'locked'
              ? 'Folder locked for 5 minutes after 3 incorrect PIN attempts.'
              : `Incorrect folder PIN. ${result.remainingAttempts} attempt(s) remaining before 5-minute lockout.`,
        });
        return;
      }

      const folderToken = issueFolderAccessToken(session.uid, folderId, 1800, epoch);
      sendJson(res, 200, {
        ok: true,
        status: 'verified',
        folderToken,
        message: 'Folder PIN verified.',
      });
      return;
    }

    throw new HttpError(400, 'Invalid action. Use "setup" or "verify".');
  } catch (err) {
    sendErrorResponse(res, err);
  }
}
