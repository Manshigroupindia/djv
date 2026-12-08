import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  issueFolderAccessToken,
  issueVaultSessionToken,
} from '../api/_lib/vaultSession.js';
import { resetSharedPrivateRateLimiterForTests } from '../api/_lib/sharedPrivateSession.js';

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

function createSharedPrivateMockDb() {
  const collections = new Map<string, Map<string, Record<string, unknown>>>();
  let autoId = 1;

  const getCol = (name: string) => {
    let map = collections.get(name);
    if (!map) {
      map = new Map();
      collections.set(name, map);
    }
    return map;
  };

  const makeSnap = (colName: string, id: string, data: Record<string, unknown> | undefined) => ({
    id,
    ref: { __col: colName, __id: id },
    exists: Boolean(data),
    data: () => (data ? { ...data } : undefined),
  });

  const makeDocRef = (colName: string, id: string) => ({
    __col: colName,
    __id: id,
    id,
    get: async () => makeSnap(colName, id, getCol(colName).get(id)),
    set: async (data: Record<string, unknown>, opts?: { merge?: boolean }) => {
      const col = getCol(colName);
      if (opts?.merge && col.has(id)) {
        col.set(id, { ...col.get(id), ...data });
      } else {
        col.set(id, { ...data });
      }
    },
    update: async (data: Record<string, unknown>) => {
      const col = getCol(colName);
      col.set(id, { ...(col.get(id) || {}), ...data });
    },
    delete: async () => {
      getCol(colName).delete(id);
    },
  });

  const filterDocs = (colName: string, whereField?: string, whereVal?: unknown) => {
    return Array.from(getCol(colName).entries())
      .filter(([, data]) => (whereField ? data[whereField] === whereVal : true))
      .map(([id, data]) => makeSnap(colName, id, data));
  };

  const db = {
    collection: (colName: string) => ({
      doc: (id?: string) => makeDocRef(colName, id || `sp_${autoId++}`),
      get: async () => {
        const docs = filterDocs(colName);
        return { docs, size: docs.length };
      },
      add: async (data: Record<string, unknown>) => {
        const id = `ev_${autoId++}`;
        getCol(colName).set(id, { ...data, createdAt: new Date() });
        return { id };
      },
      orderBy: () => ({
        limit: () => ({
          get: async () => {
            const docs = filterDocs(colName);
            return { docs, size: docs.length };
          },
        }),
        get: async () => {
          const docs = filterDocs(colName);
          return { docs, size: docs.length };
        },
      }),
      where: (field: string, _op: string, value: unknown) => ({
        orderBy: () => ({
          get: async () => {
            const docs = filterDocs(colName, field, value);
            return { docs, size: docs.length };
          },
        }),
        get: async () => {
          const docs = filterDocs(colName, field, value);
          return { docs, size: docs.length };
        },
      }),
    }),
    batch: () => {
      const ops: Array<() => void> = [];
      return {
        delete: (ref: { __col: string; __id: string }) => {
          ops.push(() => {
            getCol(ref.__col).delete(ref.__id);
          });
        },
        commit: async () => {
          for (const op of ops) op();
        },
      };
    },
    runTransaction: async <T>(
      fn: (tx: {
        get: (ref: ReturnType<typeof makeDocRef>) => Promise<ReturnType<typeof makeSnap>>;
        set: (
          ref: ReturnType<typeof makeDocRef>,
          data: Record<string, unknown>,
          opts?: { merge?: boolean }
        ) => void;
        update: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>) => void;
      }) => Promise<T>
    ) => {
      const tx = {
        get: async (ref: ReturnType<typeof makeDocRef>) => ref.get(),
        set: (
          ref: ReturnType<typeof makeDocRef>,
          data: Record<string, unknown>,
          opts?: { merge?: boolean }
        ) => {
          const col = getCol(ref.__col);
          if (opts?.merge && col.has(ref.__id)) {
            col.set(ref.__id, { ...col.get(ref.__id), ...data });
          } else {
            col.set(ref.__id, { ...data });
          }
        },
        update: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>) => {
          const col = getCol(ref.__col);
          col.set(ref.__id, { ...(col.get(ref.__id) || {}), ...data });
        },
      };
      return fn(tx);
    },
  };

  return { db, collections };
}

