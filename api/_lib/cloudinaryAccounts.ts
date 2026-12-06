import { v2 as cloudinary } from 'cloudinary';
import { HttpError } from './firebaseAdmin.js';

export type CloudinaryAccountKey =
  | 'private_photos'
  | 'private_videos'
  | 'public_photos'
  | 'public_videos';

export type MediaVisibility = 'private' | 'public';
export type MediaType = 'image' | 'video';

export interface ServerCloudinaryAccount {
  key: CloudinaryAccountKey;
  label: string;
  accountEmail: string;
  visibility: MediaVisibility;
  mediaType: MediaType;
  deliveryType: 'authenticated' | 'upload';
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  uploadPreset: string;
}

export const ALLOWED_IMAGE_FORMATS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif']);
export const ALLOWED_VIDEO_FORMATS = new Set(['mp4', 'mov', 'webm', 'm4v']);
export const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);
export const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-m4v',
  'video/m4v',
]);
export const UNSUPPORTED_HEIC_FORMATS = new Set(['heic', 'heif']);

export const MAX_IMAGE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_VIDEO_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB

function envFirst(...names: string[]): string {
  for (const name of names) {
    const val = process.env[name]?.trim();
    if (val) return val;
  }
  return '';
}

export function getServerCloudinaryAccounts(): Record<
  CloudinaryAccountKey,
  ServerCloudinaryAccount
> {
  return {
    private_photos: {
      key: 'private_photos',
      label: 'Private Photos',
      accountEmail: 'vault1@devenjha.in',
      visibility: 'private',
      mediaType: 'image',
      deliveryType: 'authenticated',
      cloudName: envFirst('PRIVATE_PHOTOS_CLOUD_NAME', 'CLOUDINARY_PRIVATE_PHOTOS_CLOUD_NAME') || 'iku4wrcd',
      apiKey: envFirst('PRIVATE_PHOTOS_API_KEY', 'CLOUDINARY_PRIVATE_PHOTOS_API_KEY') || '422625384764562',
      apiSecret: envFirst('PRIVATE_PHOTOS_API_SECRET', 'CLOUDINARY_PRIVATE_PHOTOS_API_SECRET'),
      uploadPreset:
        envFirst('PRIVATE_PHOTOS_UPLOAD_PRESET', 'CLOUDINARY_PRIVATE_PHOTOS_UPLOAD_PRESET') ||
        'djg-private-photos',
    },
    private_videos: {
      key: 'private_videos',
      label: 'Private Videos',
      accountEmail: 'vault2@devenjha.in',
      visibility: 'private',
      mediaType: 'video',
      deliveryType: 'authenticated',
      cloudName: envFirst('PRIVATE_VIDEOS_CLOUD_NAME', 'CLOUDINARY_PRIVATE_VIDEOS_CLOUD_NAME') || 's6eifu4g',
      apiKey: envFirst('PRIVATE_VIDEOS_API_KEY', 'CLOUDINARY_PRIVATE_VIDEOS_API_KEY') || '931371153746479',
      apiSecret: envFirst('PRIVATE_VIDEOS_API_SECRET', 'CLOUDINARY_PRIVATE_VIDEOS_API_SECRET'),
      uploadPreset:
        envFirst('PRIVATE_VIDEOS_UPLOAD_PRESET', 'CLOUDINARY_PRIVATE_VIDEOS_UPLOAD_PRESET') ||
        'djg-private-video',
    },
    public_photos: {
      key: 'public_photos',
      label: 'Public Photos',
      accountEmail: 'vault3@devenjha.in',
      visibility: 'public',
      mediaType: 'image',
      deliveryType: 'upload',
      cloudName: envFirst('PUBLIC_PHOTOS_CLOUD_NAME', 'CLOUDINARY_PUBLIC_PHOTOS_CLOUD_NAME') || 'lcmaowyc',
      apiKey: envFirst('PUBLIC_PHOTOS_API_KEY', 'CLOUDINARY_PUBLIC_PHOTOS_API_KEY') || '543253218176517',
      apiSecret: envFirst('PUBLIC_PHOTOS_API_SECRET', 'CLOUDINARY_PUBLIC_PHOTOS_API_SECRET'),
      uploadPreset:
        envFirst('PUBLIC_PHOTOS_UPLOAD_PRESET', 'CLOUDINARY_PUBLIC_PHOTOS_UPLOAD_PRESET') ||
        'djp-public-photos',
    },
    public_videos: {
      key: 'public_videos',
      label: 'Public Videos',
      accountEmail: 'vault4@devenjha.in',
      visibility: 'public',
      mediaType: 'video',
      deliveryType: 'upload',
      cloudName: envFirst('PUBLIC_VIDEOS_CLOUD_NAME', 'CLOUDINARY_PUBLIC_VIDEOS_CLOUD_NAME') || 'b14r1eqj',
      apiKey: envFirst('PUBLIC_VIDEOS_API_KEY', 'CLOUDINARY_PUBLIC_VIDEOS_API_KEY') || '348455288913743',
      apiSecret: envFirst('PUBLIC_VIDEOS_API_SECRET', 'CLOUDINARY_PUBLIC_VIDEOS_API_SECRET'),
      uploadPreset:
        envFirst('PUBLIC_VIDEOS_UPLOAD_PRESET', 'CLOUDINARY_PUBLIC_VIDEOS_UPLOAD_PRESET') ||
        'djp-public-videos',
    },
  };
}

