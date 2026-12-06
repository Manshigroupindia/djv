import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { toMillis } from '@/lib/firestore';
import { parseApiResponse } from '@/services/apiResponse';
import { getApiUrl } from '@/services/cloudinary';
import type { PrivateFolder } from '@/types';

export interface PinVerificationResponse {
  ok: boolean;
  status:
    | 'verified'
    | 'changed'
    | 'recovered'
    | 'invalid'
    | 'locked'
    | 'backend_not_configured'
    | 'error';
  pinToken?: string;
  folderToken?: string;
  sessionInvalidated?: boolean;
  remainingAttempts?: number;
  lockedUntilMs?: number | null;
  message: string;
}

export function isValidFourDigitPin(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

export function getFolderLockRemainingSeconds(folder: PrivateFolder): number {
  const lockMs = toMillis(folder.lockUntil);
  if (!lockMs) return 0;
  const diff = Math.ceil((lockMs - Date.now()) / 1000);
  return diff > 0 ? diff : 0;
}

export function formatLockCountdown(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

async function getIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Firebase authentication required.');
  }
  return user.getIdToken();
}

async function postJson<T extends { ok?: boolean; status?: string; message?: string; error?: string }>(
  path: string,
  body: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): Promise<{ statusCode: number; data: T }> {
  const token = await getIdToken();
  const res = await fetch(getApiUrl(path), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
  const parsed = await parseApiResponse<T>(res, 'Security service returned an invalid response.');
  if (parsed.data === null) {
    return {
      statusCode: parsed.statusCode,
      data: {
        ok: false,
        status: 'error',
        error: parsed.errorMessage || 'Security service request failed.',
        message: parsed.errorMessage || 'Security service request failed.',
      } as T,
    };
  }
  return { statusCode: parsed.statusCode, data: parsed.data };
}

export async function setupVaultPin(
  pin: string,
  confirmPin: string
): Promise<PinVerificationResponse> {
  if (!isValidFourDigitPin(pin)) {
    return { ok: false, status: 'invalid', message: 'PIN must be exactly 4 numeric digits.' };
  }
  if (pin !== confirmPin) {
    return { ok: false, status: 'invalid', message: 'PIN and confirmation PIN do not match.' };
  }

  try {
    const { statusCode, data } = await postJson<PinVerificationResponse & { error?: string }>(
      '/api/security/pin',
      { action: 'setup', pin }
    );
    if (statusCode === 503) {
      return {
        ok: false,
        status: 'backend_not_configured',
        message: data.error || 'Server PIN service not configured.',
      };
    }
    if (statusCode >= 400) {
      return {
        ok: false,
        status: 'error',
        message: data.error || data.message || 'PIN setup failed.',
      };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: err instanceof Error ? err.message : 'Unable to reach PIN security service.',
    };
  }
}

export async function verifyVaultPin(pin: string): Promise<PinVerificationResponse> {
  if (!isValidFourDigitPin(pin)) {
    return { ok: false, status: 'invalid', message: 'Enter a valid 4-digit numeric PIN.' };
  }

  try {
    const { statusCode, data } = await postJson<PinVerificationResponse & { error?: string }>(
      '/api/security/pin',
      { action: 'verify', pin }
    );
    if (statusCode === 503) {
      return {
        ok: false,
        status: 'backend_not_configured',
        message: data.error || 'Server PIN verification is not configured.',
      };
    }
    if (statusCode === 401) {
      return {
        ok: false,
        status: 'invalid',
        message: data.message || 'Incorrect Private Vault PIN.',
      };
    }
    if (statusCode >= 400) {
      return {
        ok: false,
        status: 'error',
        message: data.error || data.message || 'PIN verification failed.',
      };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: err instanceof Error ? err.message : 'PIN verification request failed.',
    };
  }
}

export async function changeVaultPin(
  currentPin: string,
  newPin: string,
  confirmPin: string
): Promise<PinVerificationResponse> {
  if (!isValidFourDigitPin(currentPin)) {
    return { ok: false, status: 'invalid', message: 'Current PIN must be 4 numeric digits.' };
  }
  if (!isValidFourDigitPin(newPin)) {
    return { ok: false, status: 'invalid', message: 'New PIN must be 4 numeric digits.' };
  }
  if (newPin !== confirmPin) {
    return { ok: false, status: 'invalid', message: 'New PIN and confirmation PIN do not match.' };
  }

  try {
    const { statusCode, data } = await postJson<PinVerificationResponse & { error?: string }>(
      '/api/security/pin',
      { action: 'change', currentPin, pin: newPin }
    );
    if (statusCode === 401) {
      return {
        ok: false,
        status: 'invalid',
        message: data.message || 'Current Vault PIN is incorrect.',
      };
    }
    if (statusCode >= 400) {
      return {
        ok: false,
        status: 'error',
        message: data.error || data.message || 'Unable to change Vault PIN.',
      };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: err instanceof Error ? err.message : 'Vault PIN change request failed.',
    };
  }
}

export async function reauthenticateDirectorWithPassword(password: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('Signed-in Director email account is required for recovery.');
  }
  const credential = EmailAuthProvider.credential(user.email, password);
  await reauthenticateWithCredential(user, credential);
  await user.getIdToken(true);
}

