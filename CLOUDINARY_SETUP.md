# Cloudinary Integration Setup Guide — Deven Jha Vault

This guide documents how to complete server-side credentials and Cloudinary Console settings for all four isolated Cloudinary accounts used by **Deven Jha Vault**.

> **Security Rule:** Never paste any Cloudinary `API_SECRET` or Firebase Admin private key into `VITE_*` variables or any file under `src/`. Secrets belong strictly in server-side environment variables (`.env` locally, Vercel Project Environment Variables in production).

---

## 1. Account Mapping Overview

| Account | Purpose | Email | Cloud Name | API Key | Upload Preset | Delivery Type |
| --- | --- | --- | --- | --- | --- | --- |
| Account 1 | Private Photos | `vault1@devenjha.in` | `iku4wrcd` | `422625384764562` | `djg-private-photos` | `authenticated` |
| Account 2 | Private Videos | `vault2@devenjha.in` | `s6eifu4g` | `931371153746479` | `djg-private-video` | `authenticated` |
| Account 3 | Public Photos | `vault3@devenjha.in` | `lcmaowyc` | `543253218176517` | `djp-public-photos` | `upload` (public) |
| Account 4 | Public Videos | `vault4@devenjha.in` | `b14r1eqj` | `348455288913743` | `djp-public-videos` | `upload` (public) |

---

## 2. Locate Each Account's API Secret

Repeat these steps separately for each of the four Cloudinary accounts (`vault1@devenjha.in` through `vault4@devenjha.in`):

