import crypto from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { FieldValue } from 'firebase-admin/firestore';
import {
  getAdminDb,
  getConfiguredDirectorUid,
  HttpError,
  isFirebaseAdminConfigured,
  verifyDirectorRequest,
} from '../../_lib/firebaseAdmin.js';
import {
  bumpVaultSessionEpoch,
  getVaultSessionEpoch,
  getVaultSessionSecret,
  hashPinScrypt,
  issuePinProofToken,
  verifyPinScrypt,
} from '../../_lib/vaultSession.js';
import {
  assertPostMethod,
  parseRequestBody,
  sendErrorResponse,
  sendJson,
} from '../../_lib/http.js';

type PinRequestBody = {
  action?: unknown;
  pin?: unknown;
  currentPin?: unknown;
};

const VAULT_PIN_SECRET_DOC = 'vaultPin';
const SECURITY_SETTINGS_DOC = 'vaultSecurity';
const RECOVERY_REAUTH_MAX_AGE_SECONDS = 300;
const KNOWN_ACTIONS = new Set(['setup', 'verify', 'change', 'recover']);

function logPinStage(
  requestId: string,
  stage: string,
  meta: Record<string, string | number | boolean | null | undefined> = {}
): void {
  console.info(
    JSON.stringify({
      scope: 'api/security/pin',
      requestId,
      stage,
      ...meta,
    })
  );
}

