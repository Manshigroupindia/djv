import { auth, SECURITY_API_BASE_URL } from '@/lib/firebase';
import type {
  CloudinaryAccountKey,
  CloudinaryAccountStatus,
  MediaItem,
  MediaType,
  MediaVisibility,
} from '@/types';

export interface CloudinaryAccountDefinition {
  key: CloudinaryAccountKey;
  label: string;
  accountEmail: string;
  visibility: MediaVisibility;
  mediaType: MediaType;
  deliveryType: 'authenticated' | 'upload';
  cloudName: string;
  apiKeyMasked: string;
  uploadPreset: string;
}

export const CLOUDINARY_ACCOUNTS: Record<CloudinaryAccountKey, CloudinaryAccountDefinition> = {
  private_photos: {
    key: 'private_photos',
    label: 'Private Photos',
    accountEmail: 'vault1@devenjha.in',
    visibility: 'private',
    mediaType: 'image',
    deliveryType: 'authenticated',
    cloudName: import.meta.env.VITE_CLOUDINARY_PRIVATE_PHOTOS_CLOUD_NAME?.trim() || 'iku4wrcd',
    apiKeyMasked: '4226••••••••562',
    uploadPreset: 'djg-private-photos',
  },
  private_videos: {
    key: 'private_videos',
    label: 'Private Videos',
    accountEmail: 'vault2@devenjha.in',
    visibility: 'private',
    mediaType: 'video',
    deliveryType: 'authenticated',
    cloudName: import.meta.env.VITE_CLOUDINARY_PRIVATE_VIDEOS_CLOUD_NAME?.trim() || 's6eifu4g',
    apiKeyMasked: '9313••••••••479',
    uploadPreset: 'djg-private-video',
  },
  public_photos: {
    key: 'public_photos',
    label: 'Public Photos',
    accountEmail: 'vault3@devenjha.in',
    visibility: 'public',
    mediaType: 'image',
    deliveryType: 'upload',
    cloudName: import.meta.env.VITE_CLOUDINARY_PUBLIC_PHOTOS_CLOUD_NAME?.trim() || 'lcmaowyc',
    apiKeyMasked: '5432••••••••517',
    uploadPreset: 'djp-public-photos',
  },
  public_videos: {
    key: 'public_videos',
    label: 'Public Videos',
    accountEmail: 'vault4@devenjha.in',
    visibility: 'public',
    mediaType: 'video',
    deliveryType: 'upload',
    cloudName: import.meta.env.VITE_CLOUDINARY_PUBLIC_VIDEOS_CLOUD_NAME?.trim() || 'b14r1eqj',
    apiKeyMasked: '3484••••••••743',
    uploadPreset: 'djp-public-videos',
  },
};

export const ALLOWED_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'] as const;
export const ALLOWED_VIDEO_EXTENSIONS = ['mp4', 'mov', 'webm', 'm4v'] as const;
export const ALLOWED_IMAGE_MIMES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
] as const;
export const ALLOWED_VIDEO_MIMES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-m4v',
  'video/m4v',
] as const;
export const UNSUPPORTED_HEIC_EXTENSIONS = ['heic', 'heif'] as const;

export const MAX_IMAGE_SIZE_BYTES = 25 * 1024 * 1024;
export const MAX_VIDEO_SIZE_BYTES = 100 * 1024 * 1024;

export interface UploadProgressInfo {
  fileName: string;
  fileSize: number;
  fileType: string;
  loadedBytes: number;
  totalBytes: number;
  percentage: number;
  status:
    | 'queued'
    | 'signing'
    | 'uploading'
    | 'saving'
    | 'completed'
    | 'cancelled'
    | 'pending_config'
    | 'error';
  message?: string;
}

export interface SignedUploadParams {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  type: 'authenticated' | 'upload';
  resourceType: 'image' | 'video';
  uploadPreset?: string;
  accountKey: CloudinaryAccountKey;
}

export interface UploadMediaOptions {
  file: File;
  folderId: string | null;
  visibility: MediaVisibility;
  vaultSessionToken?: string | null;
  folderToken?: string | null;
  signal?: AbortSignal;
  onProgress?: (progress: UploadProgressInfo) => void;
}

export interface CloudinaryHealthAccount {
  key: CloudinaryAccountKey;
  label: string;
  cloudName: string;
  apiKeyMasked: string;
  deliveryType: 'authenticated' | 'upload';
  hasApiSecret: boolean;
  configured: boolean;
}

