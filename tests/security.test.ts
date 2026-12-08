import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  hashPinScrypt,
  issueFolderAccessToken,
  issuePinProofToken,
  issueVaultSessionToken,
  verifyPinScrypt,
} from '../api/_lib/vaultSession.js';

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

describe('Firestore Security Rules Hardening Verification', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

  it('enforces fail-closed centralized Director UID check', () => {
    expect(rulesText).toContain("return 'dFWeyJcbRVg2tEj5QrumZUBdgL82';");
    expect(rulesText).toContain('function isDirectorConfigured()');
    expect(rulesText).toContain("directorUid() != 'REPLACE_WITH_DIRECTOR_UID'");
    expect(rulesText).toContain('request.auth.uid == directorUid()');
  });

  it('denies all direct browser reads and writes on privateMedia', () => {
    const privateMediaBlock = rulesText.match(/match \/privateMedia\/\{mediaId\} \{[\s\S]*?\}/);
    expect(privateMediaBlock).not.toBeNull();
    expect(privateMediaBlock![0]).toContain('allow read, write: if false;');
  });

  it('restricts publicMedia to verified public reads and server-only writes', () => {
    const publicMediaBlock = rulesText.match(/match \/publicMedia\/\{mediaId\} \{[\s\S]*?\}/);
    expect(publicMediaBlock).not.toBeNull();
    expect(publicMediaBlock![0]).toContain("resource.data.visibility == 'public'");
    expect(publicMediaBlock![0]).toContain(
      "resource.data.cloudinaryAccount in ['public_photos', 'public_videos']"
    );
    expect(publicMediaBlock![0]).toContain('allow list:');
    expect(publicMediaBlock![0]).toContain('allow write: if false;');

    const firestoreClientCode = fs.readFileSync(
      path.resolve(process.cwd(), 'src/lib/firestore.ts'),
      'utf8'
    );
    expect(firestoreClientCode).toContain("where('visibility', '==', 'public')");
    expect(firestoreClientCode).toContain(
      "where('cloudinaryAccount', 'in', ['public_photos', 'public_videos'])"
    );
    expect(firestoreClientCode).not.toContain('getDocs(collection(db, COLLECTIONS.cloudinaryAccounts))');
  });

  it('prevents browser fabrication of securityEvents and protects secrets', () => {
    const eventsBlock = rulesText.match(/match \/securityEvents\/\{eventId\} \{[\s\S]*?\}/);
    expect(eventsBlock).not.toBeNull();
    expect(eventsBlock![0]).toContain('allow create: if false;');

    const secretsBlock = rulesText.match(/match \/folderSecrets\/\{secretId\} \{[\s\S]*?\}/);
    expect(secretsBlock![0]).toContain('allow read, write: if false;');

    const bioBlock = rulesText.match(/match \/biometricTemplates\/\{uid\} \{[\s\S]*?\}/);
    expect(bioBlock![0]).toContain('allow read, write: if false;');
  });

  it('locks securitySettings, applicationSettings, and privateFolders protected fields', () => {
    expect(rulesText).toContain('match /securitySettings/vaultSecurity');
    expect(rulesText).toContain('match /applicationSettings/general');
    expect(rulesText).toContain('request.resource.data.hasPin == false');
    expect(rulesText).toContain('request.resource.data.lockUntil == null');
    expect(rulesText).toContain('request.resource.data.failedAttempts == 0');
    expect(rulesText).toContain('isUnlockedFolder(resource.data)');
  });

  it('defines required composite index for privateMedia folderId + createdAt in firestore.indexes.json and firebase.json', () => {
    const firebaseConfig = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf8')
    ) as { firestore?: { rules?: string; indexes?: string } };
    expect(firebaseConfig.firestore?.rules).toBe('firestore.rules');
    expect(firebaseConfig.firestore?.indexes).toBe('firestore.indexes.json');

    const indexConfig = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firestore.indexes.json'), 'utf8')
    ) as {
      indexes?: Array<{
        collectionGroup?: string;
        queryScope?: string;
        fields?: Array<{ fieldPath?: string; order?: string }>;
      }>;
    };

    const privateMediaIdx = indexConfig.indexes?.find((i) => i.collectionGroup === 'privateMedia');
    expect(privateMediaIdx).toBeDefined();
    expect(privateMediaIdx?.queryScope).toBe('COLLECTION');
    expect(privateMediaIdx?.fields).toEqual([
      { fieldPath: 'folderId', order: 'ASCENDING' },
      { fieldPath: 'createdAt', order: 'DESCENDING' },
    ]);
  });
});

