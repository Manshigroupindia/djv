import type { Timestamp } from 'firebase/firestore';

export type MediaType = 'image' | 'video';
export type MediaVisibility = 'private' | 'public';

export type CloudinaryAccountKey =
  | 'private_photos'
  | 'private_videos'
  | 'public_photos'
  | 'public_videos';

export type FirestoreTimestamp = Timestamp | Date | null;

export interface DirectorProfile {
  uid: string;
  displayName: string;
  email: string;
  role: 'director';
  lastLoginAt: FirestoreTimestamp;
  createdAt: FirestoreTimestamp;
}

export interface SecuritySettings {
  biometricEnrolled: boolean;
  biometricProvider: string | null;
  pinConfigured: boolean;
  pinHashAlgorithm: string | null;
  requireCameraPermission: boolean;
  threatCaptureOnLockout: boolean;
  updatedAt: FirestoreTimestamp;
}

export interface PrivateFolder {
  id: string;
  name: string;
  createdAt: FirestoreTimestamp;
  updatedAt: FirestoreTimestamp;
  hasPin: boolean;
  lockUntil: FirestoreTimestamp;
  failedAttempts: number;
}

export interface PublicFolder {
  id: string;
  name: string;
  description?: string;
  createdAt: FirestoreTimestamp;
  updatedAt: FirestoreTimestamp;
}

export interface MediaItem {
  id: string;
  folderId: string | null;
  type: MediaType;
  visibility: MediaVisibility;
  originalName: string;
  resourceType: 'image' | 'video';
  cloudinaryPublicId: string;
  cloudinaryAccount: CloudinaryAccountKey;
  publicUrl?: string | null;
  createdAt: FirestoreTimestamp;
  fileSize: number;
  format: string;
  width?: number;
  height?: number;
  duration?: number;
}

export type SecurityEventType =
  | 'incorrect_pin'
  | 'incorrect_folder_pin'
  | 'folder_locked'
  | 'face_verification_failed'
  | 'camera_permission_denied'
  | 'camera_unavailable'
  | 'unauthorized_access_attempt';

export type SecurityEventStatus = 'open' | 'reviewed' | 'resolved';

export interface SecurityEvent {
  id: string;
  type: SecurityEventType;
  timestamp: FirestoreTimestamp;
  folderId: string | null;
  folderName: string | null;
  details: string;
  status: SecurityEventStatus;
  threatImageRef: string | null;
  cameraCaptured: boolean;
  userAgent: string | null;
}

export interface CloudinaryAccountStatus {
  key: CloudinaryAccountKey;
  label: string;
  purpose: string;
  visibility: MediaVisibility;
  mediaType: MediaType;
  accountEmail: string | null;
  cloudName: string | null;
  apiKeyMasked?: string | null;
  uploadPreset?: string | null;
  configured: boolean;
  plan?: string | null;
  storageUsedBytes: number | null;
  storageLimitBytes: number | null;
  availableStorageBytes?: number | null;
  bandwidthUsedBytes: number | null;
  monthlyCreditsUsed: number | null;
  monthlyCreditsLimit: number | null;
  objectsCount?: number | null;
  lastUpdated: FirestoreTimestamp | string | null;
  error?: string | null;
}

export interface ApplicationSettings {
  siteTitle: string;
  publicGalleryTitle: string;
  publicGalleryEnabled: boolean;
  updatedAt: FirestoreTimestamp;
}

export type CameraPermissionState =
  | 'idle'
  | 'requesting'
  | 'granted'
  | 'denied'
  | 'unavailable'
  | 'error';

export type ThemeMode = 'light' | 'dark' | 'system';

export interface PrivateVaultSessionState {
  pinVerified: boolean;
  faceVerified: boolean;
  cameraPermission: CameraPermissionState;
  unlockedFolderIds: string[];
}

export interface OverviewMetrics {
  privateFoldersCount: number;
  publicFoldersCount: number;
  privatePhotosCount: number;
  privateVideosCount: number;
  publicPhotosCount: number;
  publicVideosCount: number;
  totalFolders: number;
  totalPhotos: number;
  totalVideos: number;
  recentSecurityEventsCount: number;
  openThreatsCount: number;
}

export interface SharedPrivateFolder {
  id: string;
  name: string;
  hasPin: boolean;
  failedAttempts: number;
  lockUntilMs: number | null;
  mediaCount: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface SharedPrivateMediaItem {
  id: string;
  folderId: string | null;
  type: MediaType;
  visibility: 'shared_private';
  originalName: string;
  resourceType: MediaType;
  cloudinaryPublicId: string;
  cloudinaryAccount: 'shared_private_photos' | 'shared_private_videos';
  publicUrl: null;
  thumbnailUrl: string | null;
  createdAt: string | null;
  fileSize: number;
  format: string;
  width?: number;
  height?: number;
  duration?: number;
}

export interface SharedPrivateStatus {
  pinConfigured: boolean;
  locked: boolean;
  lockedUntilMs: number | null;
  remainingAttempts: number;
  cloudinary: {
    photosConfigured: boolean;
    videosConfigured: boolean;
    allConfigured: boolean;
  };
}

export interface SharedPrivateSecurityEvent {
  id: string;
  type: string;
  details: string;
  folderId: string | null;
  folderName: string | null;
  timestamp: string | null;
  userAgent: string | null;
}
