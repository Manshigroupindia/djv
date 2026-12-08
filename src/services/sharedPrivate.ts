import { zipSync } from 'fflate';
import { auth } from '@/lib/firebase';
import { reauthenticateDirectorWithPassword } from '@/services/pinSecurity';
import { parseApiResponse } from '@/services/apiResponse';
import {
  detectMediaType,
  getApiUrl,
  validateFileForUpload,
} from '@/services/cloudinary';
import type {
  SharedPrivateFolder,
  SharedPrivateMediaItem,
  SharedPrivateSecurityEvent,
  SharedPrivateStatus,
} from '@/types';

export class SharedPrivateApiError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, message: string, code = 'SHARED_PRIVATE_ERROR') {
    super(message);
    this.name = 'SharedPrivateApiError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

async function getDirectorIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new SharedPrivateApiError(
      401,
      'Director Firebase sign-in is required.',
      'MISSING_AUTH_TOKEN'
    );
  }
  return user.getIdToken();
}

function buildViewerHeaders(params?: {
  sessionToken?: string | null;
  folderToken?: string | null;
  json?: boolean;
}): Record<string, string> {
  const headers: Record<string, string> = {};
  if (params?.json) headers['Content-Type'] = 'application/json';
  if (params?.sessionToken) headers['X-Shared-Private-Session'] = params.sessionToken;
  if (params?.folderToken) headers['X-Shared-Private-Folder'] = params.folderToken;
  return headers;
}

async function callSharedPrivateApi<T>(
  url: string,
  init: RequestInit,
  fallbackError: string
): Promise<T> {
  const res = await fetch(getApiUrl(url), init);
  const parsed = await parseApiResponse<T & { code?: string; error?: string; message?: string }>(
    res,
    fallbackError
  );
  if (!parsed.ok || !parsed.data) {
    throw new SharedPrivateApiError(
      parsed.statusCode,
      parsed.errorMessage || fallbackError,
      parsed.data?.code || 'SHARED_PRIVATE_ERROR'
    );
  }
  return parsed.data;
}

export async function fetchSharedPrivateStatus(): Promise<SharedPrivateStatus> {
  const data = await callSharedPrivateApi<SharedPrivateStatus>(
    '/api/shared-private?action=status',
    { method: 'GET' },
    'Unable to load Shared Private status.'
  );
  return {
    pinConfigured: Boolean(data.pinConfigured),
    locked: Boolean(data.locked),
    lockedUntilMs: typeof data.lockedUntilMs === 'number' ? data.lockedUntilMs : null,
    remainingAttempts: typeof data.remainingAttempts === 'number' ? data.remainingAttempts : 3,
    cloudinary: data.cloudinary ?? {
      photosConfigured: false,
      videosConfigured: false,
      allConfigured: false,
    },
  };
}

export async function verifySharedPrivateMasterPin(pin: string): Promise<{
  ok: boolean;
  status: 'verified' | 'invalid' | 'locked' | 'error';
  sessionToken?: string;
  expiresAt?: number;
  remainingAttempts?: number;
  lockedUntilMs?: number | null;
  message: string;
}> {
  if (!/^\d{4}$/.test(pin)) {
    return {
      ok: false,
      status: 'invalid',
      message: 'Shared Private PIN must be exactly 4 numeric digits.',
    };
  }

  const res = await fetch(getApiUrl('/api/shared-private'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'verifyMasterPin', pin }),
  });

  const parsed = await parseApiResponse<{
    ok?: boolean;
    status?: 'verified' | 'invalid' | 'locked';
    sessionToken?: string;
    expiresAt?: number;
    remainingAttempts?: number;
    lockedUntilMs?: number | null;
    message?: string;
  }>(res, 'Unable to verify Shared Private PIN.');

  if (parsed.data && parsed.data.status) {
    return {
      ok: Boolean(parsed.data.ok),
      status: parsed.data.status,
      sessionToken: parsed.data.sessionToken,
      expiresAt: parsed.data.expiresAt,
      remainingAttempts: parsed.data.remainingAttempts,
      lockedUntilMs: parsed.data.lockedUntilMs,
      message: parsed.data.message || parsed.errorMessage || 'PIN check complete.',
    };
  }

  return {
    ok: false,
    status: 'error',
    message: parsed.errorMessage || 'Unable to verify Shared Private PIN.',
  };
}

