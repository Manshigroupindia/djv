import crypto from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  CALIBRATED_DESCRIPTOR_THRESHOLD,
  MIN_FACE_QUALITY_SCORE,
  decryptDescriptorPayload,
  encryptDescriptorPayload,
  evaluateDescriptorMatch,
  generateRandomizedChallenges,
  validateDescriptorMatrix,
  type EncryptedDescriptorBlob,
} from '../../_lib/biometricCrypto.js';
import { getAdminDb, HttpError, verifyDirectorRequest } from '../../_lib/firebaseAdmin.js';
import {
  assertPostMethod,
  parseRequestBody,
  sendErrorResponse,
} from '../../_lib/http.js';
import {
  assertEpochCurrent,
  bumpVaultSessionEpoch,
  getVaultSessionEpoch,
  getVaultSessionSecret,
  issueBiometricChallengeToken,
  issueVaultSessionToken,
  verifyBiometricChallengeToken,
  verifyPinProofHeader,
  verifyVaultSessionHeader,
} from '../../_lib/vaultSession.js';

type BiometricRequestBody = {
  action?: unknown;
  descriptors?: unknown;
  poses?: unknown;
  avgQuality?: unknown;
  challengeToken?: unknown;
  telemetry?: unknown;
  frameBase64?: unknown;
};

interface ChallengeTelemetryPayload {
  completedChallenges?: unknown;
  frameCount?: unknown;
  minQualityScore?: unknown;
  continuousStream?: unknown;
  durationMs?: unknown;
  noFaceDetected?: unknown;
  multipleFacesDetected?: unknown;
}

const SECURITY_MODEL_LABEL = 'client_side_convenience';
const PROVIDER_LABEL = 'browser-face-api-mediapipe';
const RECOVERY_REAUTH_MAX_AGE_SECONDS = 300;

function assertRecentFirebaseReauth(authTimeSeconds: unknown): boolean {
  if (typeof authTimeSeconds !== 'number' || !Number.isFinite(authTimeSeconds)) {
    return false;
  }
  const ageSeconds = Math.floor(Date.now() / 1000) - authTimeSeconds;
  return ageSeconds >= 0 && ageSeconds <= RECOVERY_REAUTH_MAX_AGE_SECONDS;
}

