import crypto from 'node:crypto';
import { HttpError } from './firebaseAdmin.js';

export const DESCRIPTOR_DIMENSION = 128;
export const CALIBRATED_DESCRIPTOR_THRESHOLD = 0.5;
export const MIN_FACE_QUALITY_SCORE = 0.6;

export type FaceChallengeStep = 'blink' | 'turn_left' | 'turn_right';

export interface EncryptedDescriptorBlob {
  ciphertext: string;
  iv: string;
  authTag: string;
  alg: 'aes-256-gcm';
}

function deriveAesKey(secret: string): Buffer {
  return crypto
    .createHash('sha256')
    .update(`djv-biometric-aes-v1:${secret}`, 'utf8')
    .digest();
}

export function validateDescriptorMatrix(
  raw: unknown,
  minFrames: number,
  maxFrames: number
): number[][] {
  if (!Array.isArray(raw) || raw.length < minFrames || raw.length > maxFrames) {
    throw new HttpError(
      400,
      `Expected between ${minFrames} and ${maxFrames} face descriptor frames.`,
      'INVALID_DESCRIPTOR_COUNT'
    );
  }

  return raw.map((row, idx) => {
    if (!Array.isArray(row) || row.length !== DESCRIPTOR_DIMENSION) {
      throw new HttpError(
        400,
        `Face descriptor frame #${idx + 1} must contain exactly ${DESCRIPTOR_DIMENSION} numeric features.`,
        'INVALID_DESCRIPTOR_DIMENSION'
      );
    }
    return row.map((val) => {
      if (typeof val !== 'number' || !Number.isFinite(val) || Math.abs(val) > 10) {
        throw new HttpError(
          400,
          'Face descriptor contains non-finite or out-of-range values.',
          'INVALID_DESCRIPTOR_VALUE'
        );
      }
      return Number(val.toFixed(6));
    });
  });
}

export function euclideanDistance(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length || a.length === 0) {
    throw new HttpError(400, 'Descriptor vector dimensions do not match.');
  }
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

export function evaluateDescriptorMatch(
  capturedFrames: readonly number[][],
  enrolledFrames: readonly number[][],
  threshold = CALIBRATED_DESCRIPTOR_THRESHOLD
): {
  matched: boolean;
  bestDistance: number;
  medianDistance: number;
  matchedFrameCount: number;
  threshold: number;
} {
  if (capturedFrames.length === 0 || enrolledFrames.length === 0) {
    return {
      matched: false,
      bestDistance: 999,
      medianDistance: 999,
      matchedFrameCount: 0,
      threshold,
    };
  }

  const perFrameBest = capturedFrames.map((captured) => {
    let best = Infinity;
    for (const enrolled of enrolledFrames) {
      const dist = euclideanDistance(captured, enrolled);
      if (dist < best) best = dist;
    }
    return best;
  });

  const sorted = [...perFrameBest].sort((x, y) => x - y);
  const bestDistance = Number(sorted[0].toFixed(4));
  const mid = Math.floor(sorted.length / 2);
  const medianRaw =
    sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const medianDistance = Number(medianRaw.toFixed(4));
  const matchedFrameCount = perFrameBest.filter((d) => d <= threshold).length;
  const requiredMatches = Math.ceil(capturedFrames.length * 0.6);

  const matched =
    bestDistance <= threshold &&
    medianDistance <= threshold + 0.03 &&
    matchedFrameCount >= requiredMatches;

  return {
    matched,
    bestDistance,
    medianDistance,
    matchedFrameCount,
    threshold,
  };
}

export function encryptDescriptorPayload(
  descriptors: number[][],
  secret: string
): EncryptedDescriptorBlob {
  const key = deriveAesKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(descriptors), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    alg: 'aes-256-gcm',
  };
}

export function decryptDescriptorPayload(
  blob: EncryptedDescriptorBlob,
  secret: string
): number[][] {
  if (!blob || blob.alg !== 'aes-256-gcm' || !blob.ciphertext || !blob.iv || !blob.authTag) {
    throw new HttpError(500, 'Corrupted encrypted biometric template record.');
  }

  try {
    const key = deriveAesKey(secret);
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(blob.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(blob.authTag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(blob.ciphertext, 'base64')),
      decipher.final(),
    ]);
    const parsed = JSON.parse(decrypted.toString('utf8')) as unknown;
    return validateDescriptorMatrix(parsed, 1, 16);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(500, 'Unable to decrypt stored biometric template.');
  }
}

export function generateRandomizedChallenges(): FaceChallengeStep[] {
  const turnStep: FaceChallengeStep = crypto.randomInt(2) === 0 ? 'turn_left' : 'turn_right';
  return crypto.randomInt(2) === 0 ? ['blink', turnStep] : [turnStep, 'blink'];
}