export async function listSharedPrivateFolders(
  sessionToken: string
): Promise<SharedPrivateFolder[]> {
  const data = await callSharedPrivateApi<{ folders: SharedPrivateFolder[] }>(
    '/api/shared-private?action=folders',
    {
      method: 'GET',
      headers: buildViewerHeaders({ sessionToken }),
    },
    'Unable to load Shared Private folders.'
  );
  return data.folders || [];
}

export async function createSharedPrivateFolder(params: {
  name: string;
  pin?: string;
  sessionToken: string;
}): Promise<{
  folder: SharedPrivateFolder;
  folderToken: string | null;
  folderTokenExpiresAt: number | null;
}> {
  return callSharedPrivateApi(
    '/api/shared-private',
    {
      method: 'POST',
      headers: buildViewerHeaders({ sessionToken: params.sessionToken, json: true }),
      body: JSON.stringify({
        action: 'createFolder',
        name: params.name,
        ...(params.pin ? { pin: params.pin } : {}),
      }),
    },
    'Failed to create Shared Private folder.'
  );
}

export async function renameSharedPrivateFolder(params: {
  folderId: string;
  name: string;
  sessionToken: string;
  folderToken?: string | null;
}): Promise<void> {
  await callSharedPrivateApi(
    '/api/shared-private',
    {
      method: 'POST',
      headers: buildViewerHeaders({
        sessionToken: params.sessionToken,
        folderToken: params.folderToken,
        json: true,
      }),
      body: JSON.stringify({
        action: 'renameFolder',
        folderId: params.folderId,
        name: params.name,
      }),
    },
    'Failed to rename Shared Private folder.'
  );
}

export async function deleteSharedPrivateFolder(params: {
  folderId: string;
  sessionToken: string;
  folderToken?: string | null;
}): Promise<void> {
  await callSharedPrivateApi(
    '/api/shared-private',
    {
      method: 'POST',
      headers: buildViewerHeaders({
        sessionToken: params.sessionToken,
        folderToken: params.folderToken,
        json: true,
      }),
      body: JSON.stringify({
        action: 'deleteFolder',
        folderId: params.folderId,
      }),
    },
    'Failed to delete Shared Private folder.'
  );
}

export async function verifySharedPrivateFolderPin(params: {
  folderId: string;
  pin: string;
  sessionToken: string;
}): Promise<{
  ok: boolean;
  status: 'verified' | 'invalid' | 'locked' | 'error';
  folderToken?: string;
  expiresAt?: number;
  remainingAttempts?: number;
  lockedUntilMs?: number | null;
  message: string;
}> {
  if (!/^\d{4}$/.test(params.pin)) {
    return {
      ok: false,
      status: 'invalid',
      message: 'Folder PIN must be exactly 4 numeric digits.',
    };
  }

  const res = await fetch(getApiUrl('/api/shared-private'), {
    method: 'POST',
    headers: buildViewerHeaders({ sessionToken: params.sessionToken, json: true }),
    body: JSON.stringify({
      action: 'verifyFolderPin',
      folderId: params.folderId,
      pin: params.pin,
    }),
  });

  const parsed = await parseApiResponse<{
    ok?: boolean;
    status?: 'verified' | 'invalid' | 'locked';
    folderToken?: string;
    expiresAt?: number;
    remainingAttempts?: number;
    lockedUntilMs?: number | null;
    message?: string;
  }>(res, 'Unable to verify folder PIN.');

  if (parsed.data && parsed.data.status) {
    return {
      ok: Boolean(parsed.data.ok),
      status: parsed.data.status,
      folderToken: parsed.data.folderToken,
      expiresAt: parsed.data.expiresAt,
      remainingAttempts: parsed.data.remainingAttempts,
      lockedUntilMs: parsed.data.lockedUntilMs,
      message: parsed.data.message || parsed.errorMessage || 'Folder PIN check complete.',
    };
  }

  return {
    ok: false,
    status: 'error',
    message: parsed.errorMessage || 'Unable to verify folder PIN.',
  };
}

