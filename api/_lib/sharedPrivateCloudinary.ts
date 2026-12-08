import { HttpError } from './firebaseAdmin.js';
import {
  buildSignedUploadParams,
  destroyCloudinaryAsset,
  generateShortLivedPrivateUrls,
  validateUploadFormatAndSize,
  verifyCloudinaryAssetExists,
  type MediaType,
  type ServerCloudinaryAccount,
} from './cloudinaryAccounts.js';

export type SharedPrivateCloudinaryAccountKey =
  | 'shared_private_photos'
  | 'shared_private_videos';

export type SharedPrivateCloudinaryAccount = Omit<
  ServerCloudinaryAccount,
  'key' | 'visibility'
> & {
  key: SharedPrivateCloudinaryAccountKey;
  visibility: 'shared_private';
};

function envFirst(...names: string[]): string {
  for (const name of names) {
    const val = process.env[name]?.trim();
    if (val) return val;
  }
  return '';
}

/**
 * Resolves isolated authenticated Cloudinary accounts dedicated exclusively to Shared Private.
 * Supports either per-media-type env vars (SHARED_PRIVATE_PHOTOS_*, SHARED_PRIVATE_VIDEOS_*)
 * or a unified dedicated Shared Private account (SHARED_PRIVATE_*).
 * NEVER falls back to Public or Personal Private Vault Cloudinary accounts.
 */
export function getSharedPrivateCloudinaryAccounts(): Record<
  SharedPrivateCloudinaryAccountKey,
  SharedPrivateCloudinaryAccount
> {
  return {
    shared_private_photos: {
      key: 'shared_private_photos',
      label: 'Shared Private Photos',
      accountEmail: 'shared-private@devenjha.in',
      visibility: 'shared_private',
      mediaType: 'image',
      deliveryType: 'authenticated',
      cloudName: envFirst(
        'SHARED_PRIVATE_PHOTOS_CLOUD_NAME',
        'CLOUDINARY_SHARED_PRIVATE_PHOTOS_CLOUD_NAME',
        'SHARED_PRIVATE_CLOUD_NAME',
        'CLOUDINARY_SHARED_PRIVATE_CLOUD_NAME'
      ),
      apiKey: envFirst(
        'SHARED_PRIVATE_PHOTOS_API_KEY',
        'CLOUDINARY_SHARED_PRIVATE_PHOTOS_API_KEY',
        'SHARED_PRIVATE_API_KEY',
        'CLOUDINARY_SHARED_PRIVATE_API_KEY'
      ),
      apiSecret: envFirst(
        'SHARED_PRIVATE_PHOTOS_API_SECRET',
        'CLOUDINARY_SHARED_PRIVATE_PHOTOS_API_SECRET',
        'SHARED_PRIVATE_API_SECRET',
        'CLOUDINARY_SHARED_PRIVATE_API_SECRET'
      ),
      uploadPreset: '',
    },
    shared_private_videos: {
      key: 'shared_private_videos',
      label: 'Shared Private Videos',
      accountEmail: 'shared-private@devenjha.in',
      visibility: 'shared_private',
      mediaType: 'video',
      deliveryType: 'authenticated',
      cloudName: envFirst(
        'SHARED_PRIVATE_VIDEOS_CLOUD_NAME',
        'CLOUDINARY_SHARED_PRIVATE_VIDEOS_CLOUD_NAME',
        'SHARED_PRIVATE_CLOUD_NAME',
        'CLOUDINARY_SHARED_PRIVATE_CLOUD_NAME'
      ),
      apiKey: envFirst(
        'SHARED_PRIVATE_VIDEOS_API_KEY',
        'CLOUDINARY_SHARED_PRIVATE_VIDEOS_API_KEY',
        'SHARED_PRIVATE_API_KEY',
        'CLOUDINARY_SHARED_PRIVATE_API_KEY'
      ),
      apiSecret: envFirst(
        'SHARED_PRIVATE_VIDEOS_API_SECRET',
        'CLOUDINARY_SHARED_PRIVATE_VIDEOS_API_SECRET',
        'SHARED_PRIVATE_API_SECRET',
        'CLOUDINARY_SHARED_PRIVATE_API_SECRET'
      ),
      uploadPreset: '',
    },
  };
}

