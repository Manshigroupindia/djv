import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAdminDb, HttpError, verifyDirectorRequest } from '../../_lib/firebaseAdmin.js';
import {
  generateShortLivedPrivateUrls,
  getServerCloudinaryAccounts,
} from '../../_lib/cloudinaryAccounts.js';
import {
  assertEpochCurrent,
  verifyFolderAccessIfProtected,
  verifyVaultSessionHeader,
} from '../../_lib/vaultSession.js';
import { assertPostMethod, sendErrorResponse } from '../../_lib/http.js';

interface PrivateAccessBody {
  mediaId?: unknown;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!assertPostMethod(req.method, res)) return;

  try {
    const session = await verifyDirectorRequest(req);
    const vaultPayload = verifyVaultSessionHeader(req, session.uid);

    const body = (req.body || {}) as PrivateAccessBody;
    if (typeof body.mediaId !== 'string' || !body.mediaId.trim()) {
      throw new HttpError(400, 'mediaId is required.');
    }

    const db = getAdminDb();
    await assertEpochCurrent(db, vaultPayload);
    const mediaSnap = await db.collection('privateMedia').doc(body.mediaId.trim()).get();
    if (!mediaSnap.exists) {
      throw new HttpError(404, 'Private media item not found.', 'MEDIA_NOT_FOUND');
    }

    const data = mediaSnap.data()!;
    if (data.visibility !== 'private') {
      throw new HttpError(403, 'Invalid media visibility state.');
    }

    if (typeof data.folderId === 'string' && data.folderId) {
      await verifyFolderAccessIfProtected({
        req,
        db,
        uid: session.uid,
        folderId: data.folderId,
      });
    }

    const mediaType = data.type === 'video' ? 'video' : 'image';
    const accountKey = mediaType === 'video' ? 'private_videos' : 'private_photos';
    const accounts = getServerCloudinaryAccounts();
    const account = accounts[accountKey];

    const publicId = typeof data.cloudinaryPublicId === 'string' ? data.cloudinaryPublicId : '';
    if (!publicId) {
      throw new HttpError(422, 'Media asset is missing a Cloudinary reference.');
    }

    const format = typeof data.format === 'string' ? data.format : '';
    const urls = generateShortLivedPrivateUrls(account, publicId, format, 120);

    res.status(200).json({
      mediaId: mediaSnap.id,
      previewUrl: urls.previewUrl,
      downloadUrl: urls.downloadUrl,
      expiresAt: urls.expiresAt,
      ttlSeconds: 120,
    });
  } catch (err) {
    sendErrorResponse(res, err);
  }
}