export async function setSharedPrivateFolderPin(params: {
  folderId: string;
  pin: string;
  currentPin?: string;
  sessionToken: string;
  folderToken?: string | null;
}): Promise<{ hasPin: boolean; folderToken: string; expiresAt: number; message: string }> {
  return callSharedPrivateApi(
    '/api/shared-private',
    {
      method: 'POST',
      headers: buildViewerHeaders({
        sessionToken: params.sessionToken,
        folderToken: params.folderToken,
        json: true,
      }),
      body: JSON.stringify({
        action: 'setFolderPin',
        folderId: params.folderId,
        pin: params.pin,
        ...(params.currentPin ? { currentPin: params.currentPin } : {}),
      }),
    },
    'Failed to update folder PIN.'
  );
}

export async function removeSharedPrivateFolderPin(params: {
  folderId: string;
  currentPin: string;
  sessionToken: string;
  folderToken?: string | null;
}): Promise<{ hasPin: boolean; message: string }> {
  return callSharedPrivateApi(
    '/api/shared-private',
    {
      method: 'POST',
      headers: buildViewerHeaders({
        sessionToken: params.sessionToken,
        folderToken: params.folderToken,
        json: true,
      }),
      body: JSON.stringify({
        action: 'removeFolderPin',
        folderId: params.folderId,
        currentPin: params.currentPin,
      }),
    },
    'Failed to remove folder PIN.'
  );
}

export async function listSharedPrivateMedia(params: {
  folderId: string;
  sessionToken: string;
  folderToken?: string | null;
}): Promise<{
  folder: SharedPrivateFolder;
  items: SharedPrivateMediaItem[];
  cloudinaryConfigured: boolean;
}> {
  return callSharedPrivateApi(
    `/api/shared-private?action=listMedia&folderId=${encodeURIComponent(params.folderId)}`,
    {
      method: 'GET',
      headers: buildViewerHeaders({
        sessionToken: params.sessionToken,
        folderToken: params.folderToken,
      }),
    },
    'Unable to load Shared Private media.'
  );
}

export async function accessSharedPrivateMedia(params: {
  mediaId: string;
  sessionToken: string;
  folderToken?: string | null;
}): Promise<{
  mediaId: string;
  previewUrl: string;
  downloadUrl: string;
  expiresAt: number;
}> {
  return callSharedPrivateApi(
    '/api/shared-private',
    {
      method: 'POST',
      headers: buildViewerHeaders({
        sessionToken: params.sessionToken,
        folderToken: params.folderToken,
        json: true,
      }),
      body: JSON.stringify({ action: 'accessMedia', mediaId: params.mediaId }),
    },
    'Unable to obtain signed Shared Private access URL.'
  );
}

export async function batchAccessSharedPrivateMedia(params: {
  mediaIds: string[];
  sessionToken: string;
  folderToken?: string | null;
}): Promise<{
  items: Array<{
    mediaId: string;
    originalName: string;
    previewUrl: string;
    downloadUrl: string;
    expiresAt: number;
  }>;
}> {
  return callSharedPrivateApi(
    '/api/shared-private',
    {
      method: 'POST',
      headers: buildViewerHeaders({
        sessionToken: params.sessionToken,
        folderToken: params.folderToken,
        json: true,
      }),
      body: JSON.stringify({ action: 'accessMedia', mediaIds: params.mediaIds }),
    },
    'Unable to prepare Shared Private batch download.'
  );
}

export async function deleteSharedPrivateMedia(params: {
  mediaId: string;
  sessionToken: string;
  folderToken?: string | null;
}): Promise<void> {
  await callSharedPrivateApi(
    '/api/shared-private',
    {
      method: 'POST',
      headers: buildViewerHeaders({
        sessionToken: params.sessionToken,
        folderToken: params.folderToken,
        json: true,
      }),
      body: JSON.stringify({ action: 'deleteMedia', mediaId: params.mediaId }),
    },
    'Failed to delete Shared Private media.'
  );
}

interface SignedUploadPayload {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  type: 'authenticated';
  resourceType: 'image' | 'video';
  accountKey: 'shared_private_photos' | 'shared_private_videos';
  validatedFormat: string;
}