export function isSharedPrivateCloudinaryConfigured(): {
  photosConfigured: boolean;
  videosConfigured: boolean;
  allConfigured: boolean;
} {
  const accounts = getSharedPrivateCloudinaryAccounts();
  const photosConfigured = Boolean(
    accounts.shared_private_photos.cloudName &&
      accounts.shared_private_photos.apiKey &&
      accounts.shared_private_photos.apiSecret
  );
  const videosConfigured = Boolean(
    accounts.shared_private_videos.cloudName &&
      accounts.shared_private_videos.apiKey &&
      accounts.shared_private_videos.apiSecret
  );
  return {
    photosConfigured,
    videosConfigured,
    allConfigured: photosConfigured && videosConfigured,
  };
}

export function resolveSharedPrivateCloudinaryAccount(
  mediaType: unknown,
  requestedAccountKey?: unknown
): SharedPrivateCloudinaryAccount {
  if (mediaType !== 'image' && mediaType !== 'video') {
    throw new HttpError(400, 'Invalid mediaType. Expected "image" or "video".');
  }

  const expectedKey: SharedPrivateCloudinaryAccountKey =
    mediaType === 'video' ? 'shared_private_videos' : 'shared_private_photos';

  if (requestedAccountKey !== undefined && requestedAccountKey !== expectedKey) {
    throw new HttpError(
      400,
      `Cross-account routing rejected: Shared Private ${mediaType} must route strictly to ${expectedKey}.`,
      'ROUTING_VIOLATION'
    );
  }

  const account = getSharedPrivateCloudinaryAccounts()[expectedKey];
  if (!account.cloudName || !account.apiKey || !account.apiSecret) {
    throw new HttpError(
      503,
      'Shared Private Cloudinary credentials are not configured on the server. Configure SHARED_PRIVATE_CLOUD_NAME / SHARED_PRIVATE_API_KEY / SHARED_PRIVATE_API_SECRET (or SHARED_PRIVATE_PHOTOS_* & SHARED_PRIVATE_VIDEOS_*).',
      'SHARED_PRIVATE_CLOUDINARY_NOT_CONFIGURED'
    );
  }

  return account;
}

function asServerAccount(account: SharedPrivateCloudinaryAccount): ServerCloudinaryAccount {
  return {
    key: account.mediaType === 'video' ? 'private_videos' : 'private_photos',
    label: account.label,
    accountEmail: account.accountEmail,
    visibility: 'private',
    mediaType: account.mediaType,
    deliveryType: 'authenticated',
    cloudName: account.cloudName,
    apiKey: account.apiKey,
    apiSecret: account.apiSecret,
    uploadPreset: '',
  };
}

export function signSharedPrivateUpload(params: {
  mediaType: MediaType;
  folderId: string;
  fileName: string;
  fileSize: number;
  mimeType?: string;
  requestedAccountKey?: unknown;
}) {
  const account = resolveSharedPrivateCloudinaryAccount(
    params.mediaType,
    params.requestedAccountKey
  );
  const { format } = validateUploadFormatAndSize({
    mediaType: account.mediaType,
    fileName: params.fileName,
    fileSize: params.fileSize,
    mimeType: params.mimeType,
  });

  const signed = buildSignedUploadParams(
    asServerAccount(account),
    `djv/shared-private/${params.folderId}`
  );

  return {
    ...signed,
    accountKey: account.key,
    validatedFormat: format,
  };
}

export async function verifySharedPrivateUploadAsset(
  mediaType: MediaType,
  publicId: string,
  requestedAccountKey?: unknown
) {
  const account = resolveSharedPrivateCloudinaryAccount(mediaType, requestedAccountKey);
  const resource = await verifyCloudinaryAssetExists(asServerAccount(account), publicId);
  return { account, resource };
}

export function createSharedPrivateAccessUrls(
  mediaType: MediaType,
  publicId: string,
  format: string,
  ttlSeconds = 120
): { previewUrl: string; downloadUrl: string; expiresAt: number } {
  const account = resolveSharedPrivateCloudinaryAccount(mediaType);
  return generateShortLivedPrivateUrls(
    asServerAccount(account),
    publicId,
    format,
    ttlSeconds
  );
}

export async function destroySharedPrivateAsset(
  mediaType: MediaType,
  publicId: string
): Promise<{ result: string }> {
  const account = resolveSharedPrivateCloudinaryAccount(mediaType);
  return destroyCloudinaryAsset(asServerAccount(account), publicId);
}