export async function recoverVaultPin(
  newPin: string,
  confirmPin: string,
  firebasePassword?: string
): Promise<PinVerificationResponse> {
  if (!isValidFourDigitPin(newPin)) {
    return { ok: false, status: 'invalid', message: 'New PIN must be 4 numeric digits.' };
  }
  if (newPin !== confirmPin) {
    return { ok: false, status: 'invalid', message: 'New PIN and confirmation PIN do not match.' };
  }

  try {
    if (firebasePassword) {
      await reauthenticateDirectorWithPassword(firebasePassword);
    }

    const { statusCode, data } = await postJson<PinVerificationResponse & { error?: string }>(
      '/api/security/pin',
      { action: 'recover', pin: newPin }
    );
    if (statusCode >= 400) {
      return {
        ok: false,
        status: 'error',
        message: data.error || data.message || 'Director PIN recovery failed.',
      };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: err instanceof Error ? err.message : 'Director PIN recovery failed.',
    };
  }
}

export async function setupFolderPin(
  folderId: string,
  pin: string,
  vaultSessionToken: string | null
): Promise<PinVerificationResponse> {
  if (!isValidFourDigitPin(pin)) {
    return { ok: false, status: 'invalid', message: 'Folder PIN must be 4 numeric digits.' };
  }
  if (!vaultSessionToken) {
    return {
      ok: false,
      status: 'error',
      message: 'Active Private Vault PIN + biometric session is required to set a folder PIN.',
    };
  }

  try {
    const { statusCode, data } = await postJson<PinVerificationResponse & { error?: string }>(
      '/api/security/folder-pin',
      { action: 'setup', folderId, pin },
      { 'X-Vault-Session': vaultSessionToken }
    );
    if (statusCode >= 400) {
      return {
        ok: false,
        status: 'error',
        message: data.error || data.message || 'Failed to configure folder PIN.',
      };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: err instanceof Error ? err.message : 'Folder PIN setup request failed.',
    };
  }
}

export async function verifyFolderPinServerSide(
  folderId: string,
  pin: string,
  vaultSessionToken: string | null
): Promise<PinVerificationResponse> {
  if (!isValidFourDigitPin(pin)) {
    return { ok: false, status: 'invalid', message: 'Enter a valid 4-digit numeric PIN.' };
  }
  if (!vaultSessionToken) {
    return {
      ok: false,
      status: 'error',
      message: 'Active Private Vault PIN + biometric session is required.',
    };
  }

  try {
    const { statusCode, data } = await postJson<PinVerificationResponse & { error?: string }>(
      '/api/security/folder-pin',
      { action: 'verify', folderId, pin },
      { 'X-Vault-Session': vaultSessionToken }
    );
    if (statusCode === 423) {
      return {
        ok: false,
        status: 'locked',
        lockedUntilMs: data.lockedUntilMs ?? null,
        remainingAttempts: 0,
        message: data.message || 'Folder locked for 5 minutes.',
      };
    }
    if (statusCode === 401) {
      return {
        ok: false,
        status: 'invalid',
        remainingAttempts: data.remainingAttempts,
        message: data.message || 'Incorrect folder PIN.',
      };
    }
    if (statusCode >= 400) {
      return {
        ok: false,
        status: 'error',
        message: data.error || data.message || 'Folder PIN verification error.',
      };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: err instanceof Error ? err.message : 'Folder PIN verification error.',
    };
  }
}
