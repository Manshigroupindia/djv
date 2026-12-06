import { auth } from '@/lib/firebase';
import { parseApiResponse } from '@/services/apiResponse';
import { getApiUrl } from '@/services/cloudinary';
import type {
  ChallengeVerificationTelemetry,
  EnrollmentPose,
  FaceChallengeStep,
} from '@/services/faceRecognition';
import type { CameraPermissionState } from '@/types';

export interface BiometricResult {
  verified: boolean;
  ok?: boolean;
  status:
    | 'verified'
    | 'enrolled'
    | 'reset'
    | 'mismatch'
    | 'no_face'
    | 'multiple_faces'
    | 'poor_quality'
    | 'challenge_incomplete'
    | 'error';
  vaultSessionToken?: string;
  templateId?: string;
  templateVersion?: number;
  sessionInvalidated?: boolean;
  bestDistance?: number;
  threshold?: number;
  message: string;
}

export interface BiometricChallengeResponse {
  ok: boolean;
  status: string;
  challengeToken: string;
  challenges: FaceChallengeStep[];
  templateId: string;
  templateVersion: number;
  distanceThreshold: number;
  enrolledDescriptors: number[][];
  securityModel: string;
  notice?: string;
}

export interface CameraRequestResult {
  state: CameraPermissionState;
  stream: MediaStream | null;
  errorMessage: string | null;
}

export function isCameraApiSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
  );
}

async function getIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Firebase authentication required.');
  return user.getIdToken();
}

async function reportBrowserCameraEvent(
  type: 'camera_permission_denied' | 'camera_unavailable',
  details: string
): Promise<void> {
  try {
    const token = await getIdToken();
    await fetch(getApiUrl('/api/security/events'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ type, details }),
    });
  } catch {
    // Do not block UI if offline
  }
}

export async function queryCameraPermissionStatus(): Promise<CameraPermissionState> {
  if (!isCameraApiSupported()) return 'unavailable';
  try {
    if ('permissions' in navigator && navigator.permissions.query) {
      const result = await navigator.permissions.query({ name: 'camera' as PermissionName });
      if (result.state === 'granted') return 'granted';
      if (result.state === 'denied') return 'denied';
      return 'idle';
    }
  } catch {
    // Safari/iOS may throw for 'camera' permission query
  }
  return 'idle';
}

export async function requestFrontCameraStream(): Promise<CameraRequestResult> {
  if (!isCameraApiSupported()) {
    await reportBrowserCameraEvent(
      'camera_unavailable',
      'Browser mediaDevices API unavailable or insecure context (HTTPS required).'
    );
    return {
      state: 'unavailable',
      stream: null,
      errorMessage:
        'Front camera is unavailable. Ensure a camera is connected and the app is served over HTTPS.',
    };
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'user' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
    return {
      state: 'granted',
      stream,
      errorMessage: null,
    };
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      await reportBrowserCameraEvent(
        'camera_permission_denied',
        'Director or visitor denied front-camera permission during vault verification.'
      );
      return {
        state: 'denied',
        stream: null,
        errorMessage:
          'Camera permission was denied. Enable camera access in browser site settings to continue face recognition.',
      };
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      await reportBrowserCameraEvent(
        'camera_unavailable',
        'No front-facing camera hardware detected on this device.'
      );
      return {
        state: 'unavailable',
        stream: null,
        errorMessage: 'No front camera was detected on this device.',
      };
    }
    return {
      state: 'error',
      stream: null,
      errorMessage:
        err instanceof Error
          ? err.message
          : 'Camera could not be initialized. Close other apps using the camera and retry.',
    };
  }
}

export function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) return;
  stream.getTracks().forEach((track) => track.stop());
}

export async function captureVideoFrameBlob(videoEl: HTMLVideoElement): Promise<Blob> {
  if (!videoEl.videoWidth || !videoEl.videoHeight) {
    throw new Error('Camera video stream is not ready yet.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = videoEl.videoWidth;
  canvas.height = videoEl.videoHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize canvas context for frame capture.');
  }
  ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode captured frame.'));
      },
      'image/jpeg',
      0.9
    );
  });
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Enrolls encrypted 128-D face descriptors (never raw camera photographs or localStorage).
 */
export async function enrollDirectorFaceDescriptors(params: {
  descriptors: number[][];
  poses: EnrollmentPose[];
  avgQuality: number;
  pinToken?: string | null;
  vaultSessionToken?: string | null;
}): Promise<BiometricResult> {
  try {
    const token = await getIdToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
    if (params.pinToken) headers['X-Pin-Token'] = params.pinToken;
    if (params.vaultSessionToken) headers['X-Vault-Session'] = params.vaultSessionToken;

    const res = await fetch(getApiUrl('/api/security/biometric'), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'enroll',
        descriptors: params.descriptors,
        poses: params.poses,
        avgQuality: params.avgQuality,
      }),
    });
    const parsed = await parseApiResponse<BiometricResult & { error?: string }>(
      res,
      'Face enrollment failed.'
    );
    if (!parsed.ok || !parsed.data) {
      return {
        verified: false,
        status: 'error',
        message: parsed.errorMessage || 'Face enrollment failed.',
      };
    }
    return parsed.data;
  } catch (err) {
    return {
      verified: false,
      status: 'error',
      message: err instanceof Error ? err.message : 'Face enrollment request failed.',
    };
  }
}

