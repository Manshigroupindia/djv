import type { VercelRequest, VercelResponse } from '@vercel/node';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb, verifyDirectorRequest } from '../_lib/firebaseAdmin.js';
import {
  fetchCloudinaryAccountUsage,
  getServerCloudinaryAccounts,
  maskApiKey,
  type CloudinaryAccountKey,
} from '../_lib/cloudinaryAccounts.js';
import { assertGetMethod, sendErrorResponse } from '../_lib/http.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!assertGetMethod(req.method, res)) return;

  try {
    await verifyDirectorRequest(req);

    const accounts = getServerCloudinaryAccounts();
    const db = getAdminDb();
    const keys: CloudinaryAccountKey[] = [
      'private_photos',
      'private_videos',
      'public_photos',
      'public_videos',
    ];

    const results = await Promise.all(
      keys.map(async (key) => {
        const account = accounts[key];
        const purpose =
          key === 'private_photos'
            ? 'Authenticated delivery for Director private photography'
            : key === 'private_videos'
              ? 'Authenticated delivery for Director private video archive'
              : key === 'public_photos'
                ? 'Public CDN delivery for shared photography links'
                : 'Public CDN delivery for shared video links';

        if (!account.apiSecret) {
          return {
            key: account.key,
            label: `Account ${keys.indexOf(key) + 1} — ${account.label}`,
            purpose,
            visibility: account.visibility,
            mediaType: account.mediaType,
            accountEmail: account.accountEmail,
            cloudName: account.cloudName,
            apiKeyMasked: maskApiKey(account.apiKey),
            uploadPreset: account.uploadPreset,
            configured: false,
            plan: null,
            storageUsedBytes: null,
            storageLimitBytes: null,
            availableStorageBytes: null,
            bandwidthUsedBytes: null,
            monthlyCreditsUsed: null,
            monthlyCreditsLimit: null,
            objectsCount: null,
            lastUpdated: null,
            error: 'API Secret not yet configured on server.',
          };
        }

        try {
          const usage = await fetchCloudinaryAccountUsage(account);
          const payload = {
            key: account.key,
            label: `Account ${keys.indexOf(key) + 1} — ${account.label}`,
            purpose,
            visibility: account.visibility,
            mediaType: account.mediaType,
            accountEmail: account.accountEmail,
            cloudName: account.cloudName,
            apiKeyMasked: maskApiKey(account.apiKey),
            uploadPreset: account.uploadPreset,
            configured: true,
            plan: usage.plan,
            storageUsedBytes: usage.storageUsedBytes,
            storageLimitBytes: usage.storageLimitBytes,
            availableStorageBytes: usage.availableStorageBytes,
            bandwidthUsedBytes: usage.bandwidthUsedBytes,
            monthlyCreditsUsed: usage.monthlyCreditsUsed,
            monthlyCreditsLimit: usage.monthlyCreditsLimit,
            objectsCount: usage.objectsCount,
            lastUpdated: usage.lastUpdated,
            error: null,
          };

          // Persist safe telemetry snapshot (never stores secrets)
          await db
            .collection('cloudinaryAccounts')
            .doc(account.key)
            .set(
              {
                ...payload,
                lastUpdated: FieldValue.serverTimestamp(),
              },
              { merge: true }
            )
            .catch(() => undefined);

          return payload;
        } catch (err) {
          return {
            key: account.key,
            label: `Account ${keys.indexOf(key) + 1} — ${account.label}`,
            purpose,
            visibility: account.visibility,
            mediaType: account.mediaType,
            accountEmail: account.accountEmail,
            cloudName: account.cloudName,
            apiKeyMasked: maskApiKey(account.apiKey),
            uploadPreset: account.uploadPreset,
            configured: false,
            plan: null,
            storageUsedBytes: null,
            storageLimitBytes: null,
            availableStorageBytes: null,
            bandwidthUsedBytes: null,
            monthlyCreditsUsed: null,
            monthlyCreditsLimit: null,
            objectsCount: null,
            lastUpdated: null,
            error:
              err instanceof Error
                ? err.message
                : 'Failed to retrieve Cloudinary Admin API usage.',
          };
        }
      })
    );

    res.status(200).json({ accounts: results });
  } catch (err) {
    sendErrorResponse(res, err);
  }
}