function isRecentAuthTime(authTimeSeconds: unknown): boolean {
  if (typeof authTimeSeconds !== 'number' || !Number.isFinite(authTimeSeconds)) {
    return false;
  }
  const age = Math.floor(Date.now() / 1000) - authTimeSeconds;
  return age >= 0 && age <= RECOVERY_REAUTH_MAX_AGE_SECONDS;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const requestId = crypto.randomBytes(4).toString('hex');
  let stage = 'init';

  try {
    stage = 'request_start';
    logPinStage(requestId, stage, {
      method: req.method || null,
      hasAuthHeader: Boolean(req.headers.authorization),
      hasContentType: Boolean(req.headers['content-type']),
      firebaseAdminConfigured: isFirebaseAdminConfigured(),
      directorUidConfigured: getConfiguredDirectorUid().length > 0,
      vaultSessionSecretLengthOk: (process.env.VAULT_SESSION_SECRET || '').trim().length >= 32,
    });

    if (!assertPostMethod(req.method, res)) {
      logPinStage(requestId, 'method_rejected', { method: req.method || null });
      return;
    }

    stage = 'verify_director_request';
    const session = await verifyDirectorRequest(req);
    logPinStage(requestId, 'director_verified', { uidMatched: true });

    stage = 'check_vault_session_secret';
    getVaultSessionSecret();
    logPinStage(requestId, 'vault_session_secret_ok');

    stage = 'parse_request_body';
    const body = parseRequestBody<PinRequestBody>(req);
    const action = body.action;
    const safeAction =
      typeof action === 'string' && KNOWN_ACTIONS.has(action) ? action : 'unknown';
    const pin = typeof body.pin === 'string' ? body.pin : '';
    const pinFormatValid = /^\d{4}$/.test(pin);
    logPinStage(requestId, 'body_parsed', { action: safeAction, pinFormatValid });

    stage = 'validate_pin_format';
    if (!pinFormatValid) {
      throw new HttpError(400, 'PIN must be exactly 4 numeric digits.', 'INVALID_PIN_FORMAT');
    }

    stage = 'init_firestore';
    const db = getAdminDb();
    const secretRef = db.collection('folderSecrets').doc(VAULT_PIN_SECRET_DOC);
    logPinStage(requestId, 'firestore_ready');

    if (action === 'setup') {
      stage = 'setup_check_existing';
      const existingPin = await secretRef.get();
      if (existingPin.exists) {
        throw new HttpError(
          403,
          'Vault PIN is already configured. Use Change PIN or Director Recovery Reset in Settings.',
          'PIN_ALREADY_CONFIGURED'
        );
      }

      stage = 'setup_scrypt_hash';
      const { salt, hash, algorithm } = hashPinScrypt(pin);

      stage = 'setup_write_secret';
      await secretRef.set({
        uid: session.uid,
        salt,
        hash,
        algorithm,
        updatedAt: FieldValue.serverTimestamp(),
      });

      stage = 'setup_bump_epoch';
      const epoch = await bumpVaultSessionEpoch(db, {
        pinConfigured: true,
        pinHashAlgorithm: algorithm,
      });

      stage = 'setup_issue_token';
      const pinToken = issuePinProofToken(session.uid, 600, epoch);
      logPinStage(requestId, 'setup_complete', { epoch });

      sendJson(res, 200, {
        ok: true,
        status: 'verified',
        pinToken,
        message: 'Private Vault PIN configured with salted scrypt hashing.',
      });
      return;
    }

    if (action === 'change') {
      stage = 'change_validate_current_format';
      const currentPin = typeof body.currentPin === 'string' ? body.currentPin : '';
      if (!/^\d{4}$/.test(currentPin)) {
        throw new HttpError(400, 'Current 4-digit PIN is required.', 'INVALID_PIN_FORMAT');
      }

      stage = 'change_read_secret';
      const secretSnap = await secretRef.get();
      if (!secretSnap.exists) {
        throw new HttpError(
          400,
          'Private Vault PIN has not been enrolled yet.',
          'PIN_NOT_CONFIGURED'
        );
      }

      stage = 'change_verify_current_scrypt';
      const existingData = secretSnap.data()!;
      const matchesCurrent = verifyPinScrypt(
        currentPin,
        String(existingData.salt || ''),
        String(existingData.hash || '')
      );
      if (!matchesCurrent) {
        stage = 'change_log_incorrect_pin';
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
        logPinStage(requestId, 'change_invalid_current_pin');
        sendJson(res, 401, {
          ok: false,
          status: 'invalid',
          message: 'Current Vault PIN is incorrect.',
        });
        return;
      }

      stage = 'change_scrypt_hash';
      const { salt, hash, algorithm } = hashPinScrypt(pin);

      stage = 'change_write_secret';
      await secretRef.set({
        uid: session.uid,
        salt,
        hash,
        algorithm,
        updatedAt: FieldValue.serverTimestamp(),
      });

      stage = 'change_bump_epoch';
      const epoch = await bumpVaultSessionEpoch(db, {
        pinConfigured: true,
        pinHashAlgorithm: algorithm,
      });
      logPinStage(requestId, 'change_complete', { epoch });

      sendJson(res, 200, {
        ok: true,
        status: 'changed',
        sessionInvalidated: true,
        message: 'Vault PIN changed. All previous Vault sessions have been invalidated.',
      });
      return;
    }

    if (action === 'recover') {
      stage = 'recover_check_recent_auth';
      if (!isRecentAuthTime(session.token?.auth_time)) {
        throw new HttpError(
          403,
          'Re-authenticate with your Director Firebase password before resetting your Vault PIN.',
          'REAUTH_REQUIRED'
        );
      }

      stage = 'recover_scrypt_hash';
      const { salt, hash, algorithm } = hashPinScrypt(pin);

      stage = 'recover_write_secret';
      await secretRef.set({
        uid: session.uid,
        salt,
        hash,
        algorithm,
        updatedAt: FieldValue.serverTimestamp(),
      });

      stage = 'recover_bump_epoch';
      const epoch = await bumpVaultSessionEpoch(db, {
        pinConfigured: true,
        pinHashAlgorithm: algorithm,
      });
      logPinStage(requestId, 'recover_complete', { epoch });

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
      stage = 'verify_read_secret';
      const secretSnap = await secretRef.get();
      logPinStage(requestId, 'verify_secret_fetched', { exists: secretSnap.exists });
      if (!secretSnap.exists) {
        throw new HttpError(
          400,
          'Private Vault PIN has not been enrolled yet.',
          'PIN_NOT_CONFIGURED'
        );
      }

      stage = 'verify_scrypt_check';
      const data = secretSnap.data()!;
      const valid = verifyPinScrypt(pin, String(data.salt || ''), String(data.hash || ''));
      logPinStage(requestId, 'verify_scrypt_done', { matched: valid });

      if (!valid) {
        stage = 'verify_log_incorrect_pin';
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

      stage = 'verify_read_epoch';
      const epoch = await getVaultSessionEpoch(db);

      stage = 'verify_issue_token';
      const pinToken = issuePinProofToken(session.uid, 600, epoch);

      stage = 'verify_update_settings';
      await db.collection('securitySettings').doc(SECURITY_SETTINGS_DOC).set(
        {
          pinConfigured: true,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      logPinStage(requestId, 'verify_complete', { epoch });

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
    console.error(
      JSON.stringify({
        scope: 'api/security/pin',
        requestId,
        stage: `error_at_${stage}`,
        statusCode: err instanceof HttpError ? err.statusCode : 500,
        code: err instanceof HttpError ? err.code : 'INTERNAL_SERVER_ERROR',
        errorName: err instanceof Error ? err.name : typeof err,
        message: err instanceof Error ? err.message : 'Unexpected server error',
      })
    );
    sendErrorResponse(res, err);
  }
}