describe('Shared Private Firestore Security Rules Isolation', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

  it('denies all direct client reads and writes on all 5 Shared Private collections', () => {
    for (const col of [
      'sharedPrivateSecurity',
      'sharedPrivateFolderSecrets',
      'sharedPrivateFolders',
      'sharedPrivateMedia',
      'sharedPrivateSecurityEvents',
    ]) {
      const block = rulesText.match(new RegExp(`match \\/${col}\\/\\{[^}]+\\} \\{[\\s\\S]*?\\}`));
      expect(block).not.toBeNull();
      expect(block![0]).toContain('allow read, write: if false;');
    }

    // Public media & Private Vault rules remain intact
    expect(rulesText).toContain('match /privateMedia/{mediaId}');
    expect(rulesText).toContain('match /publicMedia/{mediaId}');
  });

  it('defines composite index for sharedPrivateMedia folderId + createdAt', () => {
    const indexes = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firestore.indexes.json'), 'utf8')
    ) as {
      indexes: Array<{
        collectionGroup: string;
        fields: Array<{ fieldPath: string; order: string }>;
      }>;
    };
    const sharedIdx = indexes.indexes.find((i) => i.collectionGroup === 'sharedPrivateMedia');
    expect(sharedIdx).toBeDefined();
    expect(sharedIdx?.fields).toEqual([
      { fieldPath: 'folderId', order: 'ASCENDING' },
      { fieldPath: 'createdAt', order: 'DESCENDING' },
    ]);
  });
});

