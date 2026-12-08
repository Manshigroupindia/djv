import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  buildSignedUploadParams,
  generateShortLivedPrivateUrls,
  getServerCloudinaryAccounts,
  maskApiKey,
  resolveAndValidateAccount,
  validateUploadFormatAndSize,
} from '../api/_lib/cloudinaryAccounts.js';
import { HttpError } from '../api/_lib/firebaseAdmin.js';

function createMockRes() {
  const state: {
    statusCode: number;
    body: unknown;
    headers: Record<string, string>;
  } = {
    statusCode: 200,
    body: null,
    headers: {},
  };

  const res = {
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(data: unknown) {
      state.body = data;
      return this;
    },
    setHeader(key: string, val: string) {
      state.headers[key] = val;
      return this;
    },
  } as unknown as VercelResponse;

  return { res, state };
}

describe('Phase 2 Cloudinary 4-Account Routing & Validation', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  it('routes strictly to the 4 isolated Cloudinary accounts', () => {
    const privPhoto = resolveAndValidateAccount({
      visibility: 'private',
      mediaType: 'image',
      requestedAccountKey: 'private_photos',
    });
    expect(privPhoto.key).toBe('private_photos');
    expect(privPhoto.cloudName).toBe('iku4wrcd');
    expect(privPhoto.apiKey).toBe('422625384764562');
    expect(privPhoto.deliveryType).toBe('authenticated');

    const privVideo = resolveAndValidateAccount({
      visibility: 'private',
      mediaType: 'video',
      requestedAccountKey: 'private_videos',
    });
    expect(privVideo.key).toBe('private_videos');
    expect(privVideo.cloudName).toBe('s6eifu4g');
    expect(privVideo.apiKey).toBe('931371153746479');
    expect(privVideo.deliveryType).toBe('authenticated');

    const pubPhoto = resolveAndValidateAccount({
      visibility: 'public',
      mediaType: 'image',
      requestedAccountKey: 'public_photos',
    });
    expect(pubPhoto.key).toBe('public_photos');
    expect(pubPhoto.cloudName).toBe('lcmaowyc');
    expect(pubPhoto.apiKey).toBe('543253218176517');
    expect(pubPhoto.deliveryType).toBe('upload');

    const pubVideo = resolveAndValidateAccount({
      visibility: 'public',
      mediaType: 'video',
      requestedAccountKey: 'public_videos',
    });
    expect(pubVideo.key).toBe('public_videos');
    expect(pubVideo.cloudName).toBe('b14r1eqj');
    expect(pubVideo.apiKey).toBe('348455288913743');
    expect(pubVideo.deliveryType).toBe('upload');
  });

  it('rejects cross-account routing violations', () => {
    expect(() =>
      resolveAndValidateAccount({
        visibility: 'private',
        mediaType: 'image',
        requestedAccountKey: 'public_photos',
      })
    ).toThrow(HttpError);

    expect(() =>
      resolveAndValidateAccount({
        visibility: 'public',
        mediaType: 'video',
        requestedAccountKey: 'private_videos',
      })
    ).toThrow(HttpError);
  });

  it('rejects HEIC/HEIF and unsupported formats with clear errors', () => {
    expect(() =>
      validateUploadFormatAndSize({
        mediaType: 'image',
        fileName: 'IMG_001.heic',
        fileSize: 1024 * 500,
        mimeType: 'image/heic',
      })
    ).toThrow(/HEIC\/HEIF/);

    expect(() =>
      validateUploadFormatAndSize({
        mediaType: 'image',
        fileName: 'document.pdf',
        fileSize: 1024,
        mimeType: 'application/pdf',
      })
    ).toThrow(/Unsupported image format/);

    expect(() =>
      validateUploadFormatAndSize({
        mediaType: 'video',
        fileName: 'clip.avi',
        fileSize: 1024,
        mimeType: 'video/x-msvideo',
      })
    ).toThrow(/Unsupported video format/);

    expect(
      validateUploadFormatAndSize({
        mediaType: 'image',
        fileName: 'portrait.webp',
        fileSize: 1024 * 500,
        mimeType: 'image/webp',
      }).format
    ).toBe('webp');

    expect(
      validateUploadFormatAndSize({
        mediaType: 'video',
        fileName: 'reel.mp4',
        fileSize: 1024 * 1024 * 5,
        mimeType: 'video/mp4',
      }).format
    ).toBe('mp4');
  });

  it('requires server API Secret before signing uploads or private access URLs', () => {
    process.env.PRIVATE_PHOTOS_API_SECRET = '';
    process.env.CLOUDINARY_PRIVATE_PHOTOS_API_SECRET = '';
    const accounts = getServerCloudinaryAccounts();
    expect(() => buildSignedUploadParams(accounts.private_photos, 'djv/private/f1')).toThrow(
      /API Secret is missing/
    );

    process.env.PRIVATE_PHOTOS_API_SECRET = 'test_secret_value';
    const withSecret = getServerCloudinaryAccounts();
    const signed = buildSignedUploadParams(withSecret.private_photos, 'djv/private/f1');
    expect(signed.type).toBe('authenticated');
    expect(signed.uploadPreset).toBeUndefined();
    expect(signed.signature).toMatch(/^[a-f0-9]{40}$/);
    expect(JSON.stringify(signed)).not.toContain('test_secret_value');

    process.env.PUBLIC_PHOTOS_API_SECRET = 'public_test_secret';
    const pubSigned = buildSignedUploadParams(
      getServerCloudinaryAccounts().public_photos,
      'djv/public/root'
    );
    expect(pubSigned.type).toBe('upload');
    expect(pubSigned.uploadPreset).toBe('djp-public-photos');
    expect(pubSigned.signature).toMatch(/^[a-f0-9]{40}$/);

    const privateUrls = generateShortLivedPrivateUrls(
      withSecret.private_photos,
      'djv/private/f1/sample',
      'jpg',
      120
    );
    expect(privateUrls.previewUrl).toContain('https://api.cloudinary.com/v1_1/iku4wrcd/image/download');
    expect(privateUrls.previewUrl).toContain('attachment=false');
    expect(privateUrls.downloadUrl).toContain('attachment=true');
    expect(privateUrls.previewUrl).toContain(`expires_at=${privateUrls.expiresAt}`);
    expect(privateUrls.previewUrl).not.toContain('test_secret_value');
  });

  it('masks API keys safely', () => {
    expect(maskApiKey('422625384764562')).toBe('4226••••••••562');
  });
});