export function maskApiKey(apiKey: string): string {
  if (!apiKey) return 'Not configured';
  if (apiKey.length <= 6) return '••••••';
  return `${apiKey.slice(0, 4)}${'•'.repeat(Math.max(4, apiKey.length - 7))}${apiKey.slice(-3)}`;
}

/**
 * Enforces strict routing between section + mediaType and the 4 accounts.
 * Rejects any mismatched client-supplied accountKey.
 */
export function resolveAndValidateAccount(params: {
  visibility: unknown;
  mediaType: unknown;
  requestedAccountKey?: unknown;
}): ServerCloudinaryAccount {
  const { visibility, mediaType, requestedAccountKey } = params;

  if (visibility !== 'private' && visibility !== 'public') {
    throw new HttpError(400, 'Invalid visibility section. Expected "private" or "public".');
  }
  if (mediaType !== 'image' && mediaType !== 'video') {
    throw new HttpError(400, 'Invalid media type. Expected "image" or "video".');
  }

  const expectedKey: CloudinaryAccountKey =
    visibility === 'private'
      ? mediaType === 'video'
        ? 'private_videos'
        : 'private_photos'
      : mediaType === 'video'
        ? 'public_videos'
        : 'public_photos';

  if (requestedAccountKey !== undefined && requestedAccountKey !== expectedKey) {
    throw new HttpError(
      400,
      `Cross-account routing rejected: ${visibility} ${mediaType} must route strictly to ${expectedKey}.`,
      'ROUTING_VIOLATION'
    );
  }

  const accounts = getServerCloudinaryAccounts();
  return accounts[expectedKey];
}

export function assertAccountHasSecret(account: ServerCloudinaryAccount): void {
  if (!account.cloudName || !account.apiKey || !account.apiSecret) {
    throw new HttpError(
      503,
      `Cloudinary API Secret is missing on the server for ${account.label} (${account.cloudName}). Add ${account.key.toUpperCase()} credentials before performing this operation.`,
      'CLOUDINARY_SECRET_MISSING'
    );
  }
}

