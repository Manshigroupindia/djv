# Firebase Setup Guide — Deven Jha Vault

This document explains how to finalize the Firebase Console and environment configuration for **Deven Jha Vault** (`deven-jha-gallery`).

---

## 1. Locate the Director UID in Firebase Console

1. Open [Firebase Console](https://console.firebase.google.com/) and select project **`deven-jha-gallery`**.
2. In the left navigation, go to **Build → Authentication**.
3. Open the **Users** tab.
4. Locate the Director's manually created email/password user record.
5. Copy the exact **User UID** string (for example: `aBcDeFgHiJkLmNoPqRsTuVwXyZ12`).

---

## 2. Verify Authentication Settings

1. In **Authentication → Sign-in method**:
   - Confirm **Email/Password** is **Enabled**.
   - Keep **Email link (passwordless sign-in)** disabled unless intentionally needed later.
2. In **Authentication → Settings → User actions**:
   - Verify **Enable create (sign-up)** is disabled or restricted if you want to block all self-service registrations at the Firebase Identity level (recommended, since the frontend also has zero registration UI).
3. In **Authentication → Settings → Authorized domains**:
   - Add your Vercel production domain (e.g. `your-app.vercel.app` and custom domain if applicable).
   - Keep `localhost` enabled for local development.

---

## 3. Configure `.env` and Vercel Environment Variables

Copy `.env.example` to `.env` for local development, and add the same variables to **Vercel → Project → Settings → Environment Variables**:

```env
VITE_DIRECTOR_UID=PASTE_YOUR_EXACT_DIRECTOR_UID_HERE
```

Optional Phase 2 variables (leave blank during Phase 1):

```env
VITE_SECURITY_API_BASE_URL=
VITE_CLOUDINARY_PRIVATE_PHOTOS_CLOUD_NAME=
VITE_CLOUDINARY_PRIVATE_VIDEOS_CLOUD_NAME=
VITE_CLOUDINARY_PUBLIC_PHOTOS_CLOUD_NAME=
VITE_CLOUDINARY_PUBLIC_VIDEOS_CLOUD_NAME=
```

> **Security Reminder:** Never put Cloudinary `API_SECRET`, Firebase Admin service accounts, or biometric provider secrets into any `VITE_*` environment variable.

---

## 4. Enable Cloud Firestore

1. In Firebase Console, open **Build → Firestore Database**.
2. If not already initialized, click **Create database** in **Production mode** (do NOT start in test mode).
3. Choose your preferred Firestore region.
4. Deploy the security rules from `firestore.rules` following `FIRESTORE_RULES_SETUP.md`.
