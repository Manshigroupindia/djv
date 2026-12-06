import {
  browserLocalPersistence,
  browserSessionPersistence,
  onAuthStateChanged,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import { FirebaseError } from 'firebase/app';
import { auth, DIRECTOR_UID } from './firebase';

export interface SignInResult {
  user: User;
}

export function isAuthorizedDirector(user: User | null): boolean {
  if (!user || DIRECTOR_UID.length === 0) return false;
  return user.uid === DIRECTOR_UID;
}

export function mapAuthErrorMessage(error: unknown): string {
  if (error instanceof FirebaseError) {
    switch (error.code) {
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
      case 'auth/user-not-found':
        return 'Invalid email or password. Access denied.';
      case 'auth/invalid-email':
        return 'Please enter a valid email address.';
      case 'auth/user-disabled':
        return 'This Director account has been disabled in Firebase Authentication.';
      case 'auth/too-many-requests':
        return 'Too many failed attempts. Please wait before trying again.';
      case 'auth/network-request-failed':
        return 'Network error while reaching Firebase Authentication.';
      case 'auth/operation-not-allowed':
        return 'Email/password sign-in is not enabled in Firebase Console.';
      default:
        return 'Authentication failed. Verify your credentials and try again.';
    }
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'An unexpected authentication error occurred.';
}

export async function signInDirector(
  email: string,
  password: string,
  rememberSession: boolean
): Promise<SignInResult> {
  if (DIRECTOR_UID.length === 0) {
    throw new Error(
      'VITE_DIRECTOR_UID is not configured. Set the exact Director UID in environment variables before signing in.'
    );
  }

  const persistence = rememberSession ? browserLocalPersistence : browserSessionPersistence;
  await setPersistence(auth, persistence);

  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);

  if (credential.user.uid !== DIRECTOR_UID) {
    await signOut(auth);
    throw new Error('This account is not authorized as the Director for Deven Jha Vault.');
  }

  return { user: credential.user };
}

export async function signOutDirector(): Promise<void> {
  await signOut(auth);
}

export async function requestDirectorPasswordReset(email: string): Promise<void> {
  const trimmed = email.trim();
  if (!trimmed) {
    throw new Error('Enter your Director email address first to receive a password reset link.');
  }
  await sendPasswordResetEmail(auth, trimmed);
}

export function subscribeToAuthState(callback: (user: User | null) => void): Unsubscribe {
  return onAuthStateChanged(auth, callback);
}
