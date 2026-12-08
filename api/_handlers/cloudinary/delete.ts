import type { VercelRequest, VercelResponse } from '@vercel/node';
import { HttpError, verifyDirectorRequest } from '../../_lib/firebaseAdmin.js';
import { assertPostMethod, sendErrorResponse } from '../../_lib/http.js';
import { handlePrivateDeleteMedia } from '../../_lib/privateVault.js';
import { handlePublicDeleteMedia } from '../../_lib/publicGallery.js';

interface DeleteMediaBody {
  mediaId?: unknown;
  visibility?: unknown;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!assertPostMethod(req.method, res)) return;

  try {
    const session = await verifyDirectorRequest(req);

    const body = (req.body || {}) as DeleteMediaBody;
    if (typeof body.mediaId !== 'string' || !body.mediaId.trim()) {
      throw new HttpError(400, 'mediaId is required.');
    }

    if (body.visibility === 'public') {
      const result = await handlePublicDeleteMedia(body.mediaId.trim());
      res.status(200).json(result);
      return;
    }

    if (body.visibility === 'private') {
      const result = await handlePrivateDeleteMedia({
        req,
        uid: session.uid,
        mediaId: body.mediaId.trim(),
      });
      res.status(200).json(result);
      return;
    }

    throw new HttpError(400, 'visibility must be "private" or "public".');
  } catch (err) {
    sendErrorResponse(res, err);
  }
}