export interface CloudinaryHealthResponse {
  ok: boolean;
  timestamp: string;
  firebaseAdminConfigured: boolean;
  directorUidConfigured: boolean;
  vaultSessionSecretConfigured?: boolean;
  publicReady?: boolean;
  privateReady?: boolean;
  allAccountsConfigured: boolean;
  accounts: Record<CloudinaryAccountKey, CloudinaryHealthAccount>;
}

export interface PrivateAccessUrls {
  mediaId: string;
  previewUrl: string;
  downloadUrl: string;
  expiresAt: number;
  ttlSeconds: number;
}

export class UploadCancelledError extends Error {
  constructor() {
    super('Upload cancelled by Director.');
    this.name = 'UploadCancelledError';
  }
}

export function getApiUrl(path: string): string {
  const base = SECURITY_API_BASE_URL.replace(/\/+$/, '');
  return `${base}${path}`;
}

export function resolveAccountKey(
  visibility: MediaVisibility,
  mediaType: MediaType
): CloudinaryAccountKey {
  if (visibility === 'private') {
    return mediaType === 'video' ? 'private_videos' : 'private_photos';
  }
  return mediaType === 'video' ? 'public_videos' : 'public_photos';
}

export function detectMediaType(file: File): MediaType {
  const ext = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() || '' : '';
  if (
    file.type.startsWith('video/') ||
    (ALLOWED_VIDEO_EXTENSIONS as readonly string[]).includes(ext)
  ) {
    return 'video';
  }
  return 'image';
}

export function validateFileForUpload(
  file: File
): { valid: true; mediaType: MediaType; format: string } | { valid: false; reason: string } {
  const ext = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() || '' : '';
  const mime = file.type.toLowerCase();

  if (
    (UNSUPPORTED_HEIC_EXTENSIONS as readonly string[]).includes(ext) ||
    mime.includes('heic') ||
    mime.includes('heif')
  ) {
    return {
      valid: false,
      reason:
        'HEIC/HEIF files are not supported natively across web browsers. Convert to JPEG, PNG, or WebP before uploading.',
    };
  }

  const isVideo =
    (ALLOWED_VIDEO_MIMES as readonly string[]).includes(mime) ||
    (ALLOWED_VIDEO_EXTENSIONS as readonly string[]).includes(ext);
  const isImage =
    (ALLOWED_IMAGE_MIMES as readonly string[]).includes(mime) ||
    (ALLOWED_IMAGE_EXTENSIONS as readonly string[]).includes(ext);

  if (!isImage && !isVideo) {
    return {
      valid: false,
      reason: `Unsupported file format "${ext || file.type || 'unknown'}". Allowed images: JPG, PNG, WebP, GIF, AVIF. Allowed videos: MP4, MOV, WebM, M4V.`,
    };
  }

  if (file.size <= 0) {
    return { valid: false, reason: 'File is empty (0 bytes).' };
  }

  if (isImage) {
    if (ext && !(ALLOWED_IMAGE_EXTENSIONS as readonly string[]).includes(ext)) {
      return {
        valid: false,
        reason: `Image format ".${ext}" is not supported. Use JPG, PNG, WebP, GIF, or AVIF.`,
      };
    }
    if (mime && !(ALLOWED_IMAGE_MIMES as readonly string[]).includes(mime)) {
      return {
        valid: false,
        reason: `Image MIME type "${mime}" is not supported. Use JPG, PNG, WebP, GIF, or AVIF.`,
      };
    }
    if (file.size > MAX_IMAGE_SIZE_BYTES) {
      return { valid: false, reason: 'Photo exceeds maximum allowed size of 25 MB.' };
    }
    return { valid: true, mediaType: 'image', format: ext || mime.replace('image/', '') };
  }

  if (ext && !(ALLOWED_VIDEO_EXTENSIONS as readonly string[]).includes(ext)) {
    return {
      valid: false,
      reason: `Video format ".${ext}" is not supported. Use MP4, MOV, WebM, or M4V.`,
    };
  }
  if (mime && !(ALLOWED_VIDEO_MIMES as readonly string[]).includes(mime)) {
    return {
      valid: false,
      reason: `Video MIME type "${mime}" is not supported. Use MP4, MOV, WebM, or M4V.`,
    };
  }
  if (file.size > MAX_VIDEO_SIZE_BYTES) {
    return { valid: false, reason: 'Video exceeds maximum allowed size of 100 MB.' };
  }
  return { valid: true, mediaType: 'video', format: ext || mime.replace('video/', '') };
}

