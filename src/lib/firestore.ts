import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  CLOUDINARY_ACCOUNTS,
  deleteMediaAsset,
  fetchPrivateFolderMedia,
  fetchPrivateMediaSummary,
} from '@/services/cloudinary';
import type {
  ApplicationSettings,
  CloudinaryAccountKey,
  CloudinaryAccountStatus,
  DirectorProfile,
  MediaItem,
  MediaType,
  OverviewMetrics,
  PrivateFolder,
  PublicFolder,
  SecurityEvent,
  SecurityEventStatus,
  SecurityEventType,
  SecuritySettings,
} from '@/types';

export const COLLECTIONS = {
  director: 'director',
  securitySettings: 'securitySettings',
  privateFolders: 'privateFolders',
  publicFolders: 'publicFolders',
  privateMedia: 'privateMedia',
  publicMedia: 'publicMedia',
  securityEvents: 'securityEvents',
  cloudinaryAccounts: 'cloudinaryAccounts',
  applicationSettings: 'applicationSettings',
} as const;

const SECURITY_SETTINGS_DOC_ID = 'vaultSecurity';
const APP_SETTINGS_DOC_ID = 'general';

function mapPrivateFolder(snap: QueryDocumentSnapshot<DocumentData>): PrivateFolder {
  const data = snap.data();
  return {
    id: snap.id,
    name: typeof data.name === 'string' ? data.name : 'Untitled Folder',
    createdAt: data.createdAt ?? null,
    updatedAt: data.updatedAt ?? null,
    hasPin: Boolean(data.hasPin),
    lockUntil: data.lockUntil ?? null,
    failedAttempts: typeof data.failedAttempts === 'number' ? data.failedAttempts : 0,
  };
}

function mapPublicFolder(snap: QueryDocumentSnapshot<DocumentData>): PublicFolder {
  const data = snap.data();
  return {
    id: snap.id,
    name: typeof data.name === 'string' ? data.name : 'Untitled Folder',
    description: typeof data.description === 'string' ? data.description : undefined,
    createdAt: data.createdAt ?? null,
    updatedAt: data.updatedAt ?? null,
  };
}

function mapMediaItem(
  snap: QueryDocumentSnapshot<DocumentData>,
  visibility: 'private' | 'public'
): MediaItem {
  const data = snap.data();
  const type: MediaType = data.type === 'video' ? 'video' : 'image';
  return {
    id: snap.id,
    folderId: typeof data.folderId === 'string' ? data.folderId : null,
    type,
    visibility,
    originalName: typeof data.originalName === 'string' ? data.originalName : 'Untitled Media',
    resourceType: data.resourceType === 'video' ? 'video' : 'image',
    cloudinaryPublicId:
      typeof data.cloudinaryPublicId === 'string' ? data.cloudinaryPublicId : '',
    cloudinaryAccount: (data.cloudinaryAccount as CloudinaryAccountKey) ||
      (visibility === 'private'
        ? type === 'video'
          ? 'private_videos'
          : 'private_photos'
        : type === 'video'
          ? 'public_videos'
          : 'public_photos'),
    publicUrl: visibility === 'public' && typeof data.publicUrl === 'string' ? data.publicUrl : null,
    createdAt: data.createdAt ?? null,
    fileSize: typeof data.fileSize === 'number' ? data.fileSize : 0,
    format: typeof data.format === 'string' ? data.format : '',
    width: typeof data.width === 'number' ? data.width : undefined,
    height: typeof data.height === 'number' ? data.height : undefined,
    duration: typeof data.duration === 'number' ? data.duration : undefined,
  };
}

function mapSecurityEvent(snap: QueryDocumentSnapshot<DocumentData>): SecurityEvent {
  const data = snap.data();
  return {
    id: snap.id,
    type: (data.type as SecurityEventType) || 'unauthorized_access_attempt',
    timestamp: data.timestamp ?? null,
    folderId: typeof data.folderId === 'string' ? data.folderId : null,
    folderName: typeof data.folderName === 'string' ? data.folderName : null,
    details: typeof data.details === 'string' ? data.details : '',
    status: (data.status as SecurityEventStatus) || 'open',
    threatImageRef: typeof data.threatImageRef === 'string' ? data.threatImageRef : null,
    cameraCaptured: Boolean(data.cameraCaptured),
    userAgent: typeof data.userAgent === 'string' ? data.userAgent : null,
  };
}

