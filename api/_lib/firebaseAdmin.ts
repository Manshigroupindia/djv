import fs from 'node:fs';
import path from 'node:path';
import type { VercelRequest } from '@vercel/node';
import {
  cert,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth, type Auth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export class HttpError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, message: string, code = 'REQUEST_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function parseJsonServiceAccount(rawInput: string): ServiceAccount | null {
  let cleaned = rawInput.trim();
  if (!cleaned) return null;

  // Strip accidental wrapping quotes when copied from .env files into Vercel UI
  if (
    (cleaned.startsWith("'") && cleaned.endsWith("'")) ||
    (cleaned.startsWith('"') && cleaned.endsWith('"'))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }

  try {
    const obj = JSON.parse(cleaned) as {
      projectId?: string;
      clientEmail?: string;
      privateKey?: string;
      project_id?: string;
      client_email?: string;
      private_key?: string;
    };
    const projectId = (obj.projectId || obj.project_id || '').trim();
    const clientEmail = (obj.clientEmail || obj.client_email || '').trim();
    const privateKey = (obj.privateKey || obj.private_key || '').replace(/\\n/g, '\n').trim();
    if (projectId && clientEmail && privateKey) {
      return { projectId, clientEmail, privateKey };
    }
  } catch {
    return null;
  }
  return null;
}

function parseServiceAccountFromEnv(): ServiceAccount | null {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    const parsed = parseJsonServiceAccount(rawJson);
    if (parsed) return parsed;
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.trim();

  if (projectId && clientEmail && privateKey) {
    return {
      projectId,
      clientEmail,
      privateKey: privateKey.replace(/\\n/g, '\n'),
    };
  }

  // Optional local credential-file fallback (compatible with Vercel env vars above)
  const filePath = (
    process.env.FIREBASE_SERVICE_ACCOUNT_FILE ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS ||
    ''
  ).trim();
  if (filePath) {
    try {
      const resolved = path.isAbsolute(filePath)
        ? filePath
        : path.resolve(process.cwd(), filePath);
      if (fs.existsSync(resolved)) {
        return parseJsonServiceAccount(fs.readFileSync(resolved, 'utf8'));
      }
    } catch {
      return null;
    }
  }

  // Automatic local development fallback for root Firebase Admin SDK JSON file
  if (process.env.VITEST !== 'true' && process.env.NODE_ENV !== 'test') {
    try {
      const expectedProjectId = (
        process.env.FIREBASE_PROJECT_ID ||
        process.env.VITE_FIREBASE_PROJECT_ID ||
        'deven-jha-gallery'
      ).trim();
      const entries = fs.readdirSync(process.cwd());
      const matchedFile = entries.find((name) =>
        /^deven-jha-gallery-firebase-adminsdk-.*\.json$/i.test(name)
      );
      if (matchedFile) {
        const parsed = parseJsonServiceAccount(
          fs.readFileSync(path.resolve(process.cwd(), matchedFile), 'utf8')
        );
        if (parsed && (!expectedProjectId || parsed.projectId === expectedProjectId)) {
          return parsed;
        }
      }
    } catch {
      return null;
    }
  }

  return null;
}

export function isFirebaseAdminConfigured(): boolean {
  return parseServiceAccountFromEnv() !== null;
}

export function getConfiguredDirectorUid(): string {
  return (process.env.DIRECTOR_UID || process.env.VITE_DIRECTOR_UID || '').trim();
}

function getOrInitAdminApp(): App {
  const existing = getApps();
  if (existing.length > 0) {
    return existing[0];
  }
  const serviceAccount = parseServiceAccountFromEnv();
  if (!serviceAccount) {
    throw new HttpError(
      503,
      'Firebase Admin SDK credentials are not configured on the server.',
      'FIREBASE_ADMIN_NOT_CONFIGURED'
    );
  }
  try {
    const app = initializeApp({
      credential: cert(serviceAccount),
    });
    return app;
  } catch {
    throw new HttpError(
      503,
      'Firebase Admin SDK credentials on the server are invalid or malformed.',
      'FIREBASE_ADMIN_INVALID'
    );
  }
}

export function getAdminAuth(): Auth {
  return getAuth(getOrInitAdminApp());
}

export function getAdminDb(): Firestore {
  return getFirestore(getOrInitAdminApp());
}

export interface VerifiedDirectorSession {
  uid: string;
  email: string | null;
  token: DecodedIdToken;
}

/**
 * Verifies the Firebase ID token from Authorization: Bearer <token>
 * and enforces strict Director UID matching.
 */
export async function verifyDirectorRequest(
  req: VercelRequest
): Promise<VerifiedDirectorSession> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new HttpError(401, 'Authentication token required.', 'MISSING_AUTH_TOKEN');
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    throw new HttpError(401, 'Authentication token is empty.', 'EMPTY_AUTH_TOKEN');
  }

  const directorUid = getConfiguredDirectorUid();
  if (!directorUid) {
    throw new HttpError(
      503,
      'Server DIRECTOR_UID environment variable is not configured.',
      'DIRECTOR_UID_NOT_CONFIGURED'
    );
  }

  const adminAuth = getAdminAuth();
  let decoded: DecodedIdToken;
  try {
    decoded = await adminAuth.verifyIdToken(idToken, true);
  } catch {
    throw new HttpError(401, 'Invalid or expired Firebase authentication token.', 'INVALID_TOKEN');
  }

  if (decoded.uid !== directorUid) {
    throw new HttpError(
      403,
      'Forbidden: Only the authorized Director account may access this resource.',
      'FORBIDDEN_NOT_DIRECTOR'
    );
  }

  return {
    uid: decoded.uid,
    email: decoded.email ?? null,
    token: decoded,
  };
}
