# Firestore Security Rules Deployment Guide

The file [`firestore.rules`](./firestore.rules) contains the audited, fail-closed Firestore Security Rules for **Deven Jha Vault**.

---

## 1. Verify the Configured Director UID

Open `firestore.rules` and confirm lines 11–13 match Director Deven Jha's exact **User UID** from **Firebase Console → Authentication → Users**:

```javascript
function directorUid() {
  return 'dFWeyJcbRVg2tEj5QrumZUBdgL82';
}
```

`isDirectorConfigured()` fails closed if a placeholder value were ever used, ensuring only `dFWeyJcbRVg2tEj5QrumZUBdgL82` is authorized as Director.

---

## 2. Paste Rules into Firebase Console

1. Open [Firebase Console](https://console.firebase.google.com/) and select **`deven-jha-gallery`**.
2. Go to **Build → Firestore Database**.
3. Click the **Rules** tab at the top.
4. Select all existing rules and replace them with the entire contents of your updated `firestore.rules`.
5. Click **Publish**.

---

## 3. Audited Collection Rules Summary

| Collection | Read Access | Write Access | Security Controls |
| --- | --- | --- | --- |
| `director/{uid}` | Director UID only | Director UID only (`create`/`update`) | Strict `keys().hasOnly(...)`, `role == 'director'`, server timestamps, delete denied. |
| `securitySettings/vaultSecurity` | Director UID only | Director UID (`requireCameraPermission`, `threatCaptureOnLockout`, `updatedAt` only) | Single doc ID. Cannot modify `pinConfigured`, `biometricEnrolled`, `biometricProvider`, or `pinHashAlgorithm`. |
| `privateFolders/{folderId}` | Director UID only | Director UID (unlocked folders only) | Client create requires `hasPin == false`, `lockUntil == null`, `failedAttempts == 0`. Rename/delete blocked while locked (`lockUntil > request.time`). |
| `folderSecrets/*` | Denied (`false`) | Denied (`false`) | Salted `scrypt` PIN hashes accessed only by Firebase Admin SDK. |
| `biometricTemplates/*` | Denied (`false`) | Denied (`false`) | Biometric template references accessed only by Firebase Admin SDK. |
| `privateMedia/{mediaId}` | Denied (`false`) | Denied (`false`) | **Zero direct browser reads or writes.** Routed strictly through `/api/private/media`, `/api/cloudinary/register`, `/api/cloudinary/private-access`, and `/api/cloudinary/delete` after verifying Firebase ID Token + Director UID + PIN + biometric `X-Vault-Session` token. |
| `publicFolders/{folderId}` | Public (`true`) | Director UID only | Strict allowlist (`name`, `description`, `createdAt`, `updatedAt`). PIN/lock fields forbidden. |
| `publicMedia/{mediaId}` | Public when `visibility == 'public'` & public account | Denied (`false`) | Public share links work without login; writes/deletes go strictly through server endpoints after Cloudinary verification. |
| `securityEvents/{eventId}` | Director UID only | `update` (`status` only) & `delete` by Director UID | `create` denied from browser (`allow create: if false;`) to prevent client fabrication of security events or threat image refs. |
| `cloudinaryAccounts/{accountKey}` | Director UID only (4 account keys, no `apiSecret`) | Denied (`false`) | Telemetry written only by server Admin SDK usage sync. |
| `applicationSettings/general` | Director UID only | Director UID only | Single doc ID with strict allowlist (`siteTitle`, `publicGalleryTitle`, `publicGalleryEnabled`, `updatedAt`). |

---

## 4. Required Composite Indexes

When querying `privateMedia` (server-side) or `publicMedia` filtered by `folderId` and ordered by `createdAt desc`, create the composite indexes when prompted by Firestore:

1. Collection `privateMedia`: `folderId` (Ascending) + `createdAt` (Descending)
2. Collection `publicMedia`: `folderId` (Ascending) + `createdAt` (Descending)

---

## 5. Server-Side Vault Authorization Architecture

Firestore Rules cannot independently verify face recognition, liveness detection, or salted `scrypt` PIN hashes. Those protections are enforced by the backend endpoints using Firebase Admin SDK and HMAC-signed session tokens (`VAULT_SESSION_SECRET`):

- `POST /api/security/pin`: Sets, verifies, changes, and recovers the 4-digit Vault PIN (`scrypt` + `timingSafeEqual`), issuing `X-Pin-Token` and bumping `vaultSessionEpoch` on changes.
- `POST /api/security/biometric`: Enrolls, challenges, verifies, and resets AES-256-GCM encrypted browser-side 128-D face descriptors (`face-api.js` + MediaPipe Face Landmarker challenges) without storing raw camera images or calling external biometric APIs, issuing `X-Vault-Session` after verifying `X-Pin-Token` and calibrated distance thresholds.
- `POST /api/security/folder-pin`: Sets folder PINs in `folderSecrets` and atomically enforces the 3-attempt limit + 5-minute `lockUntil` cooldown in Firestore.
- `GET /api/private/media`: Requires Firebase ID Token + Director UID + `X-Vault-Session` + unlocked folder (`X-Folder-Token` if PIN-protected).
- `POST /api/security/threat-capture`: Stores captured threat images strictly in Account 1 (`private_photos`, `type: 'authenticated'`) and logs `securityEvents`.
- `POST /api/security/events`: Allows the authenticated browser to report only `camera_permission_denied` / `camera_unavailable`.