describe('Phase 2 Serverless Endpoints Security, Routing & Deletion', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    vi.resetModules();
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.doUnmock('cloudinary');
    vi.doUnmock('firebase-admin/app');
    vi.doUnmock('firebase-admin/auth');
    vi.doUnmock('firebase-admin/firestore');
    vi.doUnmock('../api/_lib/firebaseAdmin.js');
    vi.restoreAllMocks();
  });

  it('health endpoint reports missing secrets honestly and never leaks secrets', async () => {
    process.env.PRIVATE_PHOTOS_API_SECRET = '';
    process.env.CLOUDINARY_PRIVATE_PHOTOS_API_SECRET = '';
    process.env.PUBLIC_PHOTOS_API_SECRET = 'super_secret_do_not_leak';
    process.env.CLOUDINARY_PUBLIC_PHOTOS_API_SECRET = 'super_secret_do_not_leak';

    const { default: healthHandler } = await import('../api/_handlers/cloudinary/health.js');
    const { res, state } = createMockRes();
    await healthHandler({ method: 'GET' } as VercelRequest, res);

    expect(state.statusCode).toBe(200);
    const body = state.body as {
      allAccountsConfigured: boolean;
      accounts: Record<string, { hasApiSecret: boolean; cloudName: string }>;
    };
    expect(body.allAccountsConfigured).toBe(false);
    expect(body.accounts.private_photos.hasApiSecret).toBe(false);
    expect(body.accounts.public_photos.hasApiSecret).toBe(true);
    expect(JSON.stringify(body)).not.toContain('super_secret_do_not_leak');
  });

  it('rejects unauthenticated requests across all protected endpoints', async () => {
    const endpoints = [
      '../api/_handlers/cloudinary/upload-signature.js',
      '../api/_handlers/cloudinary/register.js',
      '../api/_handlers/cloudinary/private-access.js',
      '../api/_handlers/cloudinary/delete.js',
    ];

    for (const ep of endpoints) {
      const mod = (await import(ep)) as {
        default: (req: VercelRequest, res: VercelResponse) => Promise<void>;
      };
      const { res, state } = createMockRes();
      await mod.default({ method: 'POST', headers: {}, body: {} } as VercelRequest, res);
      expect(state.statusCode).toBe(401);
    }

    const { default: usageHandler } = await import('../api/_handlers/cloudinary/usage.js');
    const { res, state } = createMockRes();
    await usageHandler({ method: 'GET', headers: {} } as VercelRequest, res);
    expect(state.statusCode).toBe(401);
  });

  it('rejects non-Director authenticated users with 403', async () => {
    process.env.DIRECTOR_UID = 'director_uid_123';
    process.env.FIREBASE_PROJECT_ID = 'deven-jha-gallery';
    process.env.FIREBASE_CLIENT_EMAIL = 'test@example.com';
    process.env.FIREBASE_PRIVATE_KEY =
      '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\n-----END PRIVATE KEY-----';

    vi.doMock('firebase-admin/app', () => ({
      getApps: () => [{}],
      initializeApp: vi.fn(),
      cert: vi.fn(),
    }));
    vi.doMock('firebase-admin/auth', () => ({
      getAuth: () => ({
        verifyIdToken: vi.fn().mockResolvedValue({ uid: 'intruder_uid_999', email: 'x@y.com' }),
      }),
    }));
    vi.doMock('firebase-admin/firestore', () => ({
      getFirestore: () => ({}),
    }));

    const { default: privateAccessHandler } = await import('../api/_handlers/cloudinary/private-access.js');
    const { res, state } = createMockRes();
    await privateAccessHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer valid_token_other_user' },
        body: { mediaId: 'm1' },
      } as unknown as VercelRequest,
      res
    );

    expect(state.statusCode).toBe(403);
  });

  it('enforces vault session and mandatory folderId on private upload signatures', async () => {
    process.env.DIRECTOR_UID = 'director_uid_123';
    process.env.CLOUDINARY_PRIVATE_PHOTOS_API_SECRET = 'secret_1';
    process.env.VAULT_SESSION_SECRET = '0123456789abcdef0123456789abcdef_test_secret';

    const { issueVaultSessionToken } = await import('../api/_lib/vaultSession.js');
    const vaultToken = issueVaultSessionToken('director_uid_123');

    vi.doUnmock('cloudinary');
    vi.resetModules();
    vi.doMock('../api/_lib/firebaseAdmin.js', async () => {
      const actual = await vi.importActual<typeof import('../api/_lib/firebaseAdmin.js')>(
        '../api/_lib/firebaseAdmin.js'
      );
      return {
        ...actual,
        verifyDirectorRequest: vi.fn().mockResolvedValue({ uid: 'director_uid_123', email: 'd@j.in' }),
        getAdminDb: vi.fn().mockReturnValue({}),
      };
    });

    const { default: signHandler } = await import('../api/_handlers/cloudinary/upload-signature.js');

    // Without X-Vault-Session -> 403
    const unverifiedRes = createMockRes();
    await signHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer director_token' },
        body: {
          visibility: 'private',
          mediaType: 'image',
          accountKey: 'private_photos',
          folderId: 'f1',
          fileName: 'photo.jpg',
          fileSize: 5000,
          mimeType: 'image/jpeg',
        },
      } as unknown as VercelRequest,
      unverifiedRes.res
    );
    expect(unverifiedRes.state.statusCode).toBe(403);

    // With X-Vault-Session but missing folderId -> 400
    const { res, state } = createMockRes();
    await signHandler(
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer director_token',
          'x-vault-session': vaultToken,
        },
        body: {
          visibility: 'private',
          mediaType: 'image',
          accountKey: 'private_photos',
          folderId: null,
          fileName: 'photo.jpg',
          fileSize: 5000,
          mimeType: 'image/jpeg',
        },
      } as unknown as VercelRequest,
      res
    );

    expect(state.statusCode).toBe(400);
    expect((state.body as { code: string }).code).toBe('PRIVATE_FOLDER_REQUIRED');
  });

  it('aborts Firestore deletion if Cloudinary asset deletion fails', async () => {
    const deleteSpy = vi.fn();
    process.env.CLOUDINARY_PUBLIC_PHOTOS_API_SECRET = 'secret_3';

    vi.doUnmock('cloudinary');
    vi.resetModules();
    vi.doMock('../api/_lib/firebaseAdmin.js', async () => {
      const actual = await vi.importActual<typeof import('../api/_lib/firebaseAdmin.js')>(
        '../api/_lib/firebaseAdmin.js'
      );
      return {
        ...actual,
        verifyDirectorRequest: vi.fn().mockResolvedValue({ uid: 'director_uid_123', email: 'd@j.in' }),
        getAdminDb: vi.fn().mockReturnValue({
          collection: () => ({
            doc: () => ({
              get: vi.fn().mockResolvedValue({
                exists: true,
                id: 'pub_1',
                data: () => ({
                  type: 'image',
                  visibility: 'public',
                  cloudinaryPublicId: 'djv/public/root/img1',
                }),
              }),
              delete: deleteSpy,
            }),
          }),
        }),
      };
    });

    vi.doMock('cloudinary', () => ({
      v2: {
        utils: {},
        api: {},
        uploader: {
          destroy: vi.fn().mockResolvedValue({ result: 'error' }),
        },
      },
    }));

    const { default: deleteHandler } = await import('../api/_handlers/cloudinary/delete.js');
    const { res, state } = createMockRes();
    await deleteHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer director_token' },
        body: { mediaId: 'pub_1', visibility: 'public' },
      } as unknown as VercelRequest,
      res
    );

    expect(state.statusCode).toBe(502);
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it('generates valid public photo (lcmaowyc) and public video (b14r1eqj) signed upload params and registers publicMedia', async () => {
    process.env.DIRECTOR_UID = 'dFWeyJcbRVg2tEj5QrumZUBdgL82';
    process.env.PUBLIC_PHOTOS_API_SECRET = 'pub_photo_secret_test';
    process.env.PUBLIC_VIDEOS_API_SECRET = 'pub_video_secret_test';

    const setSpy = vi.fn().mockResolvedValue(undefined);
    vi.doUnmock('cloudinary');
    vi.resetModules();
    vi.doMock('../api/_lib/firebaseAdmin.js', async () => {
      const actual = await vi.importActual<typeof import('../api/_lib/firebaseAdmin.js')>(
        '../api/_lib/firebaseAdmin.js'
      );
      return {
        ...actual,
        verifyDirectorRequest: vi
          .fn()
          .mockResolvedValue({ uid: 'dFWeyJcbRVg2tEj5QrumZUBdgL82', email: 'd@j.in' }),
        getAdminDb: vi.fn().mockReturnValue({
          collection: () => ({
            doc: () => ({
              id: 'pub_doc_1',
              set: setSpy,
            }),
          }),
        }),
      };
    });

    const { default: signHandler } = await import('../api/_handlers/cloudinary/upload-signature.js');

    const photoRes = createMockRes();
    await signHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer director_token' },
        body: {
          visibility: 'public',
          mediaType: 'image',
          accountKey: 'public_photos',
          folderId: null,
          fileName: 'gallery.jpg',
          fileSize: 2048,
          mimeType: 'image/jpeg',
        },
      } as unknown as VercelRequest,
      photoRes.res
    );
    expect(photoRes.state.statusCode).toBe(200);
    const photoBody = photoRes.state.body as {
      cloudName: string;
      accountKey: string;
      type: string;
      signature: string;
    };
    expect(photoBody.cloudName).toBe('lcmaowyc');
    expect(photoBody.accountKey).toBe('public_photos');
    expect(photoBody.type).toBe('upload');
    expect(photoBody.signature).toMatch(/^[a-f0-9]{40}$/);

    const videoRes = createMockRes();
    await signHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer director_token' },
        body: {
          visibility: 'public',
          mediaType: 'video',
          accountKey: 'public_videos',
          folderId: null,
          fileName: 'trailer.mp4',
          fileSize: 8192,
          mimeType: 'video/mp4',
        },
      } as unknown as VercelRequest,
      videoRes.res
    );
    expect(videoRes.state.statusCode).toBe(200);
    const videoBody = videoRes.state.body as {
      cloudName: string;
      accountKey: string;
      type: string;
      signature: string;
    };
    expect(videoBody.cloudName).toBe('b14r1eqj');
    expect(videoBody.accountKey).toBe('public_videos');
    expect(videoBody.type).toBe('upload');
    expect(videoBody.signature).toMatch(/^[a-f0-9]{40}$/);

    vi.resetModules();
    vi.doMock('cloudinary', () => ({
      v2: {
        utils: {},
        api: {
          resource: vi.fn().mockResolvedValue({
            public_id: 'djv/public/root/gallery_1',
            format: 'jpg',
            bytes: 2048,
            secure_url: 'https://res.cloudinary.com/lcmaowyc/image/upload/djv/public/root/gallery_1.jpg',
          }),
        },
        uploader: {},
      },
    }));
    vi.doMock('../api/_lib/firebaseAdmin.js', async () => {
      const actual = await vi.importActual<typeof import('../api/_lib/firebaseAdmin.js')>(
        '../api/_lib/firebaseAdmin.js'
      );
      return {
        ...actual,
        verifyDirectorRequest: vi
          .fn()
          .mockResolvedValue({ uid: 'dFWeyJcbRVg2tEj5QrumZUBdgL82', email: 'd@j.in' }),
        getAdminDb: vi.fn().mockReturnValue({
          collection: () => ({
            doc: () => ({
              id: 'pub_doc_1',
              set: setSpy,
            }),
          }),
        }),
      };
    });

    const { default: registerHandler } = await import('../api/_handlers/cloudinary/register.js');
    const regRes = createMockRes();
    await registerHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer director_token' },
        body: {
          visibility: 'public',
          mediaType: 'image',
          accountKey: 'public_photos',
          folderId: null,
          originalName: 'gallery.jpg',
          cloudinaryPublicId: 'djv/public/root/gallery_1',
          fileSize: 2048,
          format: 'jpg',
        },
      } as unknown as VercelRequest,
      regRes.res
    );
    expect(regRes.state.statusCode).toBe(201);
    expect(setSpy).toHaveBeenCalledTimes(1);
  });

  it('parses single-quoted and standard FIREBASE_SERVICE_ACCOUNT_JSON cleanly', async () => {
    const sample = JSON.stringify({
      type: 'service_account',
      project_id: 'deven-jha-gallery',
      client_email: 'sa@deven-jha-gallery.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n',
    });

    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = `'${sample}'`;
    const { isFirebaseAdminConfigured } = await import('../api/_lib/firebaseAdmin.js');
    expect(isFirebaseAdminConfigured()).toBe(true);
  });

  it('keeps Public Gallery independent of VAULT_SESSION_SECRET and private vault checks', async () => {
    const sample = JSON.stringify({
      type: 'service_account',
      project_id: 'deven-jha-gallery',
      client_email: 'sa@deven-jha-gallery.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n',
    });

    process.env.DIRECTOR_UID = 'dFWeyJcbRVg2tEj5QrumZUBdgL82';
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = sample;
    process.env.VAULT_SESSION_SECRET = '';
    process.env.PUBLIC_PHOTOS_API_SECRET = 'pub_photo_secret_test';
    process.env.PUBLIC_VIDEOS_API_SECRET = 'pub_video_secret_test';
    process.env.PRIVATE_PHOTOS_API_SECRET = 'priv_photo_secret_test';
    process.env.PRIVATE_VIDEOS_API_SECRET = 'priv_video_secret_test';

    const { default: healthHandler } = await import('../api/_handlers/cloudinary/health.js');
    const healthRes = createMockRes();
    await healthHandler({ method: 'GET' } as VercelRequest, healthRes.res);
    const healthBody = healthRes.state.body as {
      publicReady: boolean;
      privateReady: boolean;
      vaultSessionSecretConfigured: boolean;
      accounts: Record<string, { configured: boolean }>;
    };
    expect(healthBody.vaultSessionSecretConfigured).toBe(false);
    expect(healthBody.publicReady).toBe(true);
    expect(healthBody.privateReady).toBe(false);
    expect(healthBody.accounts.public_photos.configured).toBe(true);
    expect(healthBody.accounts.public_videos.configured).toBe(true);
    expect(healthBody.accounts.private_photos.configured).toBe(false);

    vi.resetModules();
    vi.doMock('../api/_lib/firebaseAdmin.js', async () => {
      const actual = await vi.importActual<typeof import('../api/_lib/firebaseAdmin.js')>(
        '../api/_lib/firebaseAdmin.js'
      );
      return {
        ...actual,
        verifyDirectorRequest: vi
          .fn()
          .mockResolvedValue({ uid: 'dFWeyJcbRVg2tEj5QrumZUBdgL82', email: 'd@j.in' }),
        getAdminDb: vi.fn().mockReturnValue({}),
      };
    });

    const { default: signHandler } = await import('../api/_handlers/cloudinary/upload-signature.js');
    const badRoute = createMockRes();
    await signHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer director_token' },
        body: {
          visibility: 'public',
          mediaType: 'image',
          accountKey: 'private_photos',
          folderId: null,
          fileName: 'photo.jpg',
          fileSize: 1024,
          mimeType: 'image/jpeg',
        },
      } as unknown as VercelRequest,
      badRoute.res
    );
    expect(badRoute.state.statusCode).toBe(400);
    expect((badRoute.state.body as { code: string }).code).toBe('ROUTING_VIOLATION');
  });
});
