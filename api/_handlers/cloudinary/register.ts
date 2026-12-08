import type { VercelRequest, VercelResponse } from '@vercel/node';
import { HttpError, verifyDirectorRequest } from '../../_lib/firebaseAdmin.js';
import { assertPostMethod, sendErrorResponse } from '../../_lib/http.js';
import { handlePrivateRegisterMedia } from '../../_lib/privateVault.js';
import { handlePublicRegisterMedia } from '../../_lib/publicGallery.js';

interface RegisterMediaBody {
  visibility?: unknown;
  mediaType?: unknown;
  accountKey?: unknown;
  folderId?: unknown;
  originalName?: unknown;
  cloudinaryPublicId?: unknown;
  fileSize?: unknown;
  format?: unknown;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!assertPostMethod(req.method, res)) return;

  try {
    const session = await verifyDirectorRequest(req);
    const body = (req.body || {}) as RegisterMediaBody;

    if (body.visibility === 'public') {
      const result = await handlePublicRegisterMedia(body);
      res.status(201).json(result);
      return;
    }

    if (body.visibility === 'private') {
      const result = await handlePrivateRegisterMedia({
        req,
        uid: session.uid,
        body,
      });
      res.status(201).json(result);
      return;
    }

    throw new HttpError(400, 'Invalid visibility section. Expected "private" or "public".');
  } catch (err) {
    sendErrorResponse(res, err);
  }
}
