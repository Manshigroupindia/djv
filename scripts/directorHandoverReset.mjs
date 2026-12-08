import { FieldValue } from 'firebase-admin/firestore';

export const RESET_CONFIRMATION_TOKEN = 'RESET_DIRECTOR_SECURITY';
export const PLACEHOLDER_DIRECTOR_UID = 'REPLACE_WITH_DIRECTOR_UID';

export class HandoverResetError extends Error {
  constructor(message, code = 'HANDOVER_RESET_ERROR') {
    super(message);
    this.name = 'HandoverResetError';
    this.code = code;
  }
}

export function parseCliArgs(argv) {
  const args = {
    directorUid: '',
    confirm: '',
    dryRun: false,
    idToken: '',
    help: false,
  };

  for (const raw of argv) {
    if (raw === '--help' || raw === '-h') {
      args.help = true;
    } else if (raw === '--dry-run') {
      args.dryRun = true;
    } else if (raw.startsWith('--director-uid=')) {
      args.directorUid = raw.slice('--director-uid='.length).trim();
    } else if (raw.startsWith('--confirm=')) {
      args.confirm = raw.slice('--confirm='.length).trim();
    } else if (raw === '--confirm') {
      args.confirm = '__MISSING_VALUE__';
    } else if (raw.startsWith('--id-token=')) {
      args.idToken = raw.slice('--id-token='.length).trim();
    } else {
      throw new HandoverResetError(`Unknown CLI argument: ${raw}`, 'INVALID_ARGUMENT');
    }
  }

  return args;
}