export function formatFirestoreDate(value: Timestamp | Date | string | null | undefined): string {
  if (!value) return '—';
  const date =
    typeof value === 'string'
      ? new Date(value)
      : value instanceof Timestamp
        ? value.toDate()
        : value;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function toMillis(value: Timestamp | Date | null | undefined): number | null {
  if (!value) return null;
  return value instanceof Timestamp ? value.toDate().getTime() : value.getTime();
}

// ============================================================================
// Director Profile & Settings
// ============================================================================

export async function syncDirectorLoginRecord(uid: string, email: string): Promise<void> {
  const ref = doc(db, COLLECTIONS.director, uid);
  const existing = await getDoc(ref);
  if (!existing.exists()) {
    await setDoc(ref, {
      uid,
      displayName: 'Deven Jha',
      email,
      role: 'director',
      lastLoginAt: serverTimestamp(),
      createdAt: serverTimestamp(),
    });
  } else {
    await updateDoc(ref, {
      email,
      lastLoginAt: serverTimestamp(),
    });
  }
}

export async function getDirectorProfile(uid: string): Promise<DirectorProfile | null> {
  const snap = await getDoc(doc(db, COLLECTIONS.director, uid));
  if (!snap.exists()) return null;
  const data = snap.data();
  return {
    uid: snap.id,
    displayName: typeof data.displayName === 'string' ? data.displayName : 'Deven Jha',
    email: typeof data.email === 'string' ? data.email : '',
    role: 'director',
    lastLoginAt: data.lastLoginAt ?? null,
    createdAt: data.createdAt ?? null,
  };
}

export async function getSecuritySettings(): Promise<SecuritySettings> {
  const ref = doc(db, COLLECTIONS.securitySettings, SECURITY_SETTINGS_DOC_ID);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    return {
      biometricEnrolled: false,
      biometricProvider: null,
      pinConfigured: false,
      pinHashAlgorithm: null,
      requireCameraPermission: true,
      threatCaptureOnLockout: true,
      updatedAt: null,
    };
  }
  const data = snap.data();
  return {
    biometricEnrolled: Boolean(data.biometricEnrolled),
    biometricProvider: typeof data.biometricProvider === 'string' ? data.biometricProvider : null,
    pinConfigured: Boolean(data.pinConfigured),
    pinHashAlgorithm: typeof data.pinHashAlgorithm === 'string' ? data.pinHashAlgorithm : null,
    requireCameraPermission:
      typeof data.requireCameraPermission === 'boolean' ? data.requireCameraPermission : true,
    threatCaptureOnLockout:
      typeof data.threatCaptureOnLockout === 'boolean' ? data.threatCaptureOnLockout : true,
    updatedAt: data.updatedAt ?? null,
  };
}