function postMultipartWithProgress(
  uploadUrl: string,
  formData: FormData,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal
): Promise<{ public_id: string; bytes: number; format: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', uploadUrl, true);
    xhr.timeout = 120_000;

    const onAbort = () => xhr.abort();
    if (signal) {
      if (signal.aborted) {
        reject(new Error('Upload cancelled.'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onProgress?.(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      signal?.removeEventListener('abort', onAbort);
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as {
          public_id?: string;
          bytes?: number;
          format?: string;
          error?: { message?: string };
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.public_id) {
          resolve({
            public_id: parsed.public_id,
            bytes: Number(parsed.bytes || 0),
            format: String(parsed.format || ''),
          });
        } else {
          reject(
            new Error(parsed.error?.message || `Cloudinary upload failed (${xhr.status}).`)
          );
        }
      } catch {
        reject(new Error(`Cloudinary returned invalid upload response (${xhr.status}).`));
      }
    };

    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('Network error while uploading to Shared Private storage.'));
    };

    xhr.onabort = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('Upload cancelled.'));
    };

    xhr.send(formData);
  });
}

export async function uploadSharedPrivateMedia(params: {
  file: File;
  folderId: string;
  sessionToken: string;
  folderToken?: string | null;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<SharedPrivateMediaItem> {
  const mediaType = detectMediaType(params.file);
  if (!mediaType) {
    throw new Error(`Unsupported file "${params.file.name}".`);
  }
  const validation = validateFileForUpload(params.file);
  if (!validation.valid) {
    throw new Error(validation.reason);
  }

  const accountKey = mediaType === 'video' ? 'shared_private_videos' : 'shared_private_photos';
  const signed = await callSharedPrivateApi<SignedUploadPayload>(
    '/api/shared-private',
    {
      method: 'POST',
      headers: buildViewerHeaders({
        sessionToken: params.sessionToken,
        folderToken: params.folderToken,
        json: true,
      }),
      body: JSON.stringify({
        action: 'uploadSignature',
        folderId: params.folderId,
        mediaType,
        accountKey,
        fileName: params.file.name,
        fileSize: params.file.size,
        mimeType: params.file.type || '',
      }),
      signal: params.signal,
    },
    'Failed to authorize Shared Private upload.'
  );

  const formData = new FormData();
  formData.append('file', params.file);
  formData.append('api_key', signed.apiKey);
  formData.append('timestamp', String(signed.timestamp));
  formData.append('signature', signed.signature);
  formData.append('folder', signed.folder);
  formData.append('type', 'authenticated');

  const uploadUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(signed.cloudName)}/${signed.resourceType}/upload`;
  const uploaded = await postMultipartWithProgress(
    uploadUrl,
    formData,
    params.onProgress,
    params.signal
  );

  const registered = await callSharedPrivateApi<{ media: SharedPrivateMediaItem }>(
    '/api/shared-private',
    {
      method: 'POST',
      headers: buildViewerHeaders({
        sessionToken: params.sessionToken,
        folderToken: params.folderToken,
        json: true,
      }),
      body: JSON.stringify({
        action: 'registerMedia',
        folderId: params.folderId,
        mediaType,
        accountKey,
        originalName: params.file.name,
        cloudinaryPublicId: uploaded.public_id,
        fileSize: uploaded.bytes || params.file.size,
        format: uploaded.format || signed.validatedFormat,
      }),
    },
    'Failed to save Shared Private media metadata.'
  );

  return registered.media;
}

export async function downloadSharedPrivateZip(params: {
  items: SharedPrivateMediaItem[];
  zipFileName: string;
  sessionToken: string;
  folderToken?: string | null;
  onProgress?: (completed: number, total: number) => void;
}): Promise<void> {
  if (params.items.length === 0) {
    throw new Error('No files selected for ZIP download.');
  }

  const access = await batchAccessSharedPrivateMedia({
    mediaIds: params.items.map((item) => item.id),
    sessionToken: params.sessionToken,
    folderToken: params.folderToken,
  });

  const zipEntries: Record<string, Uint8Array> = {};
  const usedNames = new Set<string>();

  for (let i = 0; i < access.items.length; i++) {
    const entry = access.items[i];
    const response = await fetch(entry.previewUrl);
    if (!response.ok) {
      throw new Error(`Unable to fetch "${entry.originalName}" (${response.status}).`);
    }
    const buffer = new Uint8Array(await response.arrayBuffer());

    let name = entry.originalName || `file_${i + 1}`;
    let counter = 1;
    while (usedNames.has(name)) {
      const dotIdx = entry.originalName.lastIndexOf('.');
      name =
        dotIdx > 0
          ? `${entry.originalName.slice(0, dotIdx)}_${counter}${entry.originalName.slice(dotIdx)}`
          : `${entry.originalName}_${counter}`;
      counter += 1;
    }
    usedNames.add(name);
    zipEntries[name] = buffer;
    params.onProgress?.(i + 1, access.items.length);
  }

  const zipped = zipSync(zipEntries, { level: 0 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  const blob = new Blob([copy], { type: 'application/zip' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = params.zipFileName.endsWith('.zip')
    ? params.zipFileName
    : `${params.zipFileName}.zip`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
}

// -----------------------------------------------------------------------------
// Director-Only Management Helpers
// -----------------------------------------------------------------------------

export async function directorSetupSharedPrivatePin(
  pin: string,
  confirmPin: string
): Promise<{ ok: boolean; message: string }> {
  if (!/^\d{4}$/.test(pin) || pin !== confirmPin) {
    return { ok: false, message: 'Enter matching 4-digit numeric PINs.' };
  }
  const idToken = await getDirectorIdToken();
  const data = await callSharedPrivateApi<{ ok: boolean; message: string }>(
    '/api/shared-private',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ action: 'directorSetupPin', pin }),
    },
    'Failed to set Shared Private master PIN.'
  );
  return { ok: true, message: data.message };
}

export async function directorChangeSharedPrivatePin(
  currentPin: string,
  newPin: string,
  confirmNewPin: string
): Promise<{ ok: boolean; message: string }> {
  if (!/^\d{4}$/.test(currentPin) || !/^\d{4}$/.test(newPin) || newPin !== confirmNewPin) {
    return { ok: false, message: 'Enter valid 4-digit current and matching new PINs.' };
  }
  const idToken = await getDirectorIdToken();
  const res = await fetch(getApiUrl('/api/shared-private'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ action: 'directorChangePin', currentPin, pin: newPin }),
  });
  const parsed = await parseApiResponse<{ ok?: boolean; message?: string }>(
    res,
    'Failed to change Shared Private master PIN.'
  );
  return {
    ok: Boolean(parsed.ok && parsed.data?.ok),
    message: parsed.data?.message || parsed.errorMessage || 'Unable to change PIN.',
  };
}

export async function directorRecoverSharedPrivatePin(
  newPin: string,
  confirmNewPin: string,
  password: string
): Promise<{ ok: boolean; message: string }> {
  if (!/^\d{4}$/.test(newPin) || newPin !== confirmNewPin) {
    return { ok: false, message: 'Enter matching 4-digit PINs.' };
  }
  await reauthenticateDirectorWithPassword(password);
  const idToken = await getDirectorIdToken();
  const data = await callSharedPrivateApi<{ ok: boolean; message: string }>(
    '/api/shared-private',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ action: 'directorRecoverPin', pin: newPin }),
    },
    'Failed to recover Shared Private master PIN.'
  );
  return { ok: true, message: data.message };
}

export async function directorRevokeSharedPrivateSessions(): Promise<{
  ok: boolean;
  message: string;
}> {
  const idToken = await getDirectorIdToken();
  const data = await callSharedPrivateApi<{ ok: boolean; message: string }>(
    '/api/shared-private',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ action: 'directorRevokeSessions' }),
    },
    'Failed to revoke Shared Private sessions.'
  );
  return { ok: true, message: data.message };
}

export async function fetchSharedPrivateSecurityEvents(): Promise<
  SharedPrivateSecurityEvent[]
> {
  const idToken = await getDirectorIdToken();
  const data = await callSharedPrivateApi<{ events: SharedPrivateSecurityEvent[] }>(
    '/api/shared-private?action=securityEvents',
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    },
    'Unable to load Shared Private security events.'
  );
  return data.events || [];
}
