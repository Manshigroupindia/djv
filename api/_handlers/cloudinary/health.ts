import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  getConfiguredDirectorUid,
  isFirebaseAdminConfigured,
} from '../../_lib/firebaseAdmin.js';
import {
  getServerCloudinaryAccounts,
  maskApiKey,
  type CloudinaryAccountKey,
} from '../../_lib/cloudinaryAccounts.js';
import { assertGetMethod, sendErrorResponse, sendJson } from '../../_lib/http.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    if (!assertGetMethod(req.method, res)) return;

  const accounts = getServerCloudinaryAccounts();
  const firebaseAdminConfigured = isFirebaseAdminConfigured();
  const directorUidConfigured = getConfiguredDirectorUid().length > 0;
  const vaultSessionSecretConfigured = (process.env.VAULT_SESSION_SECRET || '').trim().length >= 32;

  const summary = (Object.keys(accounts) as CloudinaryAccountKey[]).reduce(
    (acc, key) => {
      const account = accounts[key];
      const hasApiSecret = account.apiSecret.length > 0;
      const isPrivate = account.visibility === 'private';
      acc[key] = {
        key: account.key,
        label: account.label,
        cloudName: account.cloudName,
        apiKeyMasked: maskApiKey(account.apiKey),
        deliveryType: account.deliveryType,
        hasApiSecret,
        configured: Boolean(
          account.cloudName &&
            account.apiKey &&
            hasApiSecret &&
            firebaseAdminConfigured &&
            (!isPrivate || vaultSessionSecretConfigured)
        ),
      };
      return acc;
    },
    {} as Record<
      CloudinaryAccountKey,
      {
        key: CloudinaryAccountKey;
        label: string;
        cloudName: string;
        apiKeyMasked: string;
        deliveryType: 'authenticated' | 'upload';
        hasApiSecret: boolean;
        configured: boolean;
      }
    >
  );

  const allSecretsPresent = Object.values(summary).every((s) => s.hasApiSecret);
  const publicReady = Boolean(
    firebaseAdminConfigured &&
      directorUidConfigured &&
      summary.public_photos.hasApiSecret &&
      summary.public_videos.hasApiSecret
  );
  const privateReady = Boolean(
    firebaseAdminConfigured &&
      directorUidConfigured &&
      vaultSessionSecretConfigured &&
      summary.private_photos.hasApiSecret &&
      summary.private_videos.hasApiSecret
  );

  sendJson(res, 200, {
    ok: true,
    timestamp: new Date().toISOString(),
    firebaseAdminConfigured,
    directorUidConfigured,
    vaultSessionSecretConfigured,
    publicReady,
    privateReady,
    allAccountsConfigured: firebaseAdminConfigured && directorUidConfigured && allSecretsPresent,
    accounts: summary,
  });
  } catch (err) {
    sendErrorResponse(res, err);
  }
}