export async function updateSecurityPreferences(
  prefs: Pick<SecuritySettings, 'requireCameraPermission' | 'threatCaptureOnLockout'>
): Promise<void> {
  const ref = doc(db, COLLECTIONS.securitySettings, SECURITY_SETTINGS_DOC_ID);
  await setDoc(
    ref,
    {
      requireCameraPermission: prefs.requireCameraPermission,
      threatCaptureOnLockout: prefs.threatCaptureOnLockout,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function getApplicationSettings(): Promise<ApplicationSettings> {
  const ref = doc(db, COLLECTIONS.applicationSettings, APP_SETTINGS_DOC_ID);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    return {
      siteTitle: 'Deven Jha Vault',
      publicGalleryTitle: 'Deven Jha — Public Archive',
      publicGalleryEnabled: true,
      updatedAt: null,
    };
  }
  const data = snap.data();
  return {
    siteTitle: typeof data.siteTitle === 'string' ? data.siteTitle : 'Deven Jha Vault',
    publicGalleryTitle:
      typeof data.publicGalleryTitle === 'string'
        ? data.publicGalleryTitle
        : 'Deven Jha — Public Archive',
    publicGalleryEnabled:
      typeof data.publicGalleryEnabled === 'boolean' ? data.publicGalleryEnabled : true,
    updatedAt: data.updatedAt ?? null,
  };
}

export async function updateApplicationSettings(
  settings: Omit<ApplicationSettings, 'updatedAt'>
): Promise<void> {
  const ref = doc(db, COLLECTIONS.applicationSettings, APP_SETTINGS_DOC_ID);
  await setDoc(
    ref,
    {
      ...settings,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

// ============================================================================
// Private Folders (Firestore)
// Note: pinHash is NEVER stored or read on the client. Server-side PIN hashing
// and lockout enforcement happen exclusively through the Security Backend API.
// ============================================================================

export async function listPrivateFolders(): Promise<PrivateFolder[]> {
  const q = query(collection(db, COLLECTIONS.privateFolders), orderBy('createdAt', 'desc'));
  const snapshot = await getDocs(q);
  return snapshot.docs.map(mapPrivateFolder);
}

export async function getPrivateFolder(folderId: string): Promise<PrivateFolder | null> {
  const snap = await getDoc(doc(db, COLLECTIONS.privateFolders, folderId));
  if (!snap.exists()) return null;
  const data = snap.data();
  return {
    id: snap.id,
    name: typeof data.name === 'string' ? data.name : 'Untitled Folder',
    createdAt: data.createdAt ?? null,
    updatedAt: data.updatedAt ?? null,
    hasPin: Boolean(data.hasPin),
    lockUntil: data.lockUntil ?? null,
    failedAttempts: typeof data.failedAttempts === 'number' ? data.failedAttempts : 0,
  };
}

export async function createPrivateFolder(name: string): Promise<string> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Folder name is required.');

  // hasPin always starts false on client creation; server /api/security/folder-pin sets hasPin=true
  const docRef = await addDoc(collection(db, COLLECTIONS.privateFolders), {
    name: trimmed,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    hasPin: false,
    lockUntil: null,
    failedAttempts: 0,
  });
  return docRef.id;
}

export async function renamePrivateFolder(folderId: string, newName: string): Promise<void> {
  const trimmed = newName.trim();
  if (!trimmed) throw new Error('Folder name cannot be empty.');
  await updateDoc(doc(db, COLLECTIONS.privateFolders, folderId), {
    name: trimmed,
    updatedAt: serverTimestamp(),
  });
}

export async function deletePrivateFolder(
  folderId: string,
  vaultSessionToken?: string | null,
  folderToken?: string | null
): Promise<void> {
  if (vaultSessionToken) {
    const items = await fetchPrivateFolderMedia(folderId, vaultSessionToken, folderToken);
    for (const item of items) {
      await deleteMediaAsset(item.id, 'private', vaultSessionToken, folderToken);
    }
  }
  await deleteDoc(doc(db, COLLECTIONS.privateFolders, folderId));
}

// ============================================================================
// Public Folders (Firestore) — No PINs allowed on public folders
// ============================================================================

export async function listPublicFolders(): Promise<PublicFolder[]> {
  const q = query(collection(db, COLLECTIONS.publicFolders), orderBy('createdAt', 'desc'));
  const snapshot = await getDocs(q);
  return snapshot.docs.map(mapPublicFolder);
}

export async function getPublicFolder(folderId: string): Promise<PublicFolder | null> {
  const snap = await getDoc(doc(db, COLLECTIONS.publicFolders, folderId));
  if (!snap.exists()) return null;
  const data = snap.data();
  return {
    id: snap.id,
    name: typeof data.name === 'string' ? data.name : 'Untitled Folder',
    description: typeof data.description === 'string' ? data.description : undefined,
    createdAt: data.createdAt ?? null,
    updatedAt: data.updatedAt ?? null,
  };
}

export async function createPublicFolder(name: string, description?: string): Promise<string> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Folder name is required.');
  const docRef = await addDoc(collection(db, COLLECTIONS.publicFolders), {
    name: trimmed,
    description: description?.trim() || '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return docRef.id;
}

export async function renamePublicFolder(
  folderId: string,
  newName: string,
  description?: string
): Promise<void> {
  const trimmed = newName.trim();
  if (!trimmed) throw new Error('Folder name cannot be empty.');
  await updateDoc(doc(db, COLLECTIONS.publicFolders, folderId), {
    name: trimmed,
    ...(description !== undefined ? { description: description.trim() } : {}),
    updatedAt: serverTimestamp(),
  });
}

export async function deletePublicFolder(folderId: string): Promise<void> {
  const mediaSnap = await getDocs(
    query(
      collection(db, COLLECTIONS.publicMedia),
      where('folderId', '==', folderId),
      where('visibility', '==', 'public'),
      where('cloudinaryAccount', 'in', ['public_photos', 'public_videos'])
    )
  );
  for (const m of mediaSnap.docs) {
    await deleteMediaAsset(m.id, 'public');
  }
  await deleteDoc(doc(db, COLLECTIONS.publicFolders, folderId));
}

// ============================================================================
// Private & Public Media (Separate Firestore paths)
// Private media metadata is NEVER read directly from the browser;
// it is strictly served through authenticated backend endpoints.
// ============================================================================

export async function listPrivateMedia(
  folderId: string,
  vaultSessionToken: string | null,
  folderToken?: string | null
): Promise<MediaItem[]> {
  return fetchPrivateFolderMedia(folderId, vaultSessionToken, folderToken);
}

export async function deletePrivateMedia(
  mediaId: string,
  vaultSessionToken: string | null,
  folderToken?: string | null
): Promise<void> {
  await deleteMediaAsset(mediaId, 'private', vaultSessionToken, folderToken);
}

export async function listPublicMedia(folderId?: string | null): Promise<MediaItem[]> {
  const baseRef = collection(db, COLLECTIONS.publicMedia);
  const constraints = [
    where('visibility', '==', 'public'),
    where('cloudinaryAccount', 'in', ['public_photos', 'public_videos']),
  ];
  if (folderId !== undefined) {
    constraints.push(where('folderId', '==', folderId));
  }
  const snapshot = await getDocs(query(baseRef, ...constraints));
  return snapshot.docs
    .map((d) => mapMediaItem(d, 'public'))
    .sort((a, b) => (toMillis(b.createdAt) ?? 0) - (toMillis(a.createdAt) ?? 0));
}

export async function getPublicMediaById(mediaId: string): Promise<MediaItem | null> {
  const snap = await getDoc(doc(db, COLLECTIONS.publicMedia, mediaId));
  if (!snap.exists()) return null;
  const data = snap.data();
  const type: MediaType = data.type === 'video' ? 'video' : 'image';
  return {
    id: snap.id,
    folderId: typeof data.folderId === 'string' ? data.folderId : null,
    type,
    visibility: 'public',
    originalName: typeof data.originalName === 'string' ? data.originalName : 'Public Media',
    resourceType: data.resourceType === 'video' ? 'video' : 'image',
    cloudinaryPublicId:
      typeof data.cloudinaryPublicId === 'string' ? data.cloudinaryPublicId : '',
    cloudinaryAccount:
      (data.cloudinaryAccount as CloudinaryAccountKey) ||
      (type === 'video' ? 'public_videos' : 'public_photos'),
    publicUrl: typeof data.publicUrl === 'string' ? data.publicUrl : null,
    createdAt: data.createdAt ?? null,
    fileSize: typeof data.fileSize === 'number' ? data.fileSize : 0,
    format: typeof data.format === 'string' ? data.format : '',
    width: typeof data.width === 'number' ? data.width : undefined,
    height: typeof data.height === 'number' ? data.height : undefined,
    duration: typeof data.duration === 'number' ? data.duration : undefined,
  };
}

export async function deletePublicMedia(mediaId: string): Promise<void> {
  await deleteMediaAsset(mediaId, 'public');
}

// ============================================================================
// Security Events (Director-only)
// ============================================================================

export async function listSecurityEvents(maxItems = 100): Promise<SecurityEvent[]> {
  const q = query(
    collection(db, COLLECTIONS.securityEvents),
    orderBy('timestamp', 'desc'),
    limit(maxItems)
  );
  const snapshot = await getDocs(q);
  return snapshot.docs.map(mapSecurityEvent);
}

export async function updateSecurityEventStatus(
  eventId: string,
  status: SecurityEventStatus
): Promise<void> {
  await updateDoc(doc(db, COLLECTIONS.securityEvents, eventId), { status });
}

export async function deleteSecurityEvent(eventId: string): Promise<void> {
  await deleteDoc(doc(db, COLLECTIONS.securityEvents, eventId));
}

// ============================================================================
// Cloudinary Accounts Metadata & Overview Aggregation
// ============================================================================

export async function listCloudinaryAccounts(): Promise<CloudinaryAccountStatus[]> {
  const definitions: Array<{
    key: CloudinaryAccountKey;
    label: string;
    purpose: string;
    visibility: 'private' | 'public';
    mediaType: MediaType;
  }> = [
    {
      key: 'private_photos',
      label: 'Account 1 — Private Photos',
      purpose: 'Authenticated delivery for Director private photography',
      visibility: 'private',
      mediaType: 'image',
    },
    {
      key: 'private_videos',
      label: 'Account 2 — Private Videos',
      purpose: 'Authenticated delivery for Director private video archive',
      visibility: 'private',
      mediaType: 'video',
    },
    {
      key: 'public_photos',
      label: 'Account 3 — Public Photos',
      purpose: 'Public CDN delivery for shared photography links',
      visibility: 'public',
      mediaType: 'image',
    },
    {
      key: 'public_videos',
      label: 'Account 4 — Public Videos',
      purpose: 'Public CDN delivery for shared video links',
      visibility: 'public',
      mediaType: 'video',
    },
  ];

  const byKey = new Map<string, DocumentData>();
  const docSnaps = await Promise.all(
    definitions.map((def) =>
      getDoc(doc(db, COLLECTIONS.cloudinaryAccounts, def.key)).catch(() => null)
    )
  );
  docSnaps.forEach((snap) => {
    if (snap && snap.exists()) {
      byKey.set(snap.id, snap.data());
    }
  });

  return definitions.map((def) => {
    const docData = byKey.get(def.key);
    const meta = CLOUDINARY_ACCOUNTS[def.key];

    const storageUsedBytes =
      typeof docData?.storageUsedBytes === 'number' ? docData.storageUsedBytes : null;
    const storageLimitBytes =
      typeof docData?.storageLimitBytes === 'number' && docData.storageLimitBytes > 0
        ? docData.storageLimitBytes
        : null;
    const availableStorageBytes =
      typeof docData?.availableStorageBytes === 'number'
        ? docData.availableStorageBytes
        : storageUsedBytes !== null && storageLimitBytes !== null
          ? Math.max(0, storageLimitBytes - storageUsedBytes)
          : null;

    return {
      key: def.key,
      label: def.label,
      purpose: def.purpose,
      visibility: def.visibility,
      mediaType: def.mediaType,
      accountEmail:
        typeof docData?.accountEmail === 'string' ? docData.accountEmail : meta.accountEmail,
      cloudName: typeof docData?.cloudName === 'string' ? docData.cloudName : meta.cloudName,
      apiKeyMasked:
        typeof docData?.apiKeyMasked === 'string' ? docData.apiKeyMasked : meta.apiKeyMasked,
      uploadPreset:
        typeof docData?.uploadPreset === 'string' ? docData.uploadPreset : meta.uploadPreset,
      configured: Boolean(docData?.configured),
      plan: typeof docData?.plan === 'string' ? docData.plan : null,
      storageUsedBytes,
      storageLimitBytes,
      availableStorageBytes,
      bandwidthUsedBytes:
        typeof docData?.bandwidthUsedBytes === 'number' ? docData.bandwidthUsedBytes : null,
      monthlyCreditsUsed:
        typeof docData?.monthlyCreditsUsed === 'number' ? docData.monthlyCreditsUsed : null,
      monthlyCreditsLimit:
        typeof docData?.monthlyCreditsLimit === 'number' ? docData.monthlyCreditsLimit : null,
      objectsCount: typeof docData?.objectsCount === 'number' ? docData.objectsCount : null,
      lastUpdated: docData?.lastUpdated ?? null,
      error: typeof docData?.error === 'string' ? docData.error : null,
    };
  });
}

export async function getOverviewData(): Promise<{
  metrics: OverviewMetrics;
  recentPrivateFolders: PrivateFolder[];
  recentPublicFolders: PublicFolder[];
  recentUploads: MediaItem[];
  recentSecurityEvents: SecurityEvent[];
}> {
  const [
    privateFolders,
    publicFolders,
    privateSummary,
    publicMedia,
    securityEvents,
  ] = await Promise.all([
    listPrivateFolders(),
    listPublicFolders(),
    fetchPrivateMediaSummary(),
    listPublicMedia(),
    listSecurityEvents(25),
  ]);

  const privatePhotosCount = privateSummary.privatePhotosCount;
  const privateVideosCount = privateSummary.privateVideosCount;
  const publicPhotosCount = publicMedia.filter((m) => m.type === 'image').length;
  const publicVideosCount = publicMedia.filter((m) => m.type === 'video').length;

  // Overview recent uploads shows public uploads only (private media metadata is never exposed without vault session)
  const recentUploads = [...publicMedia]
    .sort((a, b) => (toMillis(b.createdAt) ?? 0) - (toMillis(a.createdAt) ?? 0))
    .slice(0, 8);

  return {
    metrics: {
      privateFoldersCount: privateFolders.length,
      publicFoldersCount: publicFolders.length,
      privatePhotosCount,
      privateVideosCount,
      publicPhotosCount,
      publicVideosCount,
      totalFolders: privateFolders.length + publicFolders.length,
      totalPhotos: privatePhotosCount + publicPhotosCount,
      totalVideos: privateVideosCount + publicVideosCount,
      recentSecurityEventsCount: securityEvents.length,
      openThreatsCount: securityEvents.filter((e) => e.status === 'open').length,
    },
    recentPrivateFolders: privateFolders.slice(0, 4),
    recentPublicFolders: publicFolders.slice(0, 4),
    recentUploads,
    recentSecurityEvents: securityEvents.slice(0, 5),
  };
}