async function authorizeSensitiveCredentialChange(params: {
  req: VercelRequest;
  db: Firestore;
  uid: string;
  authTime?: number;
}): Promise<void> {
  const { req, db, uid, authTime } = params;

  const hasPinHeader = Boolean(req.headers['x-pin-token']);
  if (hasPinHeader) {
    const pinPayload = verifyPinProofHeader(req, uid);
    await assertEpochCurrent(db, pinPayload);
    return;
  }

  const hasVaultHeader = Boolean(req.headers['x-vault-session']);
  if (hasVaultHeader) {
    const vaultPayload = verifyVaultSessionHeader(req, uid);
    await assertEpochCurrent(db, vaultPayload);
    return;
  }

  if (assertRecentFirebaseReauth(authTime)) {
    return;
  }

  throw new HttpError(
    403,
    'Verify your Vault PIN, unlock the Vault session, or re-authenticate with your Director Firebase password before modifying face templates.',
    'CREDENTIAL_REAUTH_REQUIRED'
  );
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    if (!assertPostMethod(req.method, res)) return;
    const session = await verifyDirectorRequest(req);
    const body = parseRequestBody<BiometricRequestBody>(req);
    const action = body.action;

    if (
      action !== 'enroll' &&
      action !== 'challenge' &&
      action !== 'verify' &&
      action !== 'reset'
    ) {
      throw new HttpError(
        400,
        'Invalid biometric action. Use "enroll", "challenge", "verify", or "reset".'
      );
    }

    if (typeof body.frameBase64 === 'string' && body.frameBase64.length > 0) {
      throw new HttpError(
        400,
        'Raw camera photographs are never stored or accepted as biometric templates. Generate 128-D descriptors in the browser.',
        'RAW_IMAGE_REJECTED'
      );
    }

    const db = getAdminDb();
    const secret = getVaultSessionSecret();
    const templateRef = db.collection('biometricTemplates').doc(session.uid);

    if (action === 'enroll') {
      const existingSnap = await templateRef.get();
      const existingData = existingSnap.exists ? existingSnap.data() : null;
      const hasActiveTemplate = Boolean(
        existingSnap.exists && existingData && !existingData.revokedAt && existingData.encryptedPayload
      );

      if (hasActiveTemplate) {
        await authorizeSensitiveCredentialChange({
          req,
          db,
          uid: session.uid,
          authTime: session.token?.auth_time,
        });
      }

      const descriptors = validateDescriptorMatrix(body.descriptors, 3, 8);
      const avgQuality = typeof body.avgQuality === 'number' ? body.avgQuality : 0;
      if (!Number.isFinite(avgQuality) || avgQuality < MIN_FACE_QUALITY_SCORE) {
        throw new HttpError(
          400,
          'Captured face quality is too low for enrollment. Ensure good lighting and one clear face.',
          'POOR_QUALITY'
        );
      }

      const poses = Array.isArray(body.poses)
        ? body.poses.filter((p): p is string => typeof p === 'string').slice(0, 8)
        : [];
      if (poses.length < 2) {
        throw new HttpError(
          400,
          'Multi-pose capture is required during enrollment (center plus left/right head pose).',
          'INSUFFICIENT_POSES'
        );
      }

      const prevTemplateId =
        typeof existingData?.templateId === 'string' ? existingData.templateId : null;
      const prevVersion =
        typeof existingData?.templateVersion === 'number' ? existingData.templateVersion : 0;
      const prevRevoked = Array.isArray(existingData?.revokedTemplateIds)
        ? (existingData.revokedTemplateIds.filter((id): id is string => typeof id === 'string') as string[])
        : [];

      const revokedTemplateIds = prevTemplateId
        ? [prevTemplateId, ...prevRevoked].slice(0, 20)
        : prevRevoked.slice(0, 20);

      const newTemplateId = crypto.randomUUID();
      const newTemplateVersion = prevVersion + 1;
      const encryptedPayload = encryptDescriptorPayload(descriptors, secret);

      const nextEpoch = await bumpVaultSessionEpoch(db, {
        biometricEnrolled: true,
        biometricProvider: PROVIDER_LABEL,
        biometricSecurityModel: SECURITY_MODEL_LABEL,
        templateVersion: newTemplateVersion,
      });

      await templateRef.set({
        uid: session.uid,
        templateId: newTemplateId,
        templateVersion: newTemplateVersion,
        providerName: PROVIDER_LABEL,
        securityModel: SECURITY_MODEL_LABEL,
        algorithm: 'face-api.js-128d+mediapipe-challenges',
        descriptorCount: descriptors.length,
        poses,
        encryptedPayload,
        revokedTemplateIds,
        revokedAt: null,
        sessionEpoch: nextEpoch,
        updatedAt: FieldValue.serverTimestamp(),
      });

      res.status(200).json({
        ok: true,
        verified: false,
        status: 'enrolled',
        templateId: newTemplateId,
        templateVersion: newTemplateVersion,
        revokedOldTemplate: Boolean(prevTemplateId),
        sessionInvalidated: true,
        securityModel: SECURITY_MODEL_LABEL,
        message: prevTemplateId
          ? 'New encrypted face descriptors enrolled. Old template and previous sessions have been revoked.'
          : 'Encrypted face descriptors enrolled (browser-side convenience verification).',
      });
      return;
    }

    if (action === 'reset') {
      await authorizeSensitiveCredentialChange({
        req,
        db,
        uid: session.uid,
        authTime: session.token?.auth_time,
      });

      const existingSnap = await templateRef.get();
      const existingData = existingSnap.exists ? existingSnap.data() : null;
      const prevTemplateId =
        typeof existingData?.templateId === 'string' ? existingData.templateId : null;
      const prevRevoked = Array.isArray(existingData?.revokedTemplateIds)
        ? (existingData.revokedTemplateIds.filter((id): id is string => typeof id === 'string') as string[])
        : [];

      await bumpVaultSessionEpoch(db, {
        biometricEnrolled: false,
        biometricProvider: null,
      });

      if (existingSnap.exists) {
        await templateRef.set({
          uid: session.uid,
          templateId: null,
          templateVersion:
            typeof existingData?.templateVersion === 'number' ? existingData.templateVersion : 0,
          encryptedPayload: null,
          revokedTemplateIds: prevTemplateId
            ? [prevTemplateId, ...prevRevoked].slice(0, 20)
            : prevRevoked.slice(0, 20),
          revokedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      res.status(200).json({
        ok: true,
        verified: false,
        status: 'reset',
        sessionInvalidated: true,
        message: 'Enrolled face template revoked and all previous Vault sessions invalidated.',
      });
      return;
    }

    // Challenge & Verify both strictly require prior PIN proof and matching session epoch
    const pinPayload = verifyPinProofHeader(req, session.uid);
    await assertEpochCurrent(db, pinPayload);

    const templateSnap = await templateRef.get();
    const templateData = templateSnap.exists ? templateSnap.data() : null;
    if (
      !templateSnap.exists ||
      !templateData ||
      templateData.revokedAt ||
      !templateData.templateId ||
      !templateData.encryptedPayload
    ) {
      throw new HttpError(
        400,
        'Director face template is not enrolled or has been reset. Enroll your face first.',
        'BIOMETRIC_NOT_ENROLLED'
      );
    }

    const templateId = String(templateData.templateId);
    const templateVersion = Number(templateData.templateVersion || 1);
    const currentEpoch = await getVaultSessionEpoch(db);

    if (action === 'challenge') {
      const challenges = generateRandomizedChallenges();
      const challengeToken = issueBiometricChallengeToken({
        uid: session.uid,
        templateId,
        templateVersion,
        challenges,
        epoch: currentEpoch,
      });

      const enrolledDescriptors = decryptDescriptorPayload(
        templateData.encryptedPayload as EncryptedDescriptorBlob,
        secret
      );

      res.status(200).json({
        ok: true,
        status: 'challenge_issued',
        challengeToken,
        challenges,
        templateId,
        templateVersion,
        distanceThreshold: CALIBRATED_DESCRIPTOR_THRESHOLD,
        enrolledDescriptors,
        securityModel: SECURITY_MODEL_LABEL,
        notice:
          'Browser-side convenience verification only: face recognition and blink/head-turn challenges run in the browser and do not provide spoof-proof anti-spoofing.',
      });
      return;
    }

    // action === 'verify'
    const challengeTokenStr =
      typeof body.challengeToken === 'string' ? body.challengeToken : '';
    const challengePayload = verifyBiometricChallengeToken(challengeTokenStr, session.uid);
    await assertEpochCurrent(db, challengePayload);

    if (
      challengePayload.templateId !== templateId ||
      challengePayload.templateVersion !== templateVersion
    ) {
      throw new HttpError(
        403,
        'This face verification challenge belongs to a revoked or outdated template. Re-start verification.',
        'TEMPLATE_REVOKED'
      );
    }

    const telemetry = (body.telemetry || {}) as ChallengeTelemetryPayload;
    if (telemetry.noFaceDetected === true) {
      res.status(400).json({
        verified: false,
        status: 'no_face',
        message: 'No face detected during verification. Center your face clearly in front of the camera.',
      });
      return;
    }
    if (telemetry.multipleFacesDetected === true) {
      res.status(400).json({
        verified: false,
        status: 'multiple_faces',
        message: 'Multiple faces detected. Only one person may be visible during verification.',
      });
      return;
    }

    const minQuality = typeof telemetry.minQualityScore === 'number' ? telemetry.minQualityScore : 0;
    if (!Number.isFinite(minQuality) || minQuality < MIN_FACE_QUALITY_SCORE) {
      res.status(400).json({
        verified: false,
        status: 'poor_quality',
        message: 'Face detection quality was too low. Improve lighting and move closer to the camera.',
      });
      return;
    }

    const completed = Array.isArray(telemetry.completedChallenges)
      ? telemetry.completedChallenges.filter((c): c is string => typeof c === 'string')
      : [];
    const allChallengesDone = challengePayload.challenges.every((reqStep) =>
      completed.includes(reqStep)
    );
    const continuousStream = telemetry.continuousStream === true;
    const durationMs = typeof telemetry.durationMs === 'number' ? telemetry.durationMs : 0;

    if (!allChallengesDone || !continuousStream || durationMs < 600) {
      res.status(400).json({
        verified: false,
        status: 'challenge_incomplete',
        message:
          'Randomized blink and head-turn challenges were not completed over a continuous live camera session.',
      });
      return;
    }

    const submittedDescriptors = validateDescriptorMatrix(body.descriptors, 3, 12);
    const enrolledDescriptors = decryptDescriptorPayload(
      templateData.encryptedPayload as EncryptedDescriptorBlob,
      secret
    );

    const match = evaluateDescriptorMatch(
      submittedDescriptors,
      enrolledDescriptors,
      CALIBRATED_DESCRIPTOR_THRESHOLD
    );

    if (!match.matched) {
      await db.collection('securityEvents').add({
        type: 'face_verification_failed',
        timestamp: FieldValue.serverTimestamp(),
        folderId: null,
        folderName: null,
        details: `Browser face descriptor mismatch (bestDistance=${match.bestDistance}, median=${match.medianDistance}, threshold=${match.threshold}).`,
        status: 'open',
        threatImageRef: null,
        cameraCaptured: false,
        userAgent: req.headers['user-agent'] || null,
      });

      res.status(401).json({
        verified: false,
        status: 'mismatch',
        bestDistance: match.bestDistance,
        medianDistance: match.medianDistance,
        threshold: match.threshold,
        message: `Face did not match the enrolled Director template (distance ${match.bestDistance} exceeded calibrated threshold ${match.threshold}).`,
      });
      return;
    }

    const vaultSessionToken = issueVaultSessionToken(session.uid, 1800, currentEpoch);
    res.status(200).json({
      verified: true,
      status: 'verified',
      bestDistance: match.bestDistance,
      medianDistance: match.medianDistance,
      threshold: match.threshold,
      vaultSessionToken,
      securityModel: SECURITY_MODEL_LABEL,
      message:
        'Vault unlocked (PIN + browser-side face recognition & challenge convenience check).',
    });
  } catch (err) {
    sendErrorResponse(res, err);
  }
}
