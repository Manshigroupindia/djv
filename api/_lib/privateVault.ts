import type { VercelRequest } from '@vercel/node';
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
import {
  assertEpochCurrent,
  verifyFolderAccessIfProtected,
  verifyVaultSessionHeader,
} from './vaultSession.js';

export interface PrivateUploadSignatureBody {
  visibility?: unknown;
  mediaType?: unknown;
  accountKey?: unknown;
  folderId?: unknown;
  fileName?: unknown;
  fileSize?: unknown;
  mimeType?: unknown;
}

export interface PrivateRegisterMediaBody {
  visibility?: unknown;
  mediaType?: unknown;
  accountKey?: unknown;
  folderId?: unknown;
  originalName?: unknown;
  cloudinaryPublicId?: unknown;
  fileSize?: unknown;
  format?: unknown;
}

function resolvePrivateAccount(
  mediaType: unknown,
  requestedAccountKey: unknown
): ServerCloudinaryAccount {
  const account = resolveAndValidateAccount({
    visibility: 'private',
    mediaType,
    requestedAccountKey,
  });

  if (
    account.visibility !== 'private' ||
    (account.key !== 'private_photos' && account.key !== 'private_videos')
  ) {
    throw new HttpError(
      400,
      'Private Vault endpoints strictly accept private_photos and private_videos accounts.',
      'ROUTING_VIOLATION'
    );
  }

  return account;
}

/**
 * Generates Cloudinary signed upload parameters for Private Vault authenticated media.
 * Strictly requires PIN + biometric vault session and folder-level PIN unlock when configured.
 */
export async function handlePrivateUploadSignature(params: {
  req: VercelRequest;
  uid: string;
  body: PrivateUploadSignatureBody;
}): Promise<Record<string, unknown>> {
  const { req, uid, body } = params;
  const account = resolvePrivateAccount(body.mediaType, body.accountKey);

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
  const vaultPayload = verifyVaultSessionHeader(req, uid);
  await assertEpochCurrent(db, vaultPayload);

  if (typeof body.folderId !== 'string' || !body.folderId.trim()) {
    throw new HttpError(
      400,
      'Folder selection is mandatory before uploading to the Private Vault.',
      'PRIVATE_FOLDER_REQUIRED'
    );
  }

  const folderId = body.folderId.trim();
  await verifyFolderAccessIfProtected({
    req,
    db,
    uid,
    folderId,
  });

  const cloudinaryFolderPath = `djv/private/${folderId}`;
  const signed = buildSignedUploadParams(account, cloudinaryFolderPath);

  return {
    ...signed,
    validatedFormat: format,
    validatedFolderId: folderId,
  };
}

/**
 * Verifies a completed Private Vault Cloudinary upload and registers metadata in privateMedia.
 * Never stores a publicUrl.
 */
export async function handlePrivateRegisterMedia(params: {
  req: VercelRequest;
  uid: string;
  body: PrivateRegisterMediaBody;
}): Promise<Record<string, unknown>> {
  const { req, uid, body } = params;
  const account = resolvePrivateAccount(body.mediaType, body.accountKey);

  if (typeof body.cloudinaryPublicId !== 'string' || !body.cloudinaryPublicId.trim()) {
    throw new HttpError(400, 'cloudinaryPublicId is required.');
  }
  if (typeof body.originalName !== 'string' || !body.originalName.trim()) {
    throw new HttpError(400, 'originalName is required.');
  }

  const folderId = typeof body.folderId === 'string' ? body.folderId.trim() : '';
  const publicId = body.cloudinaryPublicId.trim();
  const expectedFolderPrefix = `djv/private/${folderId}/`;

  if (!publicId.startsWith(expectedFolderPrefix)) {
    throw new HttpError(
      400,
      'Uploaded public ID does not match the authorized folder namespace.',
      'INVALID_ASSET_NAMESPACE'
    );
  }

  const db = getAdminDb();
  const vaultPayload = verifyVaultSessionHeader(req, uid);
  await assertEpochCurrent(db, vaultPayload);

  if (!folderId) {
    throw new HttpError(400, 'Private media requires a valid folderId.');
  }

  await verifyFolderAccessIfProtected({
    req,
    db,
    uid,
    folderId,
  });

  const verifiedResource = await verifyCloudinaryAssetExists(account, publicId);
  const docRef = db.collection('privateMedia').doc();

  // Private media metadata MUST NEVER contain a public delivery URL
  const record: Record<string, unknown> = {
    id: docRef.id,
    folderId,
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
    visibility: 'private',
    resourceType: account.mediaType,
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
 * Deletes a Private Vault asset from Cloudinary and Firestore privateMedia.
 * Requires verified vault session and folder PIN access when enabled.
 */
export async function handlePrivateDeleteMedia(params: {
  req: VercelRequest;
  uid: string;
  mediaId: string;
}): Promise<{
  deleted: true;
  mediaId: string;
  visibility: 'private';
  accountKey: string;
}> {
  const { req, uid, mediaId } = params;
  const db = getAdminDb();
  const docRef = db.collection('privateMedia').doc(mediaId);
  const mediaSnap = await docRef.get();

  if (!mediaSnap.exists) {
    throw new HttpError(404, 'Media record not found in Firestore.', 'MEDIA_NOT_FOUND');
  }

  const data = mediaSnap.data()!;
  const mediaType = data.type === 'video' ? 'video' : 'image';

  const vaultPayload = verifyVaultSessionHeader(req, uid);
  await assertEpochCurrent(db, vaultPayload);
  if (typeof data.folderId === 'string' && data.folderId) {
    await verifyFolderAccessIfProtected({
      req,
      db,
      uid,
      folderId: data.folderId,
    });
  }

  const account = resolvePrivateAccount(mediaType, undefined);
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
    visibility: 'private',
    accountKey: account.key,
  };
}
