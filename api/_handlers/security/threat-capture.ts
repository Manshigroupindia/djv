import { v2 as cloudinary } from 'cloudinary';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb, HttpError, verifyDirectorRequest } from '../../_lib/firebaseAdmin.js';
import {
  assertAccountHasSecret,
  getServerCloudinaryAccounts,
} from '../../_lib/cloudinaryAccounts.js';
import { assertPostMethod, sendErrorResponse } from '../../_lib/http.js';

interface ThreatCaptureBody {
  frameBase64?: unknown;
  folderId?: unknown;
  folderName?: unknown;
  reason?: unknown;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!assertPostMethod(req.method, res)) return;

  try {
    await verifyDirectorRequest(req);

    const body = (req.body || {}) as ThreatCaptureBody;
    const frameBase64 = typeof body.frameBase64 === 'string' ? body.frameBase64 : '';
    const folderId = typeof body.folderId === 'string' ? body.folderId.trim() : null;
    const folderName = typeof body.folderName === 'string' ? body.folderName.trim() : null;
    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim()
        : 'Security camera threat capture on folder lockout';

    if (!frameBase64 || frameBase64.length < 32) {
      throw new HttpError(400, 'Captured camera frame payload is required.');
    }

    // Threat photos MUST ONLY go to Private Photos Account 1 with authenticated delivery, NEVER public accounts
    const accounts = getServerCloudinaryAccounts();
    const privatePhotoAccount = accounts.private_photos;
    assertAccountHasSecret(privatePhotoAccount);

    const dataUri = frameBase64.startsWith('data:image/')
      ? frameBase64
      : `data:image/jpeg;base64,${frameBase64}`;

    const uploadOptions = {
      cloud_name: privatePhotoAccount.cloudName,
      api_key: privatePhotoAccount.apiKey,
      api_secret: privatePhotoAccount.apiSecret,
      folder: 'djv/threats',
      type: 'authenticated' as const,
      resource_type: 'image' as const,
    };

    const uploaded = (await cloudinary.uploader.upload(
      dataUri,
      uploadOptions as { folder: string; type: 'authenticated'; resource_type: 'image' }
    )) as { public_id: string };

    const db = getAdminDb();
    await db.collection('securityEvents').add({
      type: 'folder_locked',
      timestamp: FieldValue.serverTimestamp(),
      folderId,
      folderName,
      details: reason,
      status: 'open',
      threatImageRef: uploaded.public_id,
      cameraCaptured: true,
      userAgent: req.headers['user-agent'] || null,
    });

    res.status(201).json({
      captured: true,
      threatImageRef: uploaded.public_id,
    });
  } catch (err) {
    sendErrorResponse(res, err);
  }
}
