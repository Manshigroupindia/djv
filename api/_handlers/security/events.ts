import type { VercelRequest, VercelResponse } from '@vercel/node';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb, HttpError, verifyDirectorRequest } from '../../_lib/firebaseAdmin.js';
import { assertPostMethod, sendErrorResponse } from '../../_lib/http.js';

interface SecurityEventBody {
  type?: unknown;
  folderId?: unknown;
  folderName?: unknown;
  details?: unknown;
}

const ALLOWED_CLIENT_REPORTED_TYPES = new Set([
  'camera_permission_denied',
  'camera_unavailable',
]);

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!assertPostMethod(req.method, res)) return;

  try {
    await verifyDirectorRequest(req);
    const body = (req.body || {}) as SecurityEventBody;

    if (typeof body.type !== 'string' || !ALLOWED_CLIENT_REPORTED_TYPES.has(body.type)) {
      throw new HttpError(
        400,
        'Clients may only report browser camera permission or hardware availability events.',
        'INVALID_CLIENT_SECURITY_EVENT'
      );
    }

    const details =
      typeof body.details === 'string' && body.details.trim()
        ? body.details.trim().slice(0, 500)
        : 'Camera permission or availability event recorded.';

    const db = getAdminDb();
    const docRef = await db.collection('securityEvents').add({
      type: body.type,
      timestamp: FieldValue.serverTimestamp(),
      folderId: typeof body.folderId === 'string' ? body.folderId.trim() : null,
      folderName: typeof body.folderName === 'string' ? body.folderName.trim() : null,
      details,
      status: 'open',
      threatImageRef: null,
      cameraCaptured: false,
      userAgent: req.headers['user-agent'] || null,
    });

    res.status(201).json({ id: docRef.id });
  } catch (err) {
    sendErrorResponse(res, err);
  }
}