async function getDirectorIdToken(): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Firebase authentication is required.');
  }
  return currentUser.getIdToken();
}

async function parseErrorResponse(res: Response, fallback: string): Promise<string> {
  try {
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const json = (await res.json()) as { error?: string };
      if (json.error) return json.error;
    } else {
      const text = await res.text();
      if (text) return text;
    }
  } catch {
    // Ignore parse failure
  }
  return fallback;
}

export async function fetchCloudinaryHealth(): Promise<CloudinaryHealthResponse | null> {
  try {
    const res = await fetch(getApiUrl('/api/cloudinary/health'));
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return null;
    return (await res.json()) as CloudinaryHealthResponse;
  } catch {
    return null;
  }
}

async function requestServerUploadSignature(params: {
  accountKey: CloudinaryAccountKey;
  visibility: MediaVisibility;
  mediaType: MediaType;
  folderId: string | null;
  file: File;
  vaultSessionToken?: string | null;
  folderToken?: string | null;
  signal?: AbortSignal;
}): Promise<SignedUploadParams> {
  const token = await getDirectorIdToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
  if (params.vaultSessionToken) headers['X-Vault-Session'] = params.vaultSessionToken;
  if (params.folderToken) headers['X-Folder-Token'] = params.folderToken;

  const response = await fetch(getApiUrl('/api/cloudinary/upload-signature'), {
    method: 'POST',
    signal: params.signal,
    headers,
    body: JSON.stringify({
      accountKey: params.accountKey,
      visibility: params.visibility,
      mediaType: params.mediaType,
      folderId: params.folderId,
      fileName: params.file.name,
      fileSize: params.file.size,
      mimeType: params.file.type,
    }),
  });

  if (!response.ok) {
    const msg = await parseErrorResponse(
      response,
      'Failed to obtain server-side Cloudinary upload signature.'
    );
    throw new Error(msg);
  }

  return (await response.json()) as SignedUploadParams;
}