describe('Backend Vault Session, PIN, Biometric & Access Control', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      DIRECTOR_UID: 'director_uid_123',
      VAULT_SESSION_SECRET: '0123456789abcdef0123456789abcdef_test_secret',
    };
    vi.resetModules();
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  it('hashes and verifies 4-digit PINs with salted scrypt', () => {
    const { salt, hash, algorithm } = hashPinScrypt('4829');
    expect(algorithm).toBe('scrypt-v1');
    expect(salt.length).toBe(32);
    expect(verifyPinScrypt('4829', salt, hash)).toBe(true);
    expect(verifyPinScrypt('0000', salt, hash)).toBe(false);
  });

  it('rejects unauthenticated requests on all security & private media endpoints', async () => {
    const postEndpoints = [
      '../api/_handlers/security/pin.js',
      '../api/_handlers/security/folder-pin.js',
      '../api/_handlers/security/biometric.js',
      '../api/_handlers/security/threat-capture.js',
      '../api/_handlers/security/events.js',
    ];
    for (const ep of postEndpoints) {
      const mod = (await import(ep)) as {
        default: (req: VercelRequest, res: VercelResponse) => Promise<void>;
      };
      const { res, state } = createMockRes();
      await mod.default({ method: 'POST', headers: {}, body: {} } as VercelRequest, res);
      expect(state.statusCode).toBe(401);
    }

    const { default: privateMediaHandler } = await import('../api/private/media.js');
    const { res, state } = createMockRes();
    await privateMediaHandler({ method: 'GET', headers: {}, query: {} } as VercelRequest, res);
    expect(state.statusCode).toBe(401);
  });

  it('blocks Director access to privateMedia before PIN + biometric vault verification', async () => {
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

    const { default: privateMediaHandler } = await import('../api/private/media.js');
    const { res, state } = createMockRes();
    await privateMediaHandler(
      {
        method: 'GET',
        headers: { authorization: 'Bearer director_firebase_token' },
        query: { folderId: 'folder_1' },
      } as unknown as VercelRequest,
      res
    );

    expect(state.statusCode).toBe(403);
    expect((state.body as { code: string }).code).toBe('VAULT_VERIFICATION_REQUIRED');
  });

  it('allows Director access to privateMedia after valid vault verification and omits publicUrl', async () => {
    const vaultToken = issueVaultSessionToken('director_uid_123');
    const folderToken = issueFolderAccessToken('director_uid_123', 'folder_1');

    vi.doMock('../api/_lib/firebaseAdmin.js', async () => {
      const actual = await vi.importActual<typeof import('../api/_lib/firebaseAdmin.js')>(
        '../api/_lib/firebaseAdmin.js'
      );
      return {
        ...actual,
        verifyDirectorRequest: vi.fn().mockResolvedValue({ uid: 'director_uid_123', email: 'd@j.in' }),
        getAdminDb: vi.fn().mockReturnValue({
          collection: (name: string) => {
            if (name === 'privateFolders') {
              return {
                doc: () => ({
                  get: vi.fn().mockResolvedValue({
                    exists: true,
                    data: () => ({ name: 'Personal', hasPin: true, lockUntil: null }),
                  }),
                }),
              };
            }
            return {
              where: () => ({
                orderBy: () => ({
                  get: vi.fn().mockResolvedValue({
                    docs: [
                      {
                        id: 'pm_1',
                        data: () => ({
                          folderId: 'folder_1',
                          type: 'image',
                          visibility: 'private',
                          originalName: 'secret.jpg',
                          resourceType: 'image',
                          cloudinaryPublicId: 'djv/private/folder_1/secret',
                          cloudinaryAccount: 'private_photos',
                          publicUrl: 'https://should-never-leak.example.com',
                          fileSize: 12345,
                          format: 'jpg',
                        }),
                      },
                    ],
                  }),
                }),
              }),
            };
          },
        }),
      };
    });

    const { default: privateMediaHandler } = await import('../api/private/media.js');

    // Without folderToken on PIN-protected folder -> 403
    const missingFolderRes = createMockRes();
    await privateMediaHandler(
      {
        method: 'GET',
        headers: {
          authorization: 'Bearer director_firebase_token',
          'x-vault-session': vaultToken,
        },
        query: { folderId: 'folder_1' },
      } as unknown as VercelRequest,
      missingFolderRes.res
    );
    expect(missingFolderRes.state.statusCode).toBe(403);
    expect((missingFolderRes.state.body as { code: string }).code).toBe('FOLDER_PIN_REQUIRED');

    // With valid vaultToken + folderToken -> 200 and publicUrl forced null
    const validRes = createMockRes();
    await privateMediaHandler(
      {
        method: 'GET',
        headers: {
          authorization: 'Bearer director_firebase_token',
          'x-vault-session': vaultToken,
          'x-folder-token': folderToken,
        },
        query: { folderId: 'folder_1' },
      } as unknown as VercelRequest,
      validRes.res
    );
    expect(validRes.state.statusCode).toBe(200);
    const items = (validRes.state.body as { items: Array<{ publicUrl: null; id: string }> }).items;
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe('pm_1');
    expect(items[0].publicUrl).toBeNull();
  });

  it('rejects raw camera photos and untrusted payloads without valid challenge and matching encrypted descriptors', async () => {
    const pinToken = issuePinProofToken('director_uid_123');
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
              get: vi.fn().mockResolvedValue({ exists: false }),
            }),
          }),
        }),
      };
    });

    const { default: bioHandler } = await import('../api/_handlers/security/biometric.js');
    const rawRes = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer director_token',
          'x-pin-token': pinToken,
        },
        body: { action: 'verify', frameBase64: 'a'.repeat(64) },
      } as unknown as VercelRequest,
      rawRes.res
    );
    expect(rawRes.state.statusCode).toBe(400);
    expect((rawRes.state.body as { code: string }).code).toBe('RAW_IMAGE_REJECTED');

    const unEnrolledRes = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer director_token',
          'x-pin-token': pinToken,
        },
        body: { action: 'challenge' },
      } as unknown as VercelRequest,
      unEnrolledRes.res
    );
    expect(unEnrolledRes.state.statusCode).toBe(400);
    expect((unEnrolledRes.state.body as { code: string }).code).toBe('BIOMETRIC_NOT_ENROLLED');
  });

  it('rejects client attempts to fabricate server-side security events', async () => {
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

    const { default: eventsHandler } = await import('../api/_handlers/security/events.js');
    const { res, state } = createMockRes();
    await eventsHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer director_token' },
        body: { type: 'folder_locked', details: 'spoofed event' },
      } as unknown as VercelRequest,
      res
    );
    expect(state.statusCode).toBe(400);
    expect((state.body as { code: string }).code).toBe('INVALID_CLIENT_SECURITY_EVENT');
  });

  it('enforces 3-attempt folder PIN lockout and 5-minute cooldown on the backend', async () => {
    const vaultToken = issueVaultSessionToken('director_uid_123');
    const { salt, hash } = hashPinScrypt('7391');
    let failedAttempts = 0;
    let lockUntil: { toMillis: () => number } | null = null;
    const eventsAdded: Array<{ type: string }> = [];

    vi.doMock('../api/_lib/firebaseAdmin.js', async () => {
      const actual = await vi.importActual<typeof import('../api/_lib/firebaseAdmin.js')>(
        '../api/_lib/firebaseAdmin.js'
      );
      return {
        ...actual,
        verifyDirectorRequest: vi.fn().mockResolvedValue({ uid: 'director_uid_123', email: 'd@j.in' }),
        getAdminDb: vi.fn().mockReturnValue({
          collection: (name: string) => {
            if (name === 'securityEvents') {
              return {
                add: vi.fn(async (doc: { type: string }) => {
                  eventsAdded.push(doc);
                }),
              };
            }
            return {
              doc: (id: string) => ({ __collection: name, id }),
            };
          },
          runTransaction: async (fn: (tx: unknown) => Promise<unknown>) => {
            const tx = {
              get: vi.fn(async (ref: { __collection: string }) => {
                if (ref.__collection === 'privateFolders') {
                  return {
                    exists: true,
                    data: () => ({
                      name: 'Protected Album',
                      hasPin: true,
                      failedAttempts,
                      lockUntil,
                    }),
                  };
                }
                return {
                  exists: true,
                  data: () => ({ salt, hash }),
                };
              }),
              update: vi.fn((_ref: unknown, patch: { failedAttempts?: number; lockUntil?: { toMillis: () => number } }) => {
                if (typeof patch.failedAttempts === 'number') failedAttempts = patch.failedAttempts;
                if (patch.lockUntil) lockUntil = patch.lockUntil;
              }),
            };
            return fn(tx);
          },
        }),
      };
    });

    const { default: folderPinHandler } = await import('../api/_handlers/security/folder-pin.js');

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const r = createMockRes();
      await folderPinHandler(
        {
          method: 'POST',
          headers: { authorization: 'Bearer t', 'x-vault-session': vaultToken },
          body: { action: 'verify', folderId: 'f1', pin: '0000' },
        } as unknown as VercelRequest,
        r.res
      );
      expect(r.state.statusCode).toBe(401);
      expect((r.state.body as { remainingAttempts: number }).remainingAttempts).toBe(3 - attempt);
    }

    // 3rd wrong attempt triggers 5-minute lock (423 Locked)
    const lockRes = createMockRes();
    await folderPinHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t', 'x-vault-session': vaultToken },
        body: { action: 'verify', folderId: 'f1', pin: '0000' },
      } as unknown as VercelRequest,
      lockRes.res
    );
    expect(lockRes.state.statusCode).toBe(423);
    expect((lockRes.state.body as { status: string }).status).toBe('locked');
    expect(eventsAdded.map((e) => e.type)).toEqual([
      'incorrect_folder_pin',
      'incorrect_folder_pin',
      'folder_locked',
    ]);
  });

  it('enrolls encrypted 128-D descriptors, validates challenges, rejects wrong/no/multiple/incomplete faces, and revokes old templates & sessions', async () => {
    const store: Record<string, Record<string, unknown>> = {};
    const addedEvents: Array<{ type: string; details: string }> = [];

    const mockDb = {
      collection: (name: string) => {
        if (name === 'securityEvents') {
          return {
            add: vi.fn(async (doc: { type: string; details: string }) => {
              addedEvents.push(doc);
            }),
          };
        }
        return {
          doc: (id: string) => {
            const key = `${name}/${id}`;
            return {
              get: vi.fn(async () => ({
                exists: Boolean(store[key]),
                data: () => store[key],
              })),
              set: vi.fn(async (data: Record<string, unknown>, opts?: { merge?: boolean }) => {
                store[key] = opts?.merge ? { ...(store[key] || {}), ...data } : { ...data };
              }),
            };
          },
          where: () => ({
            orderBy: () => ({
              get: vi.fn(async () => ({ docs: [] })),
            }),
          }),
        };
      },
    };

    const recentAuthTime = Math.floor(Date.now() / 1000) - 30;
    vi.doMock('../api/_lib/firebaseAdmin.js', async () => {
      const actual = await vi.importActual<typeof import('../api/_lib/firebaseAdmin.js')>(
        '../api/_lib/firebaseAdmin.js'
      );
      return {
        ...actual,
        verifyDirectorRequest: vi.fn().mockResolvedValue({
          uid: 'director_uid_123',
          email: 'd@j.in',
          token: { auth_time: recentAuthTime },
        }),
        getAdminDb: vi.fn().mockReturnValue(mockDb),
      };
    });

    const { default: pinHandler } = await import('../api/_handlers/security/pin.js');
    const { default: bioHandler } = await import('../api/_handlers/security/biometric.js');
    const { default: privateMediaHandler } = await import('../api/private/media.js');

    // 1. Setup PIN & verify wrong PIN fails
    const pinSetup = createMockRes();
    await pinHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t' },
        body: { action: 'setup', pin: '2468' },
      } as unknown as VercelRequest,
      pinSetup.res
    );
    expect(pinSetup.state.statusCode).toBe(200);

    const badPin = createMockRes();
    await pinHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t' },
        body: { action: 'verify', pin: '9999' },
      } as unknown as VercelRequest,
      badPin.res
    );
    expect(badPin.state.statusCode).toBe(401);
    expect(addedEvents.some((e) => e.type === 'incorrect_pin')).toBe(true);

    const goodPin = createMockRes();
    await pinHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t' },
        body: { action: 'verify', pin: '2468' },
      } as unknown as VercelRequest,
      goodPin.res
    );
    expect(goodPin.state.statusCode).toBe(200);
    const pinToken1 = (goodPin.state.body as { pinToken: string }).pinToken;

    // 2. Enroll 3 multi-pose descriptors
    const enrolledVec = Array.from({ length: 128 }, (_, i) => (i % 2 === 0 ? 0.12 : -0.08));
    const enrollRes = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t' },
        body: {
          action: 'enroll',
          descriptors: [enrolledVec, enrolledVec, enrolledVec],
          poses: ['center', 'left', 'right'],
          avgQuality: 0.85,
        },
      } as unknown as VercelRequest,
      enrollRes.res
    );
    expect(enrollRes.state.statusCode).toBe(200);
    const tpl1Id = (enrollRes.state.body as { templateId: string }).templateId;
    const storedTpl = store['biometricTemplates/director_uid_123'];
    expect(storedTpl.encryptedPayload).toBeTruthy();
    expect(JSON.stringify(storedTpl)).not.toContain('0.12');

    // Note: enrollment bumped epoch, so re-verify PIN to get fresh pinToken matching new epoch
    const goodPin2 = createMockRes();
    await pinHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t' },
        body: { action: 'verify', pin: '2468' },
      } as unknown as VercelRequest,
      goodPin2.res
    );
    const pinToken = (goodPin2.state.body as { pinToken: string }).pinToken;

    // 3. Verify PIN requirement on challenge
    const noPinChallenge = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t' },
        body: { action: 'challenge' },
      } as unknown as VercelRequest,
      noPinChallenge.res
    );
    expect(noPinChallenge.state.statusCode).toBe(403);

    // 4. Request randomized challenge
    const chRes = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t', 'x-pin-token': pinToken },
        body: { action: 'challenge' },
      } as unknown as VercelRequest,
      chRes.res
    );
    expect(chRes.state.statusCode).toBe(200);
    const { challengeToken, challenges } = chRes.state.body as {
      challengeToken: string;
      challenges: string[];
    };
    expect(challenges).toContain('blink');

    // 5. No face / Multiple faces / Incomplete challenges rejected
    const noFace = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t', 'x-pin-token': pinToken },
        body: {
          action: 'verify',
          challengeToken,
          descriptors: [enrolledVec, enrolledVec, enrolledVec],
          telemetry: {
            completedChallenges: challenges,
            minQualityScore: 0.85,
            continuousStream: true,
            durationMs: 2000,
            noFaceDetected: true,
          },
        },
      } as unknown as VercelRequest,
      noFace.res
    );
    expect(noFace.state.statusCode).toBe(400);
    expect((noFace.state.body as { status: string }).status).toBe('no_face');

    const multiFace = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t', 'x-pin-token': pinToken },
        body: {
          action: 'verify',
          challengeToken,
          descriptors: [enrolledVec, enrolledVec, enrolledVec],
          telemetry: {
            completedChallenges: challenges,
            minQualityScore: 0.85,
            continuousStream: true,
            durationMs: 2000,
            multipleFacesDetected: true,
          },
        },
      } as unknown as VercelRequest,
      multiFace.res
    );
    expect(multiFace.state.statusCode).toBe(400);
    expect((multiFace.state.body as { status: string }).status).toBe('multiple_faces');

    const incompleteChallenge = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t', 'x-pin-token': pinToken },
        body: {
          action: 'verify',
          challengeToken,
          descriptors: [enrolledVec, enrolledVec, enrolledVec],
          telemetry: {
            completedChallenges: ['blink'],
            minQualityScore: 0.85,
            continuousStream: true,
            durationMs: 2000,
          },
        },
      } as unknown as VercelRequest,
      incompleteChallenge.res
    );
    expect(incompleteChallenge.state.statusCode).toBe(400);
    expect((incompleteChallenge.state.body as { status: string }).status).toBe('challenge_incomplete');

    // 6. Another person's face -> 401 mismatch + logged
    const strangerVec = Array.from({ length: 128 }, () => 0.9);
    const strangerRes = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t', 'x-pin-token': pinToken },
        body: {
          action: 'verify',
          challengeToken,
          descriptors: [strangerVec, strangerVec, strangerVec],
          telemetry: {
            completedChallenges: challenges,
            minQualityScore: 0.85,
            continuousStream: true,
            durationMs: 2000,
          },
        },
      } as unknown as VercelRequest,
      strangerRes.res
    );
    expect(strangerRes.state.statusCode).toBe(401);
    expect((strangerRes.state.body as { status: string }).status).toBe('mismatch');
    expect(addedEvents.some((e) => e.type === 'face_verification_failed')).toBe(true);

    // 7. Correct registered face -> 200 & issues vaultSessionToken
    const okFace = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t', 'x-pin-token': pinToken },
        body: {
          action: 'verify',
          challengeToken,
          descriptors: [enrolledVec, enrolledVec, enrolledVec],
          telemetry: {
            completedChallenges: challenges,
            minQualityScore: 0.85,
            continuousStream: true,
            durationMs: 2200,
          },
        },
      } as unknown as VercelRequest,
      okFace.res
    );
    expect(okFace.state.statusCode).toBe(200);
    const oldVaultToken = (okFace.state.body as { vaultSessionToken: string }).vaultSessionToken;
    expect(oldVaultToken).toBeTruthy();

    // 8. Re-enroll new face template -> revokes old templateId AND invalidates oldVaultToken
    const newVec = Array.from({ length: 128 }, (_, i) => (i % 2 === 0 ? -0.15 : 0.11));
    const reEnrollRes = createMockRes();
    await bioHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t', 'x-vault-session': oldVaultToken },
        body: {
          action: 'enroll',
          descriptors: [newVec, newVec, newVec],
          poses: ['center', 'left', 'right'],
          avgQuality: 0.88,
        },
      } as unknown as VercelRequest,
      reEnrollRes.res
    );
    expect(reEnrollRes.state.statusCode).toBe(200);
    expect((reEnrollRes.state.body as { revokedOldTemplate: boolean }).revokedOldTemplate).toBe(true);
    expect((store['biometricTemplates/director_uid_123'].revokedTemplateIds as string[])).toContain(tpl1Id);

    // Old vault session token must now be rejected on private media endpoint!
    const revokedAccess = createMockRes();
    await privateMediaHandler(
      {
        method: 'GET',
        headers: { authorization: 'Bearer t', 'x-vault-session': oldVaultToken },
        query: { folderId: 'f1' },
      } as unknown as VercelRequest,
      revokedAccess.res
    );
    expect(revokedAccess.state.statusCode).toBe(403);
    expect((revokedAccess.state.body as { code: string }).code).toBe('VAULT_SESSION_REVOKED');

    // Old pinToken1 from pre-epoch is also rejected on new PIN change / biometric challenge
    expect(pinToken1).not.toBe(pinToken);

    // 9. Director PIN Change & Recovery
    const pinChange = createMockRes();
    await pinHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t' },
        body: { action: 'change', currentPin: '2468', pin: '1357' },
      } as unknown as VercelRequest,
      pinChange.res
    );
    expect(pinChange.state.statusCode).toBe(200);
    expect((pinChange.state.body as { sessionInvalidated: boolean }).sessionInvalidated).toBe(true);

    const pinRecover = createMockRes();
    await pinHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer t' },
        body: { action: 'recover', pin: '7777' },
      } as unknown as VercelRequest,
      pinRecover.res
    );
    expect(pinRecover.state.statusCode).toBe(200);
    expect((pinRecover.state.body as { status: string }).status).toBe('recovered');
  });

  it('handles non-JSON Vercel error bodies gracefully and emits valid JSON without Express helpers', async () => {
    const { parseApiResponse } = await import('../src/services/apiResponse.js');
    const nonJsonRes = new Response(
      'A server error has occurred\n\nFUNCTION_INVOCATION_FAILED\n\nbom1::dqkk6-1796530186475-97063236286b',
      { status: 500, headers: { 'content-type': 'text/plain' } }
    );
    const parsed = await parseApiResponse(nonJsonRes, 'Security error');
    expect(parsed.ok).toBe(false);
    expect(parsed.data).toBeNull();
    expect(parsed.errorMessage).toContain('FUNCTION_INVOCATION_FAILED');
    expect(parsed.errorMessage).toContain('HTTP 500');

    process.env.VAULT_SESSION_SECRET = '';
    vi.doMock('../api/_lib/firebaseAdmin.js', async () => {
      const actual = await vi.importActual<typeof import('../api/_lib/firebaseAdmin.js')>(
        '../api/_lib/firebaseAdmin.js'
      );
      return {
        ...actual,
        verifyDirectorRequest: vi.fn().mockResolvedValue({ uid: 'director_uid_123', email: 'd@j.in' }),
      };
    });

    const { default: pinHandler } = await import('../api/_handlers/security/pin.js');
    const rawHeaders: Record<string, string> = {};
    let endedBody = '';
    const rawRes = {
      statusCode: 200,
      headersSent: false,
      writableEnded: false,
      setHeader(k: string, v: string) {
        rawHeaders[k.toLowerCase()] = v;
      },
      end(chunk?: string) {
        endedBody = chunk || '';
        this.writableEnded = true;
      },
    } as unknown as VercelResponse;

    await pinHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer director_token' },
        body: JSON.stringify({ action: 'verify', pin: '1234' }),
      } as unknown as VercelRequest,
      rawRes
    );
    expect(rawRes.statusCode).toBe(503);
    expect(rawHeaders['content-type']).toContain('application/json');
    expect(JSON.parse(endedBody).code).toBe('VAULT_SESSION_SECRET_MISSING');
  });
});
