/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET?: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  readonly VITE_FIREBASE_MEASUREMENT_ID?: string;
  readonly VITE_DIRECTOR_UID?: string;
  readonly VITE_SECURITY_API_BASE_URL?: string;
  readonly VITE_CLOUDINARY_PRIVATE_PHOTOS_CLOUD_NAME?: string;
  readonly VITE_CLOUDINARY_PRIVATE_VIDEOS_CLOUD_NAME?: string;
  readonly VITE_CLOUDINARY_PUBLIC_PHOTOS_CLOUD_NAME?: string;
  readonly VITE_CLOUDINARY_PUBLIC_VIDEOS_CLOUD_NAME?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
