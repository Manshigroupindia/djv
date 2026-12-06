import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAdminDb, HttpError, verifyDirectorRequest } from '../_lib/firebaseAdmin.js';
import {
  assertEpochCurrent,
  verifyFolderAccessIfProtected,
  verifyVaultSessionHeader,
} from '../_lib/vaultSession.js';
import { assertGetMethod, sendErrorResponse } from '../_lib/http.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!assertGetMethod(req.method, res)) return;

  try {
    const session = await verifyDirectorRequest(req);
    const db = getAdminDb();

    // Summary mode for Overview dashboard returns aggregate counts only (no filenames or IDs)
    if (req.query.summary === '1') {
      const snap = await db.collection('privateMedia').get();
      let privatePhotosCount = 0;
      let privateVideosCount = 0;
      snap.docs.forEach((doc) => {
        if (doc.data().type === 'video') privateVideosCount += 1;
        else privatePhotosCount += 1;
      });
      res.status(200).json({
        privatePhotosCount,
        privateVideosCount,
      });
      return;
    }

    // Full privateMedia metadata reads require active server-verified PIN + face session
    const vaultPayload = verifyVaultSessionHeader(req, session.uid);
    await assertEpochCurrent(db, vaultPayload);

    const folderId =
      typeof req.query.folderId === 'string' && req.query.folderId.trim()
        ? req.query.folderId.trim()
        : null;

    if (!folderId) {
      throw new HttpError(400, 'folderId query parameter is required.');
    }

    await verifyFolderAccessIfProtected({
      req,
      db,
      uid: session.uid,
      folderId,
    });

    const snapshot = await db
      .collection('privateMedia')
      .where('folderId', '==', folderId)
      .orderBy('createdAt', 'desc')
      .get();

    const items = snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        folderId: data.folderId,
        type: data.type === 'video' ? 'video' : 'image',
        visibility: 'private',
        originalName: data.originalName,
        resourceType: data.resourceType === 'video' ? 'video' : 'image',
        cloudinaryPublicId: data.cloudinaryPublicId,
        cloudinaryAccount: data.cloudinaryAccount,
        publicUrl: null, // Private media never exposes a public delivery URL
        createdAt:
          data.createdAt && typeof data.createdAt.toDate === 'function'
            ? data.createdAt.toDate().toISOString()
            : null,
        fileSize: typeof data.fileSize === 'number' ? data.fileSize : 0,
        format: typeof data.format === 'string' ? data.format : '',
        width: typeof data.width === 'number' ? data.width : undefined,
        height: typeof data.height === 'number' ? data.height : undefined,
        duration: typeof data.duration === 'number' ? data.duration : undefined,
      };
    });

    res.status(200).json({ items });
  } catch (err) {
    sendErrorResponse(res, err);
  }
}
