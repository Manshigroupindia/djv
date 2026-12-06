import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyCuiV28xM9b0NrN0eUDtfsSiMdI9c4AOPQ',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'deven-jha-gallery.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'deven-jha-gallery',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'deven-jha-gallery.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '137632868501',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:137632868501:web:9a031992fb4037b87b139c',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || 'G-QW4P166RRZ',
};

export const DIRECTOR_UID: string = (import.meta.env.VITE_DIRECTOR_UID || '').trim();

export const SECURITY_API_BASE_URL: string = (
  import.meta.env.VITE_SECURITY_API_BASE_URL || ''
).trim();

const app: FirebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth: Auth = getAuth(app);
const db: Firestore = getFirestore(app);

export { app, auth, db, firebaseConfig };
