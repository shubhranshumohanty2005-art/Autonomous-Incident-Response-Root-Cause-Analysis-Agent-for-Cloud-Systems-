import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, type Auth } from 'firebase/auth';
import { env } from './env';

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;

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

export async function signInWithGooglePopup(): Promise<string> {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error(
      'Firebase Auth is not configured. Set VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, and VITE_FIREBASE_APP_ID, or enable VITE_USE_MOCKS=true for local UI development.',
    );
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  return result.user.getIdToken();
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