1. Sign in to [Cloudinary Console](https://console.cloudinary.com/) with the account email.
2. Open **Settings (gear icon) → Access Keys** (or the **API Keys** section on the Programmable Media Dashboard).
3. Verify the **Cloud Name** and **API Key** match the table above.
4. Click the eye/reveal icon next to **API Secret** (re-authenticate if prompted) and copy the secret value.

---

## 3. Configure Upload Presets & Authenticated Delivery

### A. Private Accounts (`iku4wrcd` and `s6eifu4g`)

Private photos and videos **must never** use unsigned uploads or public delivery.

1. In Cloudinary Console for **`iku4wrcd`** (`vault1@devenjha.in`):
   - Go to **Settings → Upload → Upload presets**.
   - Edit **`djg-private-photos`**:
     - **Signing Mode:** **Signed** (CRITICAL: change from Unsigned to Signed).
     - **Delivery Type:** **Authenticated** (or leave default so the backend's signed `type: "authenticated"` parameter is enforced).
     - **Access Mode:** **Authenticated**.
   - Click **Save**.

2. In Cloudinary Console for **`s6eifu4g`** (`vault2@devenjha.in`):
   - Go to **Settings → Upload → Upload presets**.
   - Edit **`djg-private-video`**:
     - **Signing Mode:** **Signed**.
     - **Delivery Type:** **Authenticated**.
     - **Access Mode:** **Authenticated**.
   - Click **Save**.

### B. Private Account Security Settings (`iku4wrcd` and `s6eifu4g`)

1. Open **Settings → Security** in both private accounts.
2. Enable **Strict Transformations** so unsigned transformation URLs cannot bypass access control.
3. Under **Restricted media types**, ensure **Authenticated** delivery is strictly signed and never open to unauthenticated requests.

### C. Public Accounts (`lcmaowyc` and `b14r1eqj`)

1. In **`lcmaowyc`** (`vault3@devenjha.in`), verify preset **`djp-public-photos`**:
   - **Signing Mode:** **Signed** (recommended; our backend signs all uploads with `upload-signature`).
   - **Delivery Type:** **Upload** (public CDN delivery for `/share/*` links).
2. In **`b14r1eqj`** (`vault4@devenjha.in`), verify preset **`djp-public-videos`**:
   - **Signing Mode:** **Signed** (recommended).
   - **Delivery Type:** **Upload** (public CDN delivery).

---

## 4. Configure Local Environment Variables

1. Copy `.env.example` to `.env.local` (ignored by `.gitignore`):
   ```bash
   cp .env.example .env.local
   ```
2. Fill in the four Cloudinary secrets:
   ```env
   PRIVATE_PHOTOS_API_SECRET=<secret-for-iku4wrcd>
   PRIVATE_VIDEOS_API_SECRET=<secret-for-s6eifu4g>
   PUBLIC_PHOTOS_API_SECRET=<secret-for-lcmaowyc>
   PUBLIC_VIDEOS_API_SECRET=<secret-for-b14r1eqj>
   ```
3. Fill in Firebase Admin SDK credentials for the local/Vercel backend:
   - `DIRECTOR_UID` and `VITE_DIRECTOR_UID` (Director UID from Firebase Authentication).
   - Either `FIREBASE_SERVICE_ACCOUNT_JSON` (minified JSON string from Firebase Console → Project Settings → Service Accounts → Generate new private key) OR `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`.
4. Start the complete local app + `/api/*` serverless backend:
   ```bash
   npm run dev
   ```
   *(Vite's `localVercelApiPlugin` executes `api/**/*.ts` locally on `http://localhost:5173/api/*` using `.env.local` without exposing server secrets to the browser. Alternatively, `npx vercel dev` runs the Vercel CLI runtime.)*

---

## 5. Configure Environment Variables in Vercel

1. Open your project in the **Vercel Dashboard → Settings → Environment Variables**.
2. Add all variables from `.env.example` for **Production** and **Preview**:
   - **Frontend (`VITE_*`)**:
     - `VITE_DIRECTOR_UID`
     - `VITE_CLOUDINARY_PRIVATE_PHOTOS_CLOUD_NAME=iku4wrcd`
     - `VITE_CLOUDINARY_PRIVATE_VIDEOS_CLOUD_NAME=s6eifu4g`
     - `VITE_CLOUDINARY_PUBLIC_PHOTOS_CLOUD_NAME=lcmaowyc`
     - `VITE_CLOUDINARY_PUBLIC_VIDEOS_CLOUD_NAME=b14r1eqj`
     - Leave `VITE_SECURITY_API_BASE_URL` empty so same-origin `/api/cloudinary/*` is used.
   - **Server-Only (do NOT prefix with `VITE_`)**:
     - `DIRECTOR_UID`
     - `VAULT_SESSION_SECRET`
     - `FIREBASE_SERVICE_ACCOUNT_JSON` (or `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`)
     - `PRIVATE_PHOTOS_CLOUD_NAME`, `PRIVATE_PHOTOS_API_KEY`, `PRIVATE_PHOTOS_API_SECRET`, `PRIVATE_PHOTOS_UPLOAD_PRESET`
     - `PRIVATE_VIDEOS_CLOUD_NAME`, `PRIVATE_VIDEOS_API_KEY`, `PRIVATE_VIDEOS_API_SECRET`, `PRIVATE_VIDEOS_UPLOAD_PRESET`
     - `PUBLIC_PHOTOS_CLOUD_NAME`, `PUBLIC_PHOTOS_API_KEY`, `PUBLIC_PHOTOS_API_SECRET`, `PUBLIC_PHOTOS_UPLOAD_PRESET`
     - `PUBLIC_VIDEOS_CLOUD_NAME`, `PUBLIC_VIDEOS_API_KEY`, `PUBLIC_VIDEOS_API_SECRET`, `PUBLIC_VIDEOS_UPLOAD_PRESET`
3. Redeploy the Vercel project so the updated environment variables take effect.

---

## 6. Verify Health & Storage Usage

1. Visit `https://<your-domain>/api/cloudinary/health`:
   - Confirm `firebaseAdminConfigured: true`, `directorUidConfigured: true`, and `allAccountsConfigured: true`.
   - Confirm each of the 4 accounts reports `hasApiSecret: true`.
2. Sign in as the Director and open **Storage Details** (`/storage`):
   - Verify all 4 cards (`Private Photos`, `Private Videos`, `Public Photos`, `Public Videos`) show `Connected`, their account email, masked API key, Cloud Name, and live Admin API metrics.

---

## 7. Test Uploads, Previews, Downloads, and Deletion

1. **Private Photo (`iku4wrcd`)**:
   - Open **Private → Create/Open a Folder → Upload Private Media** and upload a `.jpg`/`.png`/`.webp`.
   - Verify it uploads directly to `iku4wrcd` under `djv/private/<folderId>/` with `type: authenticated`.
   - Verify `privateMedia` document in Firestore has **no** `publicUrl`.
   - Open preview: verify `/api/cloudinary/private-access` returns a short-lived signed URL (`120s` TTL).
   - Verify an unauthenticated request to `/api/cloudinary/private-access` returns `401 Unauthorized`.
2. **Private Video (`s6eifu4g`)**:
   - Upload an `.mp4`/`.mov` inside a Private Folder and confirm playback via short-lived signed URL.
3. **Public Photo (`lcmaowyc`) & Public Video (`b14r1eqj`)**:
   - Upload to **Public Gallery**, copy the share link (`/share/media/:id` or `/share/folder/:id`), and open it in an **incognito window without logging in**.
4. **Deletion**:
   - Delete a test item from Private Vault and Public Gallery; confirm both the asset in Cloudinary Console and the document in Firestore (`privateMedia` / `publicMedia`) are removed.