export function validateUploadFormatAndSize(params: {
  mediaType: MediaType;
  fileName: string;
  fileSize: number;
  mimeType?: string;
}): { format: string } {
  const { mediaType, fileName, fileSize, mimeType } = params;

  const ext = fileName.includes('.') ? fileName.split('.').pop()?.toLowerCase() || '' : '';
  const mimeLower = (mimeType || '').toLowerCase();

  if (
    UNSUPPORTED_HEIC_FORMATS.has(ext) ||
    mimeLower.includes('heic') ||
    mimeLower.includes('heif')
  ) {
    throw new HttpError(
      400,
      'HEIC/HEIF images are not supported directly in browser archive delivery. Convert to JPEG, PNG, or WebP before uploading.',
      'UNSUPPORTED_HEIC'
    );
  }

  if (mediaType === 'image') {
    const validByExt = ext ? ALLOWED_IMAGE_FORMATS.has(ext) : ALLOWED_IMAGE_MIMES.has(mimeLower);
    const validMimeIfPresent = !mimeLower || ALLOWED_IMAGE_MIMES.has(mimeLower);
    if (!validByExt || !validMimeIfPresent) {
      throw new HttpError(
        400,
        `Unsupported image format "${ext || mimeType || 'unknown'}". Allowed: JPG, PNG, WebP, GIF, AVIF.`,
        'UNSUPPORTED_FORMAT'
      );
    }
    if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_IMAGE_SIZE_BYTES) {
      throw new HttpError(
        400,
        `Image file size must be between 1 byte and ${Math.round(MAX_IMAGE_SIZE_BYTES / (1024 * 1024))} MB.`,
        'FILE_TOO_LARGE'
      );
    }
    return { format: ext || mimeLower.replace('image/', '') || 'jpg' };
  }

  const validVideoByExt = ext ? ALLOWED_VIDEO_FORMATS.has(ext) : ALLOWED_VIDEO_MIMES.has(mimeLower);
  const validVideoMimeIfPresent = !mimeLower || ALLOWED_VIDEO_MIMES.has(mimeLower);
  if (!validVideoByExt || !validVideoMimeIfPresent) {
    throw new HttpError(
      400,
      `Unsupported video format "${ext || mimeType || 'unknown'}". Allowed: MP4, MOV, WebM, M4V.`,
      'UNSUPPORTED_FORMAT'
    );
  }
  if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_VIDEO_SIZE_BYTES) {
    throw new HttpError(
      400,
      `Video file size must be between 1 byte and ${Math.round(MAX_VIDEO_SIZE_BYTES / (1024 * 1024))} MB.`,
      'FILE_TOO_LARGE'
    );
  }

  return { format: ext || mimeLower.replace('video/', '') || 'mp4' };
}

export function buildSignedUploadParams(
  account: ServerCloudinaryAccount,
  folderPath: string
): {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  type: 'authenticated' | 'upload';
  resourceType: MediaType;
  uploadPreset?: string;
  accountKey: CloudinaryAccountKey;
} {
  assertAccountHasSecret(account);

  const timestamp = Math.floor(Date.now() / 1000);
  const paramsToSign: Record<string, string | number> = {
    folder: folderPath,
    timestamp,
  };

  // Only include `type` in signature for non-default delivery ('authenticated');
  // Cloudinary omits default `type=upload` from its canonical string-to-sign.
  if (account.deliveryType === 'authenticated') {
    paramsToSign.type = 'authenticated';
  }

  // Never use unsigned upload presets for private media; sign authenticated delivery directly
  const effectivePreset =
    account.visibility === 'public' && account.uploadPreset ? account.uploadPreset : undefined;
  if (effectivePreset) {
    paramsToSign.upload_preset = effectivePreset;
  }

  const signature = cloudinary.utils.api_sign_request(paramsToSign, account.apiSecret);

  return {
    cloudName: account.cloudName,
    apiKey: account.apiKey,
    timestamp,
    signature,
    folder: folderPath,
    type: account.deliveryType,
    resourceType: account.mediaType,
    ...(effectivePreset ? { uploadPreset: effectivePreset } : {}),
    accountKey: account.key,
  };
}

export function generateShortLivedPrivateUrls(
  account: ServerCloudinaryAccount,
  publicId: string,
  format: string,
  ttlSeconds = 120
): { previewUrl: string; downloadUrl: string; expiresAt: number } {
  assertAccountHasSecret(account);
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  const resolvedFormat = format || (account.mediaType === 'video' ? 'mp4' : 'jpg');

  const commonOptions = {
    cloud_name: account.cloudName,
    api_key: account.apiKey,
    api_secret: account.apiSecret,
    resource_type: account.mediaType,
    type: 'authenticated' as const,
    expires_at: expiresAt,
  };

  const previewUrl = cloudinary.utils.private_download_url(publicId, resolvedFormat, {
    ...commonOptions,
    attachment: false,
  });

  const downloadUrl = cloudinary.utils.private_download_url(publicId, resolvedFormat, {
    ...commonOptions,
    attachment: true,
  });

  return { previewUrl, downloadUrl, expiresAt };
}