async function performCloudinarySignedUpload(params: {
  expectedAccountKey: CloudinaryAccountKey;
  visibility: MediaVisibility;
  file: File;
  folderId: string | null;
  vaultSessionToken?: string | null;
  folderToken?: string | null;
  signal?: AbortSignal;
  onProgress?: (progress: UploadProgressInfo) => void;
}): Promise<MediaItem> {
  const {
    expectedAccountKey,
    visibility,
    file,
    folderId,
    vaultSessionToken,
    folderToken,
    signal,
    onProgress,
  } = params;

  const isPrivate = visibility === 'private';

  if (isPrivate && !folderId) {
    throw new Error('Folder selection is mandatory before uploading private media.');
  }
  if (isPrivate && !vaultSessionToken) {
    throw new Error('Private Vault PIN and biometric session authorization is required.');
  }

  const validation = validateFileForUpload(file);
  if (!validation.valid) {
    throw new Error(validation.reason);
  }

  const derivedAccount = resolveAccountKey(visibility, validation.mediaType);
  if (derivedAccount !== expectedAccountKey) {
    throw new Error('Cross-account routing mismatch rejected.');
  }

  const emit = (patch: Partial<UploadProgressInfo>) => {
    onProgress?.({
      fileName: file.name,
      fileSize: file.size,
      fileType: file.type || validation.format,
      loadedBytes: 0,
      totalBytes: file.size,
      percentage: 0,
      status: 'signing',
      ...patch,
    });
  };

  emit({ status: 'signing', message: 'Requesting server-side upload signature...' });

  try {
    if (signal?.aborted) {
      throw new UploadCancelledError();
    }

    const signed = await requestServerUploadSignature({
      accountKey: expectedAccountKey,
      visibility,
      mediaType: validation.mediaType,
      folderId,
      file,
      // Strictly never send Private Vault headers for Public Gallery uploads
      vaultSessionToken: isPrivate ? vaultSessionToken : undefined,
      folderToken: isPrivate ? folderToken : undefined,
      signal,
    });

    const formData = new FormData();
    formData.append('file', file);
    formData.append('api_key', signed.apiKey);
    formData.append('timestamp', String(signed.timestamp));
    formData.append('signature', signed.signature);
    formData.append('folder', signed.folder);
    if (signed.type === 'authenticated') {
      formData.append('type', 'authenticated');
    }
    if (signed.uploadPreset) {
      formData.append('upload_preset', signed.uploadPreset);
    }

    const uploadUrl = `https://api.cloudinary.com/v1_1/${signed.cloudName}/${validation.mediaType}/upload`;

    const result = await new Promise<{
      public_id: string;
      format: string;
      bytes: number;
      width?: number;
      height?: number;
      duration?: number;
      secure_url?: string;
    }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', uploadUrl);

      const handleAbort = () => {
        xhr.abort();
        reject(new UploadCancelledError());
      };

      if (signal) {
        if (signal.aborted) {
          handleAbort();
          return;
        }
        signal.addEventListener('abort', handleAbort, { once: true });
      }

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          emit({
            loadedBytes: event.loaded,
            totalBytes: event.total,
            percentage: Math.round((event.loaded / event.total) * 100),
            status: 'uploading',
            message: 'Uploading directly to Cloudinary...',
          });
        }
      };

      xhr.onload = () => {
        signal?.removeEventListener('abort', handleAbort);
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(JSON.parse(xhr.responseText));
        } else {
          let errMsg = `Cloudinary upload failed (${xhr.status})`;
          try {
            const parsed = JSON.parse(xhr.responseText) as { error?: { message?: string } };
            if (parsed.error?.message) errMsg = parsed.error.message;
          } catch {
            // Keep generic status error
          }
          reject(new Error(errMsg));
        }
      };

      xhr.onerror = () => {
        signal?.removeEventListener('abort', handleAbort);
        reject(new Error('Network error during Cloudinary upload.'));
      };

      xhr.onabort = () => {
        signal?.removeEventListener('abort', handleAbort);
        reject(new UploadCancelledError());
      };

      xhr.send(formData);
    });

    emit({
      loadedBytes: file.size,
      totalBytes: file.size,
      percentage: 100,
      status: 'saving',
      message: isPrivate
        ? 'Verifying upload & saving encrypted vault metadata...'
        : 'Saving public gallery metadata...',
    });

    const token = await getDirectorIdToken();
    const registerHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
    if (isPrivate && vaultSessionToken) registerHeaders['X-Vault-Session'] = vaultSessionToken;
    if (isPrivate && folderToken) registerHeaders['X-Folder-Token'] = folderToken;

    const registerRes = await fetch(getApiUrl('/api/cloudinary/register'), {
      method: 'POST',
      headers: registerHeaders,
      body: JSON.stringify({
        folderId,
        mediaType: validation.mediaType,
        visibility,
        originalName: file.name,
        cloudinaryPublicId: result.public_id,
        accountKey: expectedAccountKey,
        fileSize: result.bytes ?? file.size,
        format: result.format ?? validation.format,
        width: result.width,
        height: result.height,
        duration: result.duration,
      }),
    });

    if (!registerRes.ok) {
      const msg = await parseErrorResponse(
        registerRes,
        'Failed to register uploaded asset in Firestore.'
      );
      throw new Error(msg);
    }

    const registered = (await registerRes.json()) as MediaItem;
    emit({
      loadedBytes: file.size,
      totalBytes: file.size,
      percentage: 100,
      status: 'completed',
      message: 'Upload complete',
    });

    return registered;
  } catch (err) {
    if (err instanceof UploadCancelledError || (err instanceof DOMException && err.name === 'AbortError')) {
      emit({
        status: 'cancelled',
        message: 'Upload cancelled.',
      });
      throw new UploadCancelledError();
    }

    const message =
      err instanceof Error ? err.message : 'Cloudinary integration pending – credentials required';
    const isMissingConfig =
      message.toLowerCase().includes('secret') ||
      message.toLowerCase().includes('not configured') ||
      message.toLowerCase().includes('pending');

    emit({
      status: isMissingConfig ? 'pending_config' : 'error',
      message,
    });
    throw err;
  }
}

export async function uploadPrivatePhoto(options: UploadMediaOptions): Promise<MediaItem> {
  return performCloudinarySignedUpload({
    expectedAccountKey: 'private_photos',
    visibility: 'private',
    file: options.file,
    folderId: options.folderId,
    vaultSessionToken: options.vaultSessionToken,
    folderToken: options.folderToken,
    signal: options.signal,
    onProgress: options.onProgress,
  });
}

export async function uploadPrivateVideo(options: UploadMediaOptions): Promise<MediaItem> {
  return performCloudinarySignedUpload({
    expectedAccountKey: 'private_videos',
    visibility: 'private',
    file: options.file,
    folderId: options.folderId,
    vaultSessionToken: options.vaultSessionToken,
    folderToken: options.folderToken,
    signal: options.signal,
    onProgress: options.onProgress,
  });
}

