import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { AppEnv } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';

export interface VerifiedFirebaseIdentity {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  photo: string | null;
}

/** Injectable verifier interface enabling deterministic unit tests without live Firebase. */
export interface FirebaseTokenVerifier {
  verifyIdToken(idToken: string): Promise<VerifiedFirebaseIdentity>;
}

export class FirebaseAdminVerifier implements FirebaseTokenVerifier {
  private app: App | null = null;

  constructor(
    private readonly env: Pick<
      AppEnv,
      'FIREBASE_PROJECT_ID' | 'FIREBASE_CLIENT_EMAIL' | 'FIREBASE_PRIVATE_KEY'
    >,
  ) {}

  private ensureApp(): App {
    if (this.app) return this.app;
    const existing = getApps()[0];
    if (existing) {
      this.app = existing;
      return existing;
    }
    if (
      !this.env.FIREBASE_PROJECT_ID ||
      !this.env.FIREBASE_CLIENT_EMAIL ||
      !this.env.FIREBASE_PRIVATE_KEY
    ) {
      throw Errors.badGateway(
        'Firebase Admin SDK credentials are not configured on the server',
        'FIREBASE_NOT_CONFIGURED',
      );
    }
    this.app = initializeApp({
      credential: cert({
        projectId: this.env.FIREBASE_PROJECT_ID,
        clientEmail: this.env.FIREBASE_CLIENT_EMAIL,
        privateKey: this.env.FIREBASE_PRIVATE_KEY,
      }),
    });
    return this.app;
  }

  public async verifyIdToken(idToken: string): Promise<VerifiedFirebaseIdentity> {
    const app = this.ensureApp();
    const decoded = await getAuth(app).verifyIdToken(idToken, true);
    if (!decoded.email) {
      throw Errors.unauthorized('Authentication failed', 'AUTH_FAILED');
    }
    return {
      uid: decoded.uid,
      email: decoded.email.toLowerCase(),
      emailVerified: Boolean(decoded.email_verified),
      name: decoded.name || decoded.email.split('@')[0] || 'OpsPilot User',
      photo: typeof decoded.picture === 'string' ? decoded.picture : null,
    };
  }
}