export async function verifyCloudinaryAssetExists(
  account: ServerCloudinaryAccount,
  publicId: string
): Promise<{
  public_id: string;
  format: string;
  bytes: number;
  width?: number;
  height?: number;
  duration?: number;
  secure_url?: string;
}> {
  assertAccountHasSecret(account);
  const resource = (await cloudinary.api.resource(publicId, {
    cloud_name: account.cloudName,
    api_key: account.apiKey,
    api_secret: account.apiSecret,
    resource_type: account.mediaType,
    type: account.deliveryType,
  })) as {
    public_id: string;
    format: string;
    bytes: number;
    width?: number;
    height?: number;
    duration?: number;
    secure_url?: string;
  };
  return resource;
}

export async function destroyCloudinaryAsset(
  account: ServerCloudinaryAccount,
  publicId: string
): Promise<{ result: string }> {
  assertAccountHasSecret(account);
  const destroyOptions = {
    cloud_name: account.cloudName,
    api_key: account.apiKey,
    api_secret: account.apiSecret,
    resource_type: account.mediaType,
    type: account.deliveryType,
    invalidate: true,
  };
  const response = (await cloudinary.uploader.destroy(
    publicId,
    destroyOptions as {
      resource_type: 'image' | 'video';
      type: 'authenticated' | 'upload';
      invalidate: boolean;
    }
  )) as {
    result: string;
  };
  return response;
}

export async function fetchCloudinaryAccountUsage(
  account: ServerCloudinaryAccount
): Promise<{
  plan: string | null;
  storageUsedBytes: number | null;
  storageLimitBytes: number | null;
  availableStorageBytes: number | null;
  bandwidthUsedBytes: number | null;
  monthlyCreditsUsed: number | null;
  monthlyCreditsLimit: number | null;
  objectsCount: number | null;
  lastUpdated: string;
}> {
  assertAccountHasSecret(account);

  const authHeader = `Basic ${Buffer.from(`${account.apiKey}:${account.apiSecret}`, 'utf8').toString('base64')}`;
  const usageUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(account.cloudName)}/usage`;

  const response = await fetch(usageUrl, {
    method: 'GET',
    headers: {
      Authorization: authHeader,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(5500),
  });

  const text = await response.text();
  let raw: {
    error?: { message?: string };
    plan?: string;
    last_updated?: string;
    storage?: { usage?: number; limit?: number };
    bandwidth?: { usage?: number };
    credits?: { usage?: number; limit?: number };
    objects?: { usage?: number };
  };
  try {
    raw = JSON.parse(text) as typeof raw;
  } catch {
    throw new Error(
      `Cloudinary Admin API returned non-JSON response (${response.status}).`
    );
  }

  if (!response.ok || raw.error) {
    throw new Error(
      raw.error?.message || `Cloudinary Admin API usage request failed (${response.status}).`
    );
  }

  const storageUsedBytes =
    typeof raw.storage?.usage === 'number' ? raw.storage.usage : null;
  const storageLimitBytes =
    typeof raw.storage?.limit === 'number' && raw.storage.limit > 0
      ? raw.storage.limit
      : null;

  const availableStorageBytes =
    storageUsedBytes !== null && storageLimitBytes !== null
      ? Math.max(0, storageLimitBytes - storageUsedBytes)
      : null;

  return {
    plan: typeof raw.plan === 'string' ? raw.plan : null,
    storageUsedBytes,
    storageLimitBytes,
    availableStorageBytes,
    bandwidthUsedBytes:
      typeof raw.bandwidth?.usage === 'number' ? raw.bandwidth.usage : null,
    monthlyCreditsUsed:
      typeof raw.credits?.usage === 'number' ? raw.credits.usage : null,
    monthlyCreditsLimit:
      typeof raw.credits?.limit === 'number' && raw.credits.limit > 0
        ? raw.credits.limit
        : null,
    objectsCount: typeof raw.objects?.usage === 'number' ? raw.objects.usage : null,
    lastUpdated: raw.last_updated || new Date().toISOString(),
  };
}
