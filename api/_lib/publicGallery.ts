import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb, HttpError } from './firebaseAdmin.js';
import {
  buildSignedUploadParams,
  destroyCloudinaryAsset,
  resolveAndValidateAccount,
  validateUploadFormatAndSize,
  verifyCloudinaryAssetExists,
  type ServerCloudinaryAccount,
} from './cloudinaryAccounts.js';

export interface PublicUploadSignatureBody {
  visibility?: unknown;
  mediaType?: unknown;
  accountKey?: unknown;
  folderId?: unknown;
  fileName?: unknown;
  fileSize?: unknown;
  mimeType?: unknown;
}

export interface PublicRegisterMediaBody {
  visibility?: unknown;
  mediaType?: unknown;
  accountKey?: unknown;
  folderId?: unknown;
  originalName?: unknown;
  cloudinaryPublicId?: unknown;
  fileSize?: unknown;
  format?: unknown;
}

function resolvePublicAccount(
  mediaType: unknown,
  requestedAccountKey: unknown
): ServerCloudinaryAccount {
  const account = resolveAndValidateAccount({
    visibility: 'public',
    mediaType,
    requestedAccountKey,
  });

  if (
    account.visibility !== 'public' ||
    (account.key !== 'public_photos' && account.key !== 'public_videos')
  ) {
    throw new HttpError(
      400,
      'Public Gallery endpoints strictly accept public_photos and public_videos accounts.',
      'ROUTING_VIOLATION'
    );
  }

  return account;
}

/**
 * Generates Cloudinary signed upload parameters for Public Gallery media.
 * Requires ONLY normal Director Firebase Authentication (no vault session, PIN, or biometrics).
 */
export async function handlePublicUploadSignature(
  body: PublicUploadSignatureBody
): Promise<Record<string, unknown>> {
  const account = resolvePublicAccount(body.mediaType, body.accountKey);

  if (typeof body.fileName !== 'string' || !body.fileName.trim()) {
    throw new HttpError(400, 'fileName is required.');
  }
  if (typeof body.fileSize !== 'number') {
    throw new HttpError(400, 'fileSize must be a valid number in bytes.');
  }

  const { format } = validateUploadFormatAndSize({
    mediaType: account.mediaType,
    fileName: body.fileName,
    fileSize: body.fileSize,
    mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
  });

  const db = getAdminDb();
  let folderId: string | null = null;

  if (typeof body.folderId === 'string' && body.folderId.trim()) {
    folderId = body.folderId.trim();
    const folderSnap = await db.collection('publicFolders').doc(folderId).get();
    if (!folderSnap.exists) {
      throw new HttpError(404, 'Target public folder does not exist.', 'FOLDER_NOT_FOUND');
    }
  }

  const cloudinaryFolderPath = folderId ? `djv/public/${folderId}` : 'djv/public/root';
  const signed = buildSignedUploadParams(account, cloudinaryFolderPath);

  return {
    ...signed,
    validatedFormat: format,
    validatedFolderId: folderId,
  };
}

/**
 * Verifies a completed Public Gallery Cloudinary upload and registers its metadata in publicMedia.
 * Requires ONLY normal Director Firebase Authentication.
 */
export async function handlePublicRegisterMedia(
  body: PublicRegisterMediaBody
): Promise<Record<string, unknown>> {
  const account = resolvePublicAccount(body.mediaType, body.accountKey);

  if (typeof body.cloudinaryPublicId !== 'string' || !body.cloudinaryPublicId.trim()) {
    throw new HttpError(400, 'cloudinaryPublicId is required.');
  }
  if (typeof body.originalName !== 'string' || !body.originalName.trim()) {
    throw new HttpError(400, 'originalName is required.');
  }

  const publicId = body.cloudinaryPublicId.trim();
  const requestedFolderId =
    typeof body.folderId === 'string' && body.folderId.trim() ? body.folderId.trim() : null;
  const expectedFolderPrefix = requestedFolderId
    ? `djv/public/${requestedFolderId}/`
    : 'djv/public/root/';

  if (!publicId.startsWith(expectedFolderPrefix)) {
    throw new HttpError(
      400,
      'Uploaded public ID does not match the authorized public folder namespace.',
      'INVALID_ASSET_NAMESPACE'
    );
  }

  const db = getAdminDb();
  if (requestedFolderId) {
    const folderSnap = await db.collection('publicFolders').doc(requestedFolderId).get();
    if (!folderSnap.exists) {
      throw new HttpError(404, 'Target public folder not found.', 'FOLDER_NOT_FOUND');
    }
  }

  const verifiedResource = await verifyCloudinaryAssetExists(account, publicId);
  const docRef = db.collection('publicMedia').doc();

  const record: Record<string, unknown> = {
    id: docRef.id,
    folderId: requestedFolderId,
    originalName: body.originalName.trim(),
    type: account.mediaType,
    fileSize:
      typeof verifiedResource.bytes === 'number'
        ? verifiedResource.bytes
        : typeof body.fileSize === 'number'
          ? body.fileSize
          : 0,
    format:
      verifiedResource.format ||
      (typeof body.format === 'string' ? body.format : ''),
    cloudinaryPublicId: verifiedResource.public_id,
    cloudinaryAccount: account.key,
    createdAt: FieldValue.serverTimestamp(),
    visibility: 'public',
    resourceType: account.mediaType,
    publicUrl: verifiedResource.secure_url || null,
    ...(typeof verifiedResource.width === 'number'
      ? { width: verifiedResource.width }
      : {}),
    ...(typeof verifiedResource.height === 'number'
      ? { height: verifiedResource.height }
      : {}),
    ...(typeof verifiedResource.duration === 'number'
      ? { duration: verifiedResource.duration }
      : {}),
  };

  try {
    await docRef.set(record);
  } catch (firestoreErr) {
    await destroyCloudinaryAsset(account, verifiedResource.public_id).catch(() => undefined);
    throw firestoreErr;
  }

  return {
    ...record,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Deletes a Public Gallery asset from Cloudinary and Firestore publicMedia.
 * Requires ONLY normal Director Firebase Authentication.
 */
export async function handlePublicDeleteMedia(mediaId: string): Promise<{
  deleted: true;
  mediaId: string;
  visibility: 'public';
  accountKey: string;
}> {
  const db = getAdminDb();
  const docRef = db.collection('publicMedia').doc(mediaId);
  const mediaSnap = await docRef.get();

  if (!mediaSnap.exists) {
    throw new HttpError(404, 'Media record not found in Firestore.', 'MEDIA_NOT_FOUND');
  }

  const data = mediaSnap.data()!;
  const mediaType = data.type === 'video' ? 'video' : 'image';
  const account = resolvePublicAccount(mediaType, undefined);

  const publicId =
    typeof data.cloudinaryPublicId === 'string' ? data.cloudinaryPublicId.trim() : '';

  if (publicId) {
    const destroyRes = await destroyCloudinaryAsset(account, publicId);
    if (destroyRes.result !== 'ok' && destroyRes.result !== 'not found') {
      throw new HttpError(
        502,
        `Cloudinary deletion returned unexpected status: ${destroyRes.result}`,
        'CLOUDINARY_DELETE_FAILED'
      );
    }
  }

  await docRef.delete();

  return {
    deleted: true,
    mediaId: mediaSnap.id,
    visibility: 'public',
    accountKey: account.key,
  };
}