describe('Shared Private PIN-Only Security, Folder Isolation & Cloudinary', () => {
  const originalEnv = { ...process.env };
  const directorUid = 'director_uid_123';

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      DIRECTOR_UID: directorUid,
      VAULT_SESSION_SECRET: '0123456789abcdef0123456789abcdef_primary_vault',
      SHARED_PRIVATE_CLOUD_NAME: 'sp_cloud_test',
      SHARED_PRIVATE_API_KEY: 'sp_key_12345',
      SHARED_PRIVATE_API_SECRET: 'sp_secret_abcdef',
      PUBLIC_PHOTOS_API_SECRET: 'pub_secret_test',
    };
    resetSharedPrivateRateLimiterForTests();
    vi.resetModules();
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.doUnmock('cloudinary');
    vi.doUnmock('../api/_lib/firebaseAdmin.js');
    vi.restoreAllMocks();
  });

  it('handles master PIN setup, wrong PIN lockout, folder PIN isolation, Cloudinary upload/download, and session revocation', async () => {
    const { db, collections } = createSharedPrivateMockDb();

    vi.doMock('../api/_lib/firebaseAdmin.js', async () => {
      const actual = await vi.importActual<typeof import('../api/_lib/firebaseAdmin.js')>(
        '../api/_lib/firebaseAdmin.js'
      );
      return {
        ...actual,
        verifyDirectorRequest: vi.fn().mockImplementation(async (req: VercelRequest) => {
          if (req.headers.authorization !== 'Bearer director_firebase_jwt') {
            throw new actual.HttpError(401, 'Authentication token required.', 'MISSING_AUTH_TOKEN');
          }
          return {
            uid: directorUid,
            email: 'director@devenjha.in',
            token: { auth_time: Math.floor(Date.now() / 1000) },
          };
        }),
        getAdminDb: vi.fn().mockReturnValue(db),
      };
    });

    vi.doMock('cloudinary', () => ({
      v2: {
        utils: {
          api_sign_request: vi.fn().mockReturnValue('mocked_hmac_sig_1234567890'),
          private_download_url: vi
            .fn()
            .mockImplementation((publicId: string, _fmt: string, opts: { attachment: boolean; expires_at: number }) =>
              `https://api.cloudinary.com/v1_1/sp_cloud_test/image/download?public_id=${encodeURIComponent(publicId)}&attachment=${opts.attachment}&expires_at=${opts.expires_at}`
            ),
        },
        api: {
          resource: vi.fn().mockImplementation(async (publicId: string) => ({
            public_id: publicId,
            format: 'jpg',
            bytes: 204800,
            width: 1920,
            height: 1080,
          })),
        },
        uploader: {
          destroy: vi.fn().mockResolvedValue({ result: 'ok' }),
        },
      },
    }));

    const { default: sharedPrivateHandler } = await import('../api/shared-private.js');

    // Non-director cannot configure Shared Private master PIN
    const unauthSetup = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: {},
        body: { action: 'directorSetupPin', pin: '2468' },
      } as unknown as VercelRequest,
      unauthSetup.res
    );
    expect(unauthSetup.state.statusCode).toBe(401);

    // Director configures Shared Private master PIN '2468'
    const dirSetup = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer director_firebase_jwt' },
        body: { action: 'directorSetupPin', pin: '2468' },
      } as unknown as VercelRequest,
      dirSetup.res
    );
    expect(dirSetup.state.statusCode).toBe(200);
    // Hash/salt stored in isolated collection, never equals plaintext PIN
    const storedMasterSecret = collections.get('sharedPrivateFolderSecrets')?.get('masterPin');
    expect(storedMasterSecret?.hash).toBeDefined();
    expect(storedMasterSecret?.hash).not.toBe('2468');

    // Invited viewer (NO Firebase login!) fails 3 times -> 5-minute lockout
    for (let attempt = 1; attempt <= 2; attempt++) {
      const wrongMaster = createMockRes();
      await sharedPrivateHandler(
        {
          method: 'POST',
          headers: { 'x-forwarded-for': '10.0.0.1' },
          body: { action: 'verifyMasterPin', pin: '0000' },
        } as unknown as VercelRequest,
        wrongMaster.res
      );
      expect(wrongMaster.state.statusCode).toBe(401);
      expect((wrongMaster.state.body as { remainingAttempts: number }).remainingAttempts).toBe(
        3 - attempt
      );
    }

    const lockMaster = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.0.0.1' },
        body: { action: 'verifyMasterPin', pin: '0000' },
      } as unknown as VercelRequest,
      lockMaster.res
    );
    expect(lockMaster.state.statusCode).toBe(423);
    expect((lockMaster.state.body as { status: string }).status).toBe('locked');

    // Clear lock for test progression and verify with correct master PIN '2468'
    const configDoc = collections.get('sharedPrivateSecurity')?.get('config');
    if (configDoc) configDoc.lockUntil = null;

    const validMaster = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '10.0.0.2' },
        body: { action: 'verifyMasterPin', pin: '2468' },
      } as unknown as VercelRequest,
      validMaster.res
    );
    expect(validMaster.state.statusCode).toBe(200);
    const sessionToken = (validMaster.state.body as { sessionToken: string }).sessionToken;
    expect(sessionToken).toBeTruthy();

    // Create Folder A WITHOUT PIN
    const createA = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: { 'x-shared-private-session': sessionToken },
        body: { action: 'createFolder', name: 'Open Shared Folder' },
      } as unknown as VercelRequest,
      createA.res
    );
    expect(createA.state.statusCode).toBe(200);
    const folderAId = (createA.state.body as { folder: { id: string } }).folder.id;

    // Create Folder B WITH individual PIN '7788'
    const createB = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: { 'x-shared-private-session': sessionToken },
        body: { action: 'createFolder', name: 'Locked Folder B', pin: '7788' },
      } as unknown as VercelRequest,
      createB.res
    );
    expect(createB.state.statusCode).toBe(200);
    const folderBId = (createB.state.body as { folder: { id: string } }).folder.id;

    // Create Folder C WITH different PIN '9900'
    const createC = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: { 'x-shared-private-session': sessionToken },
        body: { action: 'createFolder', name: 'Locked Folder C', pin: '9900' },
      } as unknown as VercelRequest,
      createC.res
    );
    expect(createC.state.statusCode).toBe(200);
    const folderCId = (createC.state.body as { folder: { id: string } }).folder.id;

    // Folder A opens with master session only (no folder token needed)
    const listA = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'GET',
        headers: { 'x-shared-private-session': sessionToken },
        query: { action: 'listMedia', folderId: folderAId },
      } as unknown as VercelRequest,
      listA.res
    );
    expect(listA.state.statusCode).toBe(200);

    // Folder B rejects access without folder B PIN token
    const deniedB = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'GET',
        headers: { 'x-shared-private-session': sessionToken },
        query: { action: 'listMedia', folderId: folderBId },
      } as unknown as VercelRequest,
      deniedB.res
    );
    expect(deniedB.state.statusCode).toBe(403);
    expect((deniedB.state.body as { code: string }).code).toBe('FOLDER_PIN_REQUIRED');

    // Wrong folder PIN for Folder B fails (401)
    const wrongFolderPin = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: {
          'x-shared-private-session': sessionToken,
          'x-forwarded-for': '10.0.0.3',
        },
        body: { action: 'verifyFolderPin', folderId: folderBId, pin: '1111' },
      } as unknown as VercelRequest,
      wrongFolderPin.res
    );
    expect(wrongFolderPin.state.statusCode).toBe(401);

    // Correct folder PIN '7788' unlocks Folder B
    const unlockB = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: {
          'x-shared-private-session': sessionToken,
          'x-forwarded-for': '10.0.0.4',
        },
        body: { action: 'verifyFolderPin', folderId: folderBId, pin: '7788' },
      } as unknown as VercelRequest,
      unlockB.res
    );
    expect(unlockB.state.statusCode).toBe(200);
    const folderBToken = (unlockB.state.body as { folderToken: string }).folderToken;

    // Folder B token CANNOT open Folder C!
    const crossFolderC = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'GET',
        headers: {
          'x-shared-private-session': sessionToken,
          'x-shared-private-folder': folderBToken,
        },
        query: { action: 'listMedia', folderId: folderCId },
      } as unknown as VercelRequest,
      crossFolderC.res
    );
    expect(crossFolderC.state.statusCode).toBe(403);
    expect((crossFolderC.state.body as { code: string }).code).toBe('FOLDER_TOKEN_MISMATCH');

    // Folder B token CANNOT grant master session access without X-Shared-Private-Session
    const folderTokenAsMaster = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'GET',
        headers: { 'x-shared-private-session': folderBToken },
        query: { action: 'folders' },
      } as unknown as VercelRequest,
      folderTokenAsMaster.res
    );
    expect(folderTokenAsMaster.state.statusCode).toBe(403);

    // Authenticated Cloudinary Upload + Register + Access URL (never exposes publicUrl)
    const uploadSig = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: {
          'x-shared-private-session': sessionToken,
          'x-shared-private-folder': folderBToken,
        },
        body: {
          action: 'uploadSignature',
          folderId: folderBId,
          mediaType: 'image',
          accountKey: 'shared_private_photos',
          fileName: 'family.jpg',
          fileSize: 102400,
          mimeType: 'image/jpeg',
        },
      } as unknown as VercelRequest,
      uploadSig.res
    );
    expect(uploadSig.state.statusCode).toBe(200);
    expect((uploadSig.state.body as { type: string }).type).toBe('authenticated');
    expect((uploadSig.state.body as { cloudName: string }).cloudName).toBe('sp_cloud_test');
    expect(JSON.stringify(uploadSig.state.body)).not.toContain('sp_secret_abcdef');

    const regRes = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: {
          'x-shared-private-session': sessionToken,
          'x-shared-private-folder': folderBToken,
        },
        body: {
          action: 'registerMedia',
          folderId: folderBId,
          mediaType: 'image',
          accountKey: 'shared_private_photos',
          originalName: 'family.jpg',
          cloudinaryPublicId: `djv/shared-private/${folderBId}/family`,
          fileSize: 204800,
          format: 'jpg',
        },
      } as unknown as VercelRequest,
      regRes.res
    );
    expect(regRes.state.statusCode).toBe(200);
    const mediaId = (regRes.state.body as { media: { id: string; publicUrl: null } }).media.id;
    expect((regRes.state.body as { media: { publicUrl: null } }).media.publicUrl).toBeNull();

    const accessRes = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: {
          'x-shared-private-session': sessionToken,
          'x-shared-private-folder': folderBToken,
        },
        body: { action: 'accessMedia', mediaId },
      } as unknown as VercelRequest,
      accessRes.res
    );
    expect(accessRes.state.statusCode).toBe(200);
    expect((accessRes.state.body as { downloadUrl: string }).downloadUrl).toContain(
      'https://api.cloudinary.com/v1_1/sp_cloud_test/image/download'
    );

    // Director revokes all Shared Private sessions -> old sessionToken immediately rejected (403)
    const revokeRes = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer director_firebase_jwt' },
        body: { action: 'directorRevokeSessions' },
      } as unknown as VercelRequest,
      revokeRes.res
    );
    expect(revokeRes.state.statusCode).toBe(200);

    const postRevokeFolders = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'GET',
        headers: { 'x-shared-private-session': sessionToken },
        query: { action: 'folders' },
      } as unknown as VercelRequest,
      postRevokeFolders.res
    );
    expect(postRevokeFolders.state.statusCode).toBe(403);
    expect((postRevokeFolders.state.body as { code: string }).code).toBe(
      'SHARED_PRIVATE_SESSION_REVOKED'
    );

    // Audit log recorded events without exposing any PINs or secrets
    const eventsText = JSON.stringify(Array.from(collections.get('sharedPrivateSecurityEvents')?.values() || []));
    expect(eventsText).not.toContain('2468');
    expect(eventsText).not.toContain('7788');
    expect(eventsText).not.toContain('sp_secret_abcdef');
  });

  it('rejects cross-section tokens between Private Vault and Shared Private and refuses missing Cloudinary secrets', async () => {
    const { db } = createSharedPrivateMockDb();

    vi.doMock('../api/_lib/firebaseAdmin.js', async () => {
      const actual = await vi.importActual<typeof import('../api/_lib/firebaseAdmin.js')>(
        '../api/_lib/firebaseAdmin.js'
      );
      return {
        ...actual,
        verifyDirectorRequest: vi.fn().mockResolvedValue({
          uid: directorUid,
          email: 'director@devenjha.in',
        }),
        getAdminDb: vi.fn().mockReturnValue(db),
      };
    });

    const { default: sharedPrivateHandler } = await import('../api/shared-private.js');
    const { default: privateMediaHandler } = await import('../api/private/media.js');
    const { default: privateAccessHandler } = await import('../api/_handlers/cloudinary/private-access.js');
    const { issueSharedPrivateMasterToken, issueSharedPrivateFolderToken } = await import(
      '../api/_lib/sharedPrivateSession.js'
    );

    // 1. Private Vault tokens are REJECTED by Shared Private
    const privateVaultToken = issueVaultSessionToken(directorUid, 1800, 1);
    const privateFolderToken = issueFolderAccessToken(directorUid, 'folder_1', 1800, 1);

    const privIntoShared = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'GET',
        headers: {
          'x-shared-private-session': privateVaultToken,
          'x-shared-private-folder': privateFolderToken,
        },
        query: { action: 'folders' },
      } as unknown as VercelRequest,
      privIntoShared.res
    );
    expect(privIntoShared.state.statusCode).toBe(403);

    // 2. Shared Private tokens are REJECTED by Private Vault endpoints
    const sharedMaster = issueSharedPrivateMasterToken(1);
    const sharedFolder = issueSharedPrivateFolderToken({
      folderId: 'folder_1',
      epoch: 1,
      folderEpoch: 1,
    });

    const sharedIntoPrivateMedia = createMockRes();
    await privateMediaHandler(
      {
        method: 'GET',
        headers: {
          authorization: 'Bearer director_firebase_jwt',
          'x-vault-session': sharedMaster.token,
          'x-folder-token': sharedFolder.token,
        },
        query: { folderId: 'folder_1' },
      } as unknown as VercelRequest,
      sharedIntoPrivateMedia.res
    );
    expect(sharedIntoPrivateMedia.state.statusCode).toBe(403);

    const sharedIntoPrivateAccess = createMockRes();
    await privateAccessHandler(
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer director_firebase_jwt',
          'x-vault-session': sharedMaster.token,
        },
        body: { mediaId: 'pm_1' },
      } as unknown as VercelRequest,
      sharedIntoPrivateAccess.res
    );
    expect(sharedIntoPrivateAccess.state.statusCode).toBe(403);

    // 3. Dedicated Shared Private Cloudinary required (never silently reuses Public accounts)
    delete process.env.SHARED_PRIVATE_CLOUD_NAME;
    delete process.env.SHARED_PRIVATE_API_KEY;
    delete process.env.SHARED_PRIVATE_API_SECRET;
    delete process.env.SHARED_PRIVATE_PHOTOS_CLOUD_NAME;
    delete process.env.SHARED_PRIVATE_PHOTOS_API_KEY;
    delete process.env.SHARED_PRIVATE_PHOTOS_API_SECRET;

    const createF = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: { 'x-shared-private-session': sharedMaster.token },
        body: { action: 'createFolder', name: 'Test Folder' },
      } as unknown as VercelRequest,
      createF.res
    );
    const fId = (createF.state.body as { folder: { id: string } }).folder.id;

    const missingCloudRes = createMockRes();
    await sharedPrivateHandler(
      {
        method: 'POST',
        headers: { 'x-shared-private-session': sharedMaster.token },
        body: {
          action: 'uploadSignature',
          folderId: fId,
          mediaType: 'image',
          fileName: 'photo.jpg',
          fileSize: 1024,
          mimeType: 'image/jpeg',
        },
      } as unknown as VercelRequest,
      missingCloudRes.res
    );
    expect(missingCloudRes.state.statusCode).toBe(503);
    expect((missingCloudRes.state.body as { code: string }).code).toBe(
      'SHARED_PRIVATE_CLOUDINARY_NOT_CONFIGURED'
    );
  });
});
