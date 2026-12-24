import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type Auth,
} from 'firebase/auth';
import { env } from './env';

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;

function formatFirebaseError(err: unknown, fallback: string): Error {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return new Error(
        'Email/Password sign-in is not enabled yet in Firebase Console. Enable Authentication → Sign-in method → Email/Password, or use Google Sign-In.',
      );
    case 'auth/email-already-in-use':
      return new Error('An account with this email already exists. Switch to Sign in instead.');
    case 'auth/weak-password':
      return new Error('Password is too weak. Use at least 8 characters.');
    case 'auth/invalid-email':
      return new Error('Please enter a valid email address.');
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return new Error('Invalid email or password.');
    case 'auth/popup-closed-by-user':
      return new Error('Google Sign-In popup was closed before completing.');
    case 'auth/popup-blocked': {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'this site';
      return new Error(`Browser blocked the sign-in popup. Allow popups for ${origin} and retry.`);
    }
    case 'auth/unauthorized-domain': {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      return new Error(
        `Domain "${host}" is not authorized in Firebase Auth. Open http://localhost:5173/login (or add "${host}" in Firebase Console → Authentication → Settings → Authorized domains).`,
      );
    }
    default:
      return err instanceof Error ? err : new Error(fallback);
  }
}

/**
 * Returns a Firebase Auth instance only when all VITE_FIREBASE_* env vars are configured.
 * Zero hardcoded keys or secrets; gracefully returns null in dev/mock mode.
 */
export function getFirebaseAuth(): Auth | null {
  if (!env.isFirebaseConfigured) return null;
  if (cachedAuth) return cachedAuth;

  cachedApp =
    getApps()[0] ??
    initializeApp({
      apiKey: env.firebase.apiKey,
      authDomain: env.firebase.authDomain,
      projectId: env.firebase.projectId,
      appId: env.firebase.appId,
    });
  cachedAuth = getAuth(cachedApp);
  return cachedAuth;
}

function requireFirebaseAuth(): Auth {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error(
      'Firebase Auth is not configured. Set VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, and VITE_FIREBASE_APP_ID, or enable VITE_USE_MOCKS=true for local UI development.',
    );
  }
  return auth;
}

export async function signInWithGooglePopup(): Promise<string> {
  const auth = requireFirebaseAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const result = await signInWithPopup(auth, provider);
    return result.user.getIdToken();
  } catch (err) {
    throw formatFirebaseError(err, 'Unable to complete Google Sign-In. Please retry.');
  }
}

export async function signUpWithEmailPassword(params: {
  name: string;
  email: string;
  password: string;
}): Promise<string> {
  const auth = requireFirebaseAuth();
  try {
    const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
    const trimmedName = params.name.trim();
    if (trimmedName) {
      await updateProfile(cred.user, { displayName: trimmedName });
      await cred.user.getIdToken(true);
    }
    return cred.user.getIdToken(true);
  } catch (err) {
    throw formatFirebaseError(err, 'Unable to create account. Please retry.');
  }
}

export async function signInWithEmailPassword(params: {
  email: string;
  password: string;
}): Promise<string> {
  const auth = requireFirebaseAuth();
  try {
    const cred = await signInWithEmailAndPassword(auth, params.email.trim(), params.password);
    return cred.user.getIdToken();
  } catch (err) {
    throw formatFirebaseError(err, 'Unable to sign in. Please retry.');
  }
}

export async function signOutFirebase(): Promise<void> {
  const auth = getFirebaseAuth();
  if (!auth) return;
  try {
    await signOut(auth);
  } catch {
    // Ignore client sign-out errors if no active Firebase session exists.
  }
}
