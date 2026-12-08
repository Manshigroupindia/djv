import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  executeDirectorHandoverReset,
  HandoverResetError,
  parseCliArgs,
  RESET_CONFIRMATION_TOKEN,
  validateDirectorConfiguration,
} from '../scripts/directorHandoverReset.mjs';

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

function makeDescriptor(seed: number): number[] {
  return Array.from({ length: 128 }, (_, idx) => Number((seed + idx * 0.001).toFixed(4)));
}

function createInMemoryFirestore() {
  const store = new Map<string, Map<string, Record<string, unknown>>>();

  const ensureCollection = (name: string) => {
    let col = store.get(name);
    if (!col) {
      col = new Map();
      store.set(name, col);
    }
    return col;
  };

  const makeSnap = (id: string, data: Record<string, unknown> | undefined) => ({
    id,
    exists: Boolean(data),
    data: () => (data ? { ...data } : undefined),
  });

  const makeDocRef = (colName: string, id: string) => ({
    __colName: colName,
    __id: id,
    get: async () => makeSnap(id, ensureCollection(colName).get(id)),
    set: async (data: Record<string, unknown>, opts?: { merge?: boolean }) => {
      const col = ensureCollection(colName);
      if (opts?.merge && col.has(id)) {
        col.set(id, { ...col.get(id), ...data });
      } else {
        col.set(id, { ...data });
      }
    },
    update: async (data: Record<string, unknown>) => {
      const col = ensureCollection(colName);
      col.set(id, { ...(col.get(id) || {}), ...data });
    },
    delete: async () => {
      ensureCollection(colName).delete(id);
    },
  });

  const db = {
    collection: (colName: string) => ({
      doc: (id: string) => makeDocRef(colName, id),
      get: async () => {
        const docs = Array.from(ensureCollection(colName).entries()).map(([id, data]) =>
          makeSnap(id, data)
        );
        return { docs, size: docs.length };
      },
      add: async (data: Record<string, unknown>) => {
        const id = `auto_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
        ensureCollection(colName).set(id, { ...data });
        return { id };
      },
      where: (field: string, _op: string, value: unknown) => ({
        orderBy: () => ({
          get: async () => {
            const docs = Array.from(ensureCollection(colName).entries())
              .filter(([, data]) => data[field] === value)
              .map(([id, data]) => makeSnap(id, data));
            return { docs, size: docs.length };
          },
        }),
      }),
    }),
    batch: () => {
      const ops: Array<() => void> = [];
      return {
        delete: (ref: ReturnType<typeof makeDocRef>) => {
          ops.push(() => {
            ensureCollection(ref.__colName).delete(ref.__id);
          });
        },
        set: (
          ref: ReturnType<typeof makeDocRef>,
          data: Record<string, unknown>,
          opts?: { merge?: boolean }
        ) => {
          ops.push(() => {
            const col = ensureCollection(ref.__colName);
            if (opts?.merge && col.has(ref.__id)) {
              col.set(ref.__id, { ...col.get(ref.__id), ...data });
            } else {
              col.set(ref.__id, { ...data });
            }
          });
        },
        commit: async () => {
          for (const op of ops) op();
        },
      };
    },
  };

  return { db, store };
}

describe('First-Time Director Handover Reset Utility', () => {
  const originalEnv = { ...process.env };
  const directorUid = 'dFWeyJcbRVg2tEj5QrumZUBdgL82';

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      DIRECTOR_UID: directorUid,
      VITE_DIRECTOR_UID: directorUid,
      VAULT_SESSION_SECRET: '0123456789abcdef0123456789abcdef_handover_secret',
    };
    vi.resetModules();
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  it('parses CLI flags and enforces strict Director UID and rules consistency', () => {
    const parsed = parseCliArgs([
      `--director-uid=${directorUid}`,
      '--dry-run',
      `--confirm=${RESET_CONFIRMATION_TOKEN}`,
    ]);
    expect(parsed.directorUid).toBe(directorUid);
    expect(parsed.dryRun).toBe(true);
    expect(parsed.confirm).toBe(RESET_CONFIRMATION_TOKEN);

    expect(() =>
      validateDirectorConfiguration({
        envDirectorUid: directorUid,
        envViteDirectorUid: directorUid,
        rulesText: `function directorUid() { return '${directorUid}'; }`,
        requestedDirectorUid: 'wrong_uid',
      })
    ).toThrowError(HandoverResetError);

    expect(() =>
      validateDirectorConfiguration({
        envDirectorUid: directorUid,
        envViteDirectorUid: 'other_uid',
        rulesText: `function directorUid() { return '${directorUid}'; }`,
        requestedDirectorUid: directorUid,
      })
    ).toThrowError(HandoverResetError);

    expect(() =>
      validateDirectorConfiguration({
        envDirectorUid: directorUid,
        envViteDirectorUid: directorUid,
        rulesText: `function directorUid() { return 'wrong_rules_uid'; }`,
        requestedDirectorUid: directorUid,
      })
    ).toThrowError(HandoverResetError);
  });

  it('performs non-destructive dry-run without leaking secrets or modifying Firestore', async () => {
    const { db, store } = createInMemoryFirestore();
    store.set(
      'folderSecrets',
      new Map([
        [
          'vaultPin',
          {
            uid: directorUid,
            salt: 'SECRET_SALT_VALUE',
            hash: 'SECRET_HASH_VALUE',
            algorithm: 'scrypt-v1',
          },
        ],
        [
          'folder_pin_1',
          {
            folderId: 'folder_pin_1',
            uid: directorUid,
            salt: 'FOLDER_SALT',
            hash: 'FOLDER_HASH',
            algorithm: 'scrypt-v1',
          },
        ],
      ])
    );
    store.set(
      'securitySettings',
      new Map([
        [
          'vaultSecurity',
          {
            pinConfigured: true,
            pinHashAlgorithm: 'scrypt-v1',
            biometricEnrolled: true,
            biometricProvider: 'browser-face-api-mediapipe',
            biometricSecurityModel: 'client_side_convenience',
            vaultSessionEpoch: 3,
            requireCameraPermission: true,
            threatCaptureOnLockout: true,
          },
        ],
      ])
    );
    store.set(
      'biometricTemplates',
      new Map([
        [
          directorUid,
          {
            uid: directorUid,
            templateId: 'dev-template-1',
            templateVersion: 1,
            descriptorCount: 3,
            poses: ['center', 'left', 'right'],
            encryptedPayload: { ciphertext: 'SECRET_ENCRYPTED_DESCRIPTOR' },
            revokedTemplateIds: [],
            revokedAt: null,
          },
        ],
      ])
    );
    store.set('privateFolders', new Map([['folder_pin_1', { name: 'Personal', hasPin: true }]]));
    store.set('privateMedia', new Map([['pm_1', { folderId: 'folder_pin_1' }]]));
    store.set('publicMedia', new Map([['pub_1', { visibility: 'public' }]]));
    store.set('securityEvents', new Map([['ev_1', { type: 'incorrect_pin' }]]));

    const auth = {
      getUser: vi.fn().mockResolvedValue({
        uid: directorUid,
        email: 'devenjhaofficial@gmail.com',
        displayName: null,
        disabled: false,
        providerData: [{ providerId: 'password' }],
      }),
      verifyIdToken: vi.fn(),
    };

    const result = await executeDirectorHandoverReset({
      db,
      auth,
      directorUid,
      confirmToken: '',
      serverTimestampFn: () => new Date('2026-12-06T10:00:00Z'),
    });

    expect(result.mode).toBe('dry-run');
    expect(result.executed).toBe(false);
    expect(result.plannedChanges.deleteDocs).toEqual(['folderSecrets/vaultPin']);
    expect(result.plannedChanges.nextVaultSessionEpoch).toBe(4);
    expect(result.preservedData.folderPinSecretsCount).toBe(1);
    expect(result.preservedData.collectionCounts.privateMedia).toBe(1);
    expect(result.preservedData.collectionCounts.publicMedia).toBe(1);
    expect(result.preservedData.collectionCounts.securityEvents).toBe(1);

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('SECRET_SALT_VALUE');
    expect(serialized).not.toContain('SECRET_HASH_VALUE');
    expect(serialized).not.toContain('SECRET_ENCRYPTED_DESCRIPTOR');
    expect(store.get('folderSecrets')?.has('vaultPin')).toBe(true);
    expect(store.get('securitySettings')?.get('vaultSecurity')?.vaultSessionEpoch).toBe(3);
  });

  it('executes one-time handover reset, invalidates old credentials, preserves all media/folders, and enables clean Director re-onboarding', async () => {
    const { db, store } = createInMemoryFirestore();
    const { hashPinScrypt, issueVaultSessionToken } = await import('../api/_lib/vaultSession.js');
    const { encryptDescriptorPayload } = await import('../api/_lib/biometricCrypto.js');

    const devPin = hashPinScrypt('1234');
    const devDescriptors = [makeDescriptor(0.11), makeDescriptor(0.12), makeDescriptor(0.13)];
    const encryptedDevBio = encryptDescriptorPayload(
      devDescriptors,
      process.env.VAULT_SESSION_SECRET!
    );

    store.set(
      'folderSecrets',
      new Map([
        [
          'vaultPin',
          {
            uid: directorUid,
            salt: devPin.salt,
            hash: devPin.hash,
            algorithm: devPin.algorithm,
          },
        ],
        [
          'folder_1',
          {
            folderId: 'folder_1',
            uid: directorUid,
            salt: 'folder_salt',
            hash: 'folder_hash',
            algorithm: 'scrypt-v1',
          },
        ],
      ])
    );
    store.set(
      'securitySettings',
      new Map([
        [
          'vaultSecurity',
          {
            pinConfigured: true,
            pinHashAlgorithm: 'scrypt-v1',
            biometricEnrolled: true,
            biometricProvider: 'browser-face-api-mediapipe',
            biometricSecurityModel: 'client_side_convenience',
            templateVersion: 1,
            vaultSessionEpoch: 3,
            requireCameraPermission: true,
            threatCaptureOnLockout: false,
          },
        ],
      ])
    );
    store.set(
      'biometricTemplates',
      new Map([
        [
          directorUid,
          {
            uid: directorUid,
            templateId: 'dev-template-id',
            templateVersion: 1,
            providerName: 'browser-face-api-mediapipe',
            securityModel: 'client_side_convenience',
            algorithm: 'face-api.js-128d+mediapipe-challenges',
            descriptorCount: 3,
            poses: ['center', 'left', 'right'],
            encryptedPayload: encryptedDevBio,
            revokedTemplateIds: [],
            revokedAt: null,
            sessionEpoch: 2,
          },
        ],
      ])
    );
    store.set(
      'privateFolders',
      new Map([['folder_1', { name: 'Confidential', hasPin: false, lockUntil: null }]])
    );
    store.set(
      'privateMedia',
      new Map([
        [
          'pm_1',
          {
            folderId: 'folder_1',
            type: 'image',
            visibility: 'private',
            originalName: 'doc.jpg',
            resourceType: 'image',
            cloudinaryPublicId: 'djv/private/folder_1/doc',
            cloudinaryAccount: 'private_photos',
            fileSize: 4096,
            format: 'jpg',
          },
        ],
      ])
    );
    store.set('publicFolders', new Map([['pub_f1', { name: 'Press' }]]));
    store.set('publicMedia', new Map([['pub_m1', { visibility: 'public', originalName: 'p.jpg' }]]));
    store.set('securityEvents', new Map([['ev_1', { type: 'incorrect_pin' }]]));
    store.set('director', new Map([[directorUid, { uid: directorUid, role: 'director' }]]));

    const oldVaultSession = issueVaultSessionToken(directorUid, 1800, 3);

    const authMock = {
      getUser: vi.fn().mockResolvedValue({
        uid: directorUid,
        email: 'devenjhaofficial@gmail.com',
        displayName: null,
        disabled: false,
        providerData: [{ providerId: 'password' }],
      }),
      verifyIdToken: vi.fn().mockResolvedValue({ uid: directorUid }),
    };

    // 1. Execute one-time reset
    const resetRes = await executeDirectorHandoverReset({
      db,
      auth: authMock,
      directorUid,
      confirmToken: RESET_CONFIRMATION_TOKEN,
      idToken: 'valid_director_id_token',
      serverTimestampFn: () => new Date('2026-12-06T10:30:00Z'),
    });

    expect(resetRes.mode).toBe('executed');
    expect(resetRes.executed).toBe(true);
    expect(resetRes.previousEpoch).toBe(3);
    expect(resetRes.newVaultSessionEpoch).toBe(4);
    expect(store.get('folderSecrets')?.has('vaultPin')).toBe(false);
    expect(store.get('folderSecrets')?.has('folder_1')).toBe(true);

    const updatedSettings = store.get('securitySettings')?.get('vaultSecurity');
    expect(updatedSettings?.pinConfigured).toBe(false);
    expect(updatedSettings?.pinHashAlgorithm).toBeNull();
    expect(updatedSettings?.biometricEnrolled).toBe(false);
    expect(updatedSettings?.biometricProvider).toBeNull();
    expect(updatedSettings?.biometricSecurityModel).toBeNull();
    expect(updatedSettings?.vaultSessionEpoch).toBe(4);
    expect(updatedSettings?.requireCameraPermission).toBe(true);
    expect(updatedSettings?.threatCaptureOnLockout).toBe(false);

    const clearedBio = store.get('biometricTemplates')?.get(directorUid);
    expect(clearedBio?.encryptedPayload).toBeNull();
    expect(clearedBio?.templateId).toBeNull();
    expect(clearedBio?.descriptorCount).toBe(0);
    expect(clearedBio?.poses).toEqual([]);
    expect(clearedBio?.revokedTemplateIds).toEqual(['dev-template-id']);
    expect(clearedBio?.revokedAt).toBeInstanceOf(Date);

    // Preserved collections untouched
    expect(store.get('privateFolders')?.size).toBe(1);
    expect(store.get('privateMedia')?.size).toBe(1);
    expect(store.get('publicFolders')?.size).toBe(1);
    expect(store.get('publicMedia')?.size).toBe(1);
    expect(store.get('securityEvents')?.size).toBe(1);
    expect(store.get('director')?.size).toBe(1);

    // 2. One-time guard blocks repeat execution when already reset
    await expect(
      executeDirectorHandoverReset({
        db,
        auth: authMock,
        directorUid,
        confirmToken: RESET_CONFIRMATION_TOKEN,
      })
    ).rejects.toThrowError(/already cleared/i);

    // 3. Wire live backend handlers to the reset Firestore store
    vi.doMock('../api/_lib/firebaseAdmin.js', async () => {
      const actual = await vi.importActual<typeof import('../api/_lib/firebaseAdmin.js')>(
        '../api/_lib/firebaseAdmin.js'
      );
      return {
        ...actual,
        verifyDirectorRequest: vi.fn().mockResolvedValue({
          uid: directorUid,
          email: 'devenjhaofficial@gmail.com',
          token: { auth_time: Math.floor(Date.now() / 1000) },
        }),
        getAdminDb: vi.fn().mockReturnValue(db),
      };
    });

    const { default: pinHandler } = await import('../api/_handlers/security/pin.js');
    const { default: bioHandler } = await import('../api/_handlers/security/biometric.js');
    const { default: privateMediaHandler } = await import('../api/private/media.js');

    // Old vault session is rejected after epoch bump
    const oldSessionReq = createMockRes();
    await privateMediaHandler(
      {
        method: 'GET',
        headers: {
          authorization: 'Bearer token',
          'x-vault-session': oldVaultSession,
        },
        query: { folderId: 'folder_1' },
      } as unknown as VercelRequest,
      oldSessionReq.res
    );
    expect(oldSessionReq.state.statusCode).toBe(403);
    expect((oldSessionReq.state.body as { code: string }).code).toBe('VAULT_SESSION_REVOKED');

    // Developer old PIN '1234' is no longer accepted
    const oldPinRes = createMockRes();
    await pinHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token' },
        body: { action: 'verify', pin: '1234' },
      } as unknown as VercelRequest,
      oldPinRes.res
    );
    expect(oldPinRes.state.statusCode).toBe(400);
    expect((oldPinRes.state.body as { code: string }).code).toBe('PIN_NOT_CONFIGURED');

    // Director registers a brand new 4-digit PIN '5678'
    const newPinSetup = createMockRes();
    await pinHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token' },
        body: { action: 'setup', pin: '5678' },
      } as unknown as VercelRequest,
      newPinSetup.res
    );
    expect(newPinSetup.state.statusCode).toBe(200);
    const setupPinToken = (newPinSetup.state.body as { pinToken: string }).pinToken;

    // Old biometric template cannot be challenged prior to new enrollment
    const oldBioChallenge = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer token',
          'x-pin-token': setupPinToken,
        },
        body: { action: 'challenge' },
      } as unknown as VercelRequest,
      oldBioChallenge.res
    );
    expect(oldBioChallenge.state.statusCode).toBe(400);
    expect((oldBioChallenge.state.body as { code: string }).code).toBe('BIOMETRIC_NOT_ENROLLED');

    // Director enrolls his own face descriptors
    const directorDescriptors = [makeDescriptor(0.81), makeDescriptor(0.82), makeDescriptor(0.83)];
    const enrollRes = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token', 'x-pin-token': setupPinToken },
        body: {
          action: 'enroll',
          descriptors: directorDescriptors,
          poses: ['center', 'left', 'right'],
          avgQuality: 0.9,
        },
      } as unknown as VercelRequest,
      enrollRes.res
    );
    expect(enrollRes.state.statusCode).toBe(200);
    expect((enrollRes.state.body as { templateVersion: number }).templateVersion).toBe(2);

    // Re-verify new PIN after enrollment epoch bump, then complete face verification
    const pinVerifyRes = createMockRes();
    await pinHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token' },
        body: { action: 'verify', pin: '5678' },
      } as unknown as VercelRequest,
      pinVerifyRes.res
    );
    expect(pinVerifyRes.state.statusCode).toBe(200);
    const activePinToken = (pinVerifyRes.state.body as { pinToken: string }).pinToken;

    const challengeRes = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token', 'x-pin-token': activePinToken },
        body: { action: 'challenge' },
      } as unknown as VercelRequest,
      challengeRes.res
    );
    expect(challengeRes.state.statusCode).toBe(200);
    const { challengeToken, challenges } = challengeRes.state.body as {
      challengeToken: string;
      challenges: string[];
    };

    // Developer's face descriptors are rejected against Director's new enrollment
    const wrongFaceRes = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token', 'x-pin-token': activePinToken },
        body: {
          action: 'verify',
          challengeToken,
          descriptors: devDescriptors,
          telemetry: {
            completedChallenges: challenges,
            minQualityScore: 0.85,
            continuousStream: true,
            durationMs: 1400,
          },
        },
      } as unknown as VercelRequest,
      wrongFaceRes.res
    );
    expect(wrongFaceRes.state.statusCode).toBe(401);
    expect((wrongFaceRes.state.body as { status: string }).status).toBe('mismatch');

    // Director's face descriptors succeed and unlock preserved private folders & media
    const goodFaceRes = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer token', 'x-pin-token': activePinToken },
        body: {
          action: 'verify',
          challengeToken,
          descriptors: directorDescriptors,
          telemetry: {
            completedChallenges: challenges,
            minQualityScore: 0.9,
            continuousStream: true,
            durationMs: 1500,
          },
        },
      } as unknown as VercelRequest,
      goodFaceRes.res
    );
    expect(goodFaceRes.state.statusCode).toBe(200);
    const newVaultSession = (goodFaceRes.state.body as { vaultSessionToken: string }).vaultSessionToken;

    const mediaAccessRes = createMockRes();
    await privateMediaHandler(
      {
        method: 'GET',
        headers: {
          authorization: 'Bearer token',
          'x-vault-session': newVaultSession,
        },
        query: { folderId: 'folder_1' },
      } as unknown as VercelRequest,
      mediaAccessRes.res
    );
    expect(mediaAccessRes.state.statusCode).toBe(200);
    expect((mediaAccessRes.state.body as { items: Array<{ id: string }> }).items).toHaveLength(1);
  });
});
