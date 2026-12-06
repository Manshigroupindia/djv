import type { VercelRequest, VercelResponse } from '@vercel/node';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb, HttpError, verifyDirectorRequest } from '../_lib/firebaseAdmin.js';
import {
  bumpVaultSessionEpoch,
  getVaultSessionEpoch,
  getVaultSessionSecret,
  hashPinScrypt,
  issuePinProofToken,
  verifyPinScrypt,
} from '../_lib/vaultSession.js';
import {
  assertPostMethod,
  parseRequestBody,
  sendErrorResponse,
  sendJson,
} from '../_lib/http.js';

type PinRequestBody = {
  action?: unknown;
  pin?: unknown;
  currentPin?: unknown;
};

const VAULT_PIN_SECRET_DOC = 'vaultPin';
const SECURITY_SETTINGS_DOC = 'vaultSecurity';
const RECOVERY_REAUTH_MAX_AGE_SECONDS = 300;

function isRecentAuthTime(authTimeSeconds: unknown): boolean {
  if (typeof authTimeSeconds !== 'number' || !Number.isFinite(authTimeSeconds)) {
    return false;
  }
  const age = Math.floor(Date.now() / 1000) - authTimeSeconds;
  return age >= 0 && age <= RECOVERY_REAUTH_MAX_AGE_SECONDS;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    if (!assertPostMethod(req.method, res)) return;
    const session = await verifyDirectorRequest(req);
    getVaultSessionSecret();
    const body = parseRequestBody<PinRequestBody>(req);
    const action = body.action;
    const pin = typeof body.pin === 'string' ? body.pin : '';

    if (!/^\d{4}$/.test(pin)) {
      throw new HttpError(400, 'PIN must be exactly 4 numeric digits.', 'INVALID_PIN_FORMAT');
    }

    const db = getAdminDb();
    const secretRef = db.collection('folderSecrets').doc(VAULT_PIN_SECRET_DOC);

    if (action === 'setup') {
      const existingPin = await secretRef.get();
      if (existingPin.exists) {
        throw new HttpError(
          403,
          'Vault PIN is already configured. Use Change PIN or Director Recovery Reset in Settings.',
          'PIN_ALREADY_CONFIGURED'
        );
      }

      const { salt, hash, algorithm } = hashPinScrypt(pin);
      await secretRef.set({
        uid: session.uid,
        salt,
        hash,
        algorithm,
        updatedAt: FieldValue.serverTimestamp(),
      });

      const epoch = await bumpVaultSessionEpoch(db, {
        pinConfigured: true,
        pinHashAlgorithm: algorithm,
      });
      const pinToken = issuePinProofToken(session.uid, 600, epoch);
      sendJson(res, 200, {
        ok: true,
        status: 'verified',
        pinToken,
        message: 'Private Vault PIN configured with salted scrypt hashing.',
      });
      return;
    }

    if (action === 'change') {
      const currentPin = typeof body.currentPin === 'string' ? body.currentPin : '';
      if (!/^\d{4}$/.test(currentPin)) {
        throw new HttpError(400, 'Current 4-digit PIN is required.', 'INVALID_PIN_FORMAT');
      }

      const secretSnap = await secretRef.get();
      if (!secretSnap.exists) {
        throw new HttpError(400, 'Private Vault PIN has not been enrolled yet.', 'PIN_NOT_CONFIGURED');
      }

      const existingData = secretSnap.data()!;
      const matchesCurrent = verifyPinScrypt(
        currentPin,
        String(existingData.salt || ''),
        String(existingData.hash || '')
      );
      if (!matchesCurrent) {
        await db.collection('securityEvents').add({
          type: 'incorrect_pin',
          timestamp: FieldValue.serverTimestamp(),
          folderId: null,
          folderName: null,
          details: 'Incorrect current Vault PIN supplied during PIN change attempt.',
          status: 'open',
          threatImageRef: null,
          cameraCaptured: false,
          userAgent: req.headers['user-agent'] || null,
        });
        res.statusCode = 401;
        sendJson(res, 401, {
          ok: false,
          status: 'invalid',
          message: 'Current Vault PIN is incorrect.',
        });
        return;
      }

      const { salt, hash, algorithm } = hashPinScrypt(pin);
      await secretRef.set({
        uid: session.uid,
        salt,
        hash,
        algorithm,
        updatedAt: FieldValue.serverTimestamp(),
      });
      await bumpVaultSessionEpoch(db, {
        pinConfigured: true,
        pinHashAlgorithm: algorithm,
      });

      sendJson(res, 200, {
        ok: true,
        status: 'changed',
        sessionInvalidated: true,
        message: 'Vault PIN changed. All previous Vault sessions have been invalidated.',
      });
      return;
    }

    if (action === 'recover') {
      if (!isRecentAuthTime(session.token?.auth_time)) {
        throw new HttpError(
          403,
          'Re-authenticate with your Director Firebase password before resetting your Vault PIN.',
          'REAUTH_REQUIRED'
        );
      }

      const { salt, hash, algorithm } = hashPinScrypt(pin);
      await secretRef.set({
        uid: session.uid,
        salt,
        hash,
        algorithm,
        updatedAt: FieldValue.serverTimestamp(),
      });
      await bumpVaultSessionEpoch(db, {
        pinConfigured: true,
        pinHashAlgorithm: algorithm,
      });

      sendJson(res, 200, {
        ok: true,
        status: 'recovered',
        sessionInvalidated: true,
        message:
          'Vault PIN reset using verified Director Firebase recovery. All previous Vault sessions have been invalidated.',
      });
      return;
    }

    if (action === 'verify') {
      const secretSnap = await secretRef.get();
      if (!secretSnap.exists) {
        throw new HttpError(400, 'Private Vault PIN has not been enrolled yet.', 'PIN_NOT_CONFIGURED');
      }
      const data = secretSnap.data()!;
      const valid = verifyPinScrypt(pin, String(data.salt || ''), String(data.hash || ''));

      if (!valid) {
        await db.collection('securityEvents').add({
          type: 'incorrect_pin',
          timestamp: FieldValue.serverTimestamp(),
          folderId: null,
          folderName: null,
          details: 'Incorrect Private Vault PIN entered during server verification.',
          status: 'open',
          threatImageRef: null,
          cameraCaptured: false,
          userAgent: req.headers['user-agent'] || null,
        });
        sendJson(res, 401, {
          ok: false,
          status: 'invalid',
          message: 'Incorrect Private Vault PIN.',
        });
        return;
      }

      const epoch = await getVaultSessionEpoch(db);
      const pinToken = issuePinProofToken(session.uid, 600, epoch);
      await db.collection('securitySettings').doc(SECURITY_SETTINGS_DOC).set(
        {
          pinConfigured: true,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      sendJson(res, 200, {
        ok: true,
        status: 'verified',
        pinToken,
        message: 'Vault PIN verified. Proceed to live face recognition checks.',
      });
      return;
    }

    throw new HttpError(400, 'Invalid action. Use "setup", "verify", "change", or "recover".');
  } catch (err) {
    sendErrorResponse(res, err);
  }
}