export function extractRulesDirectorUid(rulesText) {
  const match = rulesText.match(/function\s+directorUid\(\)\s*\{\s*return\s+['"]([^'"]+)['"];/);
  return match ? match[1].trim() : '';
}

export function validateDirectorConfiguration({
  envDirectorUid,
  envViteDirectorUid,
  rulesText,
  requestedDirectorUid,
}) {
  const serverUid = String(envDirectorUid || '').trim();
  const clientUid = String(envViteDirectorUid || '').trim();
  const rulesUid = rulesText ? extractRulesDirectorUid(rulesText) : serverUid;
  const requestedUid = String(requestedDirectorUid || '').trim();

  if (!serverUid || serverUid === PLACEHOLDER_DIRECTOR_UID) {
    throw new HandoverResetError(
      'DIRECTOR_UID is missing or still set to placeholder.',
      'DIRECTOR_UID_NOT_CONFIGURED'
    );
  }

  if (clientUid && clientUid !== serverUid) {
    throw new HandoverResetError(
      `VITE_DIRECTOR_UID (${clientUid}) does not match DIRECTOR_UID (${serverUid}).`,
      'DIRECTOR_UID_MISMATCH'
    );
  }

  if (rulesText && (!rulesUid || rulesUid === PLACEHOLDER_DIRECTOR_UID || rulesUid !== serverUid)) {
    throw new HandoverResetError(
      `firestore.rules directorUid() (${rulesUid || 'missing'}) does not match DIRECTOR_UID (${serverUid}).`,
      'RULES_UID_MISMATCH'
    );
  }

  if (!requestedUid) {
    throw new HandoverResetError(
      'Missing required --director-uid=<UID> authorization flag.',
      'DIRECTOR_UID_FLAG_REQUIRED'
    );
  }

  if (requestedUid !== serverUid) {
    throw new HandoverResetError(
      'Provided --director-uid does not match configured server DIRECTOR_UID.',
      'DIRECTOR_UID_UNAUTHORIZED'
    );
  }

  return {
    directorUid: serverUid,
    viteDirectorUidMatches: !clientUid || clientUid === serverUid,
    firestoreRulesMatches: !rulesText || rulesUid === serverUid,
  };
}

function readTimestampIso(value) {
  if (!value) return null;
  if (typeof value.toDate === 'function') {
    return value.toDate().toISOString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return null;
}

export async function inspectDirectorSecurityState({ db, auth, directorUid }) {
  const authUser = await auth.getUser(directorUid);
  if (!authUser || authUser.uid !== directorUid) {
    throw new HandoverResetError(
      'Director Firebase Authentication user was not found.',
      'DIRECTOR_AUTH_USER_NOT_FOUND'
    );
  }
  if (authUser.disabled) {
    throw new HandoverResetError(
      'Director Firebase Authentication account is currently disabled.',
      'DIRECTOR_AUTH_USER_DISABLED'
    );
  }

  const vaultPinRef = db.collection('folderSecrets').doc('vaultPin');
  const securitySettingsRef = db.collection('securitySettings').doc('vaultSecurity');
  const biometricRef = db.collection('biometricTemplates').doc(directorUid);

  const [vaultPinSnap, securitySnap, biometricSnap, allFolderSecretsSnap] = await Promise.all([
    vaultPinRef.get(),
    securitySettingsRef.get(),
    biometricRef.get(),
    db.collection('folderSecrets').get(),
  ]);

  const pinData = vaultPinSnap.exists ? vaultPinSnap.data() || {} : null;
  if (pinData?.uid && pinData.uid !== directorUid) {
    throw new HandoverResetError(
      'Existing folderSecrets/vaultPin belongs to a different UID than configured DIRECTOR_UID.',
      'PIN_OWNER_MISMATCH'
    );
  }

  const securityData = securitySnap.exists ? securitySnap.data() || {} : {};
  const bioData = biometricSnap.exists ? biometricSnap.data() || {} : null;
  if (bioData?.uid && bioData.uid !== directorUid) {
    throw new HandoverResetError(
      'Existing biometricTemplates document UID mismatch.',
      'BIOMETRIC_OWNER_MISMATCH'
    );
  }

  const currentEpoch =
    typeof securityData.vaultSessionEpoch === 'number' &&
    Number.isFinite(securityData.vaultSessionEpoch) &&
    securityData.vaultSessionEpoch >= 1
      ? securityData.vaultSessionEpoch
      : 1;

  const hasActiveBiometric = Boolean(
    biometricSnap.exists && bioData && !bioData.revokedAt && bioData.encryptedPayload
  );

  const preservedFolderPinDocs = allFolderSecretsSnap.docs
    .map((doc) => doc.id)
    .filter((id) => id !== 'vaultPin');

  const preservedCollectionCounts = {};
  for (const col of [
    'director',
    'privateFolders',
    'privateMedia',
    'publicFolders',
    'publicMedia',
    'securityEvents',
    'applicationSettings',
  ]) {
    const snap = await db.collection(col).get();
    preservedCollectionCounts[col] = snap.size ?? snap.docs?.length ?? 0;
  }

  const alreadyReset =
    !vaultPinSnap.exists &&
    !hasActiveBiometric &&
    Boolean(securityData.pinConfigured) === false &&
    Boolean(securityData.biometricEnrolled) === false;

  return {
    directorAuthAccount: {
      uid: authUser.uid,
      email: authUser.email || null,
      displayName: authUser.displayName || null,
      disabled: Boolean(authUser.disabled),
      providers: (authUser.providerData || []).map((p) => p.providerId),
      willPreserve: true,
    },
    currentState: {
      alreadyReset,
      folderSecretsVaultPin: {
        path: 'folderSecrets/vaultPin',
        exists: vaultPinSnap.exists,
        hasHash: Boolean(pinData?.hash),
        hasSalt: Boolean(pinData?.salt),
        algorithm: pinData?.algorithm ?? null,
        updatedAt: readTimestampIso(pinData?.updatedAt),
      },
      securitySettingsVaultSecurity: {
        path: 'securitySettings/vaultSecurity',
        exists: securitySnap.exists,
        pinConfigured: Boolean(securityData.pinConfigured),
        pinHashAlgorithm: securityData.pinHashAlgorithm ?? null,
        biometricEnrolled: Boolean(securityData.biometricEnrolled),
        biometricProvider: securityData.biometricProvider ?? null,
        biometricSecurityModel: securityData.biometricSecurityModel ?? null,
        vaultSessionEpoch: currentEpoch,
        requireCameraPermission:
          typeof securityData.requireCameraPermission === 'boolean'
            ? securityData.requireCameraPermission
            : null,
        threatCaptureOnLockout:
          typeof securityData.threatCaptureOnLockout === 'boolean'
            ? securityData.threatCaptureOnLockout
            : null,
        updatedAt: readTimestampIso(securityData.updatedAt),
      },
      biometricTemplate: {
        path: `biometricTemplates/${directorUid}`,
        exists: biometricSnap.exists,
        active: hasActiveBiometric,
        hasEncryptedPayload: Boolean(bioData?.encryptedPayload),
        templateVersion: typeof bioData?.templateVersion === 'number' ? bioData.templateVersion : 0,
        descriptorCount: typeof bioData?.descriptorCount === 'number' ? bioData.descriptorCount : 0,
        poses: Array.isArray(bioData?.poses) ? bioData.poses : [],
        revokedAt: readTimestampIso(bioData?.revokedAt),
        revokedTemplateIdsCount: Array.isArray(bioData?.revokedTemplateIds)
          ? bioData.revokedTemplateIds.length
          : 0,
      },
    },
    plannedChanges: {
      deleteDocs: vaultPinSnap.exists ? ['folderSecrets/vaultPin'] : [],
      clearBiometricDoc: biometricSnap.exists ? `biometricTemplates/${directorUid}` : null,
      updateSecuritySettingsDoc: 'securitySettings/vaultSecurity',
      nextVaultSessionEpoch: currentEpoch + 1,
      nextFlags: {
        pinConfigured: false,
        pinHashAlgorithm: null,
        biometricEnrolled: false,
        biometricProvider: null,
        biometricSecurityModel: null,
      },
    },
    preservedData: {
      folderPinSecretsCount: preservedFolderPinDocs.length,
      collectionCounts: preservedCollectionCounts,
    },
    browserSideStorage: {
      persistedBiometricOrPinKeys: [],
      inMemoryOnly: [
        'VaultSecurityContext: pinVerified, faceVerified, pinToken, vaultSessionToken, folderTokens, unlockedFolderIds',
      ],
      serviceWorkerCacheBypass: ['/api/', '/private', '/security', '/storage', '/settings', '/overview'],
    },
  };
}

export async function executeDirectorHandoverReset({
  db,
  auth,
  directorUid,
  confirmToken,
  idToken = '',
  serverTimestampFn = () => FieldValue.serverTimestamp(),
}) {
  if (idToken) {
    const decoded = await auth.verifyIdToken(idToken, true);
    if (decoded.uid !== directorUid) {
      throw new HandoverResetError(
        'Provided Firebase ID token does not belong to the authorized Director UID.',
        'ID_TOKEN_UID_MISMATCH'
      );
    }
  }

  const inspection = await inspectDirectorSecurityState({ db, auth, directorUid });

  if (confirmToken !== RESET_CONFIRMATION_TOKEN) {
    return {
      mode: 'dry-run',
      executed: false,
      reason:
        confirmToken === '__MISSING_VALUE__'
          ? `Confirmation flag requires --confirm=${RESET_CONFIRMATION_TOKEN}. Running dry-run only.`
          : 'Dry-run mode: no Firestore documents were modified.',
      ...inspection,
    };
  }

  if (inspection.currentState.alreadyReset) {
    throw new HandoverResetError(
      'One-time handover reset refused: Director Vault PIN and biometric enrollment are already cleared and awaiting first-time setup.',
      'ALREADY_RESET'
    );
  }

  const vaultPinRef = db.collection('folderSecrets').doc('vaultPin');
  const securitySettingsRef = db.collection('securitySettings').doc('vaultSecurity');
  const biometricRef = db.collection('biometricTemplates').doc(directorUid);

  const [vaultPinSnap, biometricSnap, securitySnap] = await Promise.all([
    vaultPinRef.get(),
    biometricRef.get(),
    securitySettingsRef.get(),
  ]);

  const securityData = securitySnap.exists ? securitySnap.data() || {} : {};
  const currentEpoch =
    typeof securityData.vaultSessionEpoch === 'number' &&
    Number.isFinite(securityData.vaultSessionEpoch) &&
    securityData.vaultSessionEpoch >= 1
      ? securityData.vaultSessionEpoch
      : 1;
  const nextEpoch = currentEpoch + 1;

  const batch = db.batch();

  if (vaultPinSnap.exists) {
    batch.delete(vaultPinRef);
  }

  if (biometricSnap.exists) {
    const bioData = biometricSnap.data() || {};
    const prevTemplateId = typeof bioData.templateId === 'string' ? bioData.templateId : null;
    const prevRevoked = Array.isArray(bioData.revokedTemplateIds)
      ? bioData.revokedTemplateIds.filter((id) => typeof id === 'string')
      : [];
    const revokedTemplateIds = prevTemplateId
      ? [prevTemplateId, ...prevRevoked].slice(0, 20)
      : prevRevoked.slice(0, 20);

    batch.set(
      biometricRef,
      {
        uid: directorUid,
        templateId: null,
        templateVersion: typeof bioData.templateVersion === 'number' ? bioData.templateVersion : 0,
        providerName: null,
        securityModel: null,
        algorithm: null,
        descriptorCount: 0,
        poses: [],
        encryptedPayload: null,
        revokedTemplateIds,
        revokedAt: serverTimestampFn(),
        updatedAt: serverTimestampFn(),
      },
      { merge: true }
    );
  }

  batch.set(
    securitySettingsRef,
    {
      pinConfigured: false,
      pinHashAlgorithm: null,
      biometricEnrolled: false,
      biometricProvider: null,
      biometricSecurityModel: null,
      vaultSessionEpoch: nextEpoch,
      handoverResetAt: serverTimestampFn(),
      updatedAt: serverTimestampFn(),
    },
    { merge: true }
  );

  await batch.commit();

  const postReset = await inspectDirectorSecurityState({ db, auth, directorUid });

  return {
    mode: 'executed',
    executed: true,
    previousEpoch: currentEpoch,
    newVaultSessionEpoch: nextEpoch,
    before: inspection.currentState,
    after: postReset.currentState,
    preservedData: postReset.preservedData,
    directorAuthAccount: postReset.directorAuthAccount,
  };
}