export async function uploadPublicPhoto(options: UploadMediaOptions): Promise<MediaItem> {
  return performCloudinarySignedUpload({
    expectedAccountKey: 'public_photos',
    visibility: 'public',
    file: options.file,
    folderId: options.folderId,
    signal: options.signal,
    onProgress: options.onProgress,
  });
}

export async function uploadPublicVideo(options: UploadMediaOptions): Promise<MediaItem> {
  return performCloudinarySignedUpload({
    expectedAccountKey: 'public_videos',
    visibility: 'public',
    file: options.file,
    folderId: options.folderId,
    signal: options.signal,
    onProgress: options.onProgress,
  });
}

/**
 * Fetches private media metadata exclusively through the authenticated backend
 * (never direct browser Firestore read).
 */
export async function fetchPrivateFolderMedia(
  folderId: string,
  vaultSessionToken: string | null,
  folderToken?: string | null
): Promise<MediaItem[]> {
  if (!vaultSessionToken) {
    throw new Error(
      'Private media metadata requires server-verified PIN and biometric session authorization.'
    );
  }
  const token = await getDirectorIdToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'X-Vault-Session': vaultSessionToken,
  };
  if (folderToken) headers['X-Folder-Token'] = folderToken;

  const res = await fetch(
    getApiUrl(`/api/private/media?folderId=${encodeURIComponent(folderId)}`),
    { headers }
  );
  if (!res.ok) {
    const msg = await parseErrorResponse(res, 'Unable to load private folder media.');
    throw new Error(msg);
  }
  const data = (await res.json()) as { items: MediaItem[] };
  return data.items;
}

export async function fetchPrivateMediaSummary(): Promise<{
  privatePhotosCount: number;
  privateVideosCount: number;
}> {
  try {
    const token = await getDirectorIdToken();
    const res = await fetch(getApiUrl('/api/private/media?summary=1'), {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) {
      return { privatePhotosCount: 0, privateVideosCount: 0 };
    }
    return (await res.json()) as {
      privatePhotosCount: number;
      privateVideosCount: number;
    };
  } catch {
    return { privatePhotosCount: 0, privateVideosCount: 0 };
  }
}

/**
 * Obtains short-lived authenticated preview & download URLs for Private Vault assets.
 * Never returns permanent public URLs.
 */
export async function requestPrivateAccessUrls(
  media: MediaItem,
  vaultSessionToken: string | null,
  folderToken?: string | null
): Promise<PrivateAccessUrls> {
  if (media.visibility !== 'private') {
    throw new Error('Authenticated private access is reserved for Private Vault assets.');
  }
  if (!vaultSessionToken) {
    throw new Error('Private Vault PIN and biometric session authorization is required.');
  }
  const token = await getDirectorIdToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    'X-Vault-Session': vaultSessionToken,
  };
  if (folderToken) headers['X-Folder-Token'] = folderToken;

  const res = await fetch(getApiUrl('/api/cloudinary/private-access'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      mediaId: media.id,
    }),
  });
  if (!res.ok) {
    const msg = await parseErrorResponse(res, 'Unable to authorize short-lived media URL.');
    throw new Error(msg);
  }
  return (await res.json()) as PrivateAccessUrls;
}

export async function deleteMediaAsset(
  mediaId: string,
  visibility: MediaVisibility,
  vaultSessionToken?: string | null,
  folderToken?: string | null
): Promise<void> {
  const token = await getDirectorIdToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
  if (visibility === 'private') {
    if (vaultSessionToken) headers['X-Vault-Session'] = vaultSessionToken;
    if (folderToken) headers['X-Folder-Token'] = folderToken;
  }

  const res = await fetch(getApiUrl('/api/cloudinary/delete'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      mediaId,
      visibility,
    }),
  });
  if (!res.ok) {
    const msg = await parseErrorResponse(res, 'Failed to delete media asset.');
    throw new Error(msg);
  }
}

export async function refreshCloudinaryUsageFromServer(): Promise<CloudinaryAccountStatus[]> {
  const token = await getDirectorIdToken();
  const res = await fetch(getApiUrl('/api/cloudinary/usage'), {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    const msg = await parseErrorResponse(res, 'Failed to retrieve Cloudinary Admin API usage.');
    throw new Error(msg);
  }
  const payload = (await res.json()) as { accounts: CloudinaryAccountStatus[] };
  return payload.accounts;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}