/**
 * Requests a randomized MediaPipe challenge + decrypted descriptors strictly after PIN verification.
 */
export async function fetchBiometricChallenge(
  pinToken: string | null
): Promise<BiometricChallengeResponse> {
  if (!pinToken) {
    throw new Error('Verify your 4-digit Vault PIN before starting face recognition.');
  }
  const token = await getIdToken();
  const res = await fetch(getApiUrl('/api/security/biometric'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-Pin-Token': pinToken,
    },
    body: JSON.stringify({ action: 'challenge' }),
  });
  const parsed = await parseApiResponse<
    BiometricChallengeResponse & { error?: string; message?: string }
  >(res, 'Unable to start face verification challenge.');
  if (!parsed.ok || !parsed.data) {
    throw new Error(parsed.errorMessage || 'Unable to start face verification challenge.');
  }
  return parsed.data;
}

/**
 * Submits live face descriptors and MediaPipe challenge telemetry for server distance verification
 * and vaultSessionToken issuance.
 */
export async function verifyDirectorFaceDescriptors(params: {
  pinToken: string | null;
  challengeToken: string;
  descriptors: number[][];
  telemetry: ChallengeVerificationTelemetry;
}): Promise<BiometricResult> {
  if (!params.pinToken) {
    return {
      verified: false,
      status: 'error',
      message: 'Verify your 4-digit Vault PIN before face verification.',
    };
  }

  try {
    const token = await getIdToken();
    const res = await fetch(getApiUrl('/api/security/biometric'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Pin-Token': params.pinToken,
      },
      body: JSON.stringify({
        action: 'verify',
        challengeToken: params.challengeToken,
        descriptors: params.descriptors,
        telemetry: params.telemetry,
      }),
    });
    const parsed = await parseApiResponse<BiometricResult & { error?: string }>(
      res,
      'Face verification failed.'
    );
    if (!parsed.data || (!parsed.ok && !parsed.data.status)) {
      return {
        verified: false,
        status: 'error',
        message: parsed.errorMessage || 'Face verification failed.',
      };
    }
    return {
      ...parsed.data,
      message: parsed.data.message || parsed.data.error || 'Face verification completed.',
    };
  } catch (err) {
    return {
      verified: false,
      status: 'error',
      message: err instanceof Error ? err.message : 'Face verification request failed.',
    };
  }
}

/**
 * Revokes enrolled face templates and invalidates all active Vault sessions.
 */
export async function resetDirectorFaceTemplate(params?: {
  pinToken?: string | null;
  vaultSessionToken?: string | null;
}): Promise<BiometricResult> {
  try {
    const token = await getIdToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
    if (params?.pinToken) headers['X-Pin-Token'] = params.pinToken;
    if (params?.vaultSessionToken) headers['X-Vault-Session'] = params.vaultSessionToken;

    const res = await fetch(getApiUrl('/api/security/biometric'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'reset' }),
    });
    const parsed = await parseApiResponse<BiometricResult & { error?: string }>(
      res,
      'Unable to reset face template.'
    );
    if (!parsed.ok || !parsed.data) {
      return {
        verified: false,
        status: 'error',
        message: parsed.errorMessage || 'Unable to reset face template.',
      };
    }
    return parsed.data;
  } catch (err) {
    return {
      verified: false,
      status: 'error',
      message: err instanceof Error ? err.message : 'Face template reset failed.',
    };
  }
}

/**
 * Security-Camera Threat Capture Workflow
 * - Triggered ONLY when camera permission has already been granted.
 * - Stores threat image strictly in Private Photos Account 1, NEVER public accounts.
 */
export async function triggerThreatCaptureIfPermitted(params: {
  cameraPermission: CameraPermissionState;
  activeVideoElement?: HTMLVideoElement | null;
  folderId?: string | null;
  folderName?: string | null;
  reason: string;
}): Promise<{ captured: boolean; threatImageRef: string | null }> {
  if (params.cameraPermission !== 'granted' || !params.activeVideoElement) {
    return { captured: false, threatImageRef: null };
  }

  try {
    const blob = await captureVideoFrameBlob(params.activeVideoElement);
    const frameBase64 = await blobToBase64(blob);
    const token = await getIdToken();

    const res = await fetch(getApiUrl('/api/security/threat-capture'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        frameBase64,
        folderId: params.folderId ?? null,
        folderName: params.folderName ?? null,
        reason: params.reason,
      }),
    });
    const parsed = await parseApiResponse<{ captured?: boolean; threatImageRef?: string }>(
      res,
      'Threat capture failed.'
    );
    if (!parsed.ok || !parsed.data) return { captured: false, threatImageRef: null };
    return {
      captured: Boolean(parsed.data.captured && parsed.data.threatImageRef),
      threatImageRef: parsed.data.threatImageRef ?? null,
    };
  } catch {
    return { captured: false, threatImageRef: null };
  }
}
