import fs from 'node:fs';
import path from 'node:path';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
  executeDirectorHandoverReset,
  HandoverResetError,
  parseCliArgs,
  RESET_CONFIRMATION_TOKEN,
  validateDirectorConfiguration,
} from './directorHandoverReset.mjs';

function loadEnvFileIfPresent(fileName) {
  const fullPath = path.resolve(process.cwd(), fileName);
  if (!fs.existsSync(fullPath)) return;
  for (const line of fs.readFileSync(fullPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match || match[1] in process.env) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[match[1]] = value;
  }
}

function parseServiceAccountObject(raw) {
  let cleaned = String(raw || '').trim();
  if (!cleaned) return null;
  if (
    (cleaned.startsWith("'") && cleaned.endsWith("'")) ||
    (cleaned.startsWith('"') && cleaned.endsWith('"'))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  const obj = JSON.parse(cleaned);
  const projectId = (obj.projectId || obj.project_id || '').trim();
  const clientEmail = (obj.clientEmail || obj.client_email || '').trim();
  const privateKey = (obj.privateKey || obj.private_key || '').replace(/\\n/g, '\n').trim();
  if (!projectId || !clientEmail || !privateKey) return null;
  return { projectId, clientEmail, privateKey };
}

function resolveServiceAccount() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()) {
    const sa = parseServiceAccountObject(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (sa) return sa;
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

  const filePath = (
    process.env.FIREBASE_SERVICE_ACCOUNT_FILE ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS ||
    ''
  ).trim();
  if (filePath) {
    const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(process.cwd(), filePath);
    if (fs.existsSync(resolved)) {
      const sa = parseServiceAccountObject(fs.readFileSync(resolved, 'utf8'));
      if (sa) return sa;
    }
  }

  const entries = fs.readdirSync(process.cwd());
  const localFile = entries.find((name) =>
    /^deven-jha-gallery-firebase-adminsdk-.*\.json$/i.test(name)
  );
  if (localFile) {
    const sa = parseServiceAccountObject(
      fs.readFileSync(path.resolve(process.cwd(), localFile), 'utf8')
    );
    if (sa) return sa;
  }

  throw new HandoverResetError(
    'Firebase Admin SDK credentials are not configured locally.',
    'FIREBASE_ADMIN_NOT_CONFIGURED'
  );
}

function printUsage() {
  console.log(`Director Vault Handover Reset (One-Time Security Enrollment Reset)

Dry-run (reads metadata only, zero writes):
  node scripts/director-handover-reset.mjs --director-uid=<DIRECTOR_UID> --dry-run

Execute reset (requires explicit confirmation token):
  node scripts/director-handover-reset.mjs --director-uid=<DIRECTOR_UID> --confirm=${RESET_CONFIRMATION_TOKEN}

Optional Firebase ID token check:
  --id-token=<FIREBASE_ID_TOKEN>
`);
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  loadEnvFileIfPresent('.env');
  loadEnvFileIfPresent('.env.local');

  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rulesText = fs.existsSync(rulesPath) ? fs.readFileSync(rulesPath, 'utf8') : '';

  const configCheck = validateDirectorConfiguration({
    envDirectorUid: process.env.DIRECTOR_UID || process.env.VITE_DIRECTOR_UID || '',
    envViteDirectorUid: process.env.VITE_DIRECTOR_UID || '',
    rulesText,
    requestedDirectorUid: args.directorUid,
  });

  const sa = resolveServiceAccount();
  if (getApps().length === 0) {
    initializeApp({ credential: cert(sa) });
  }

  const result = await executeDirectorHandoverReset({
    db: getFirestore(),
    auth: getAuth(),
    directorUid: configCheck.directorUid,
    confirmToken: args.dryRun ? '' : args.confirm,
    idToken: args.idToken,
  });

  console.log(
    JSON.stringify(
      {
        uidConsistency: configCheck,
        ...result,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  const code = err instanceof HandoverResetError ? err.code : 'UNEXPECTED_ERROR';
  console.error(
    JSON.stringify(
      {
        ok: false,
        code,
        message: err instanceof Error ? err.message : String(err),
      },
      null,
      2
    )
  );
  process.exitCode = 1;
});
