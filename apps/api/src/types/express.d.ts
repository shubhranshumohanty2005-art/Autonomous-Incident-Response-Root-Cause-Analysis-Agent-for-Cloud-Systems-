import type { Role } from '@opspilot/shared';

export interface AuthenticatedContext {
  userId: string;
  orgId: string;
  firebaseUid: string;
  email: string;
  name: string;
  role: Role;
  sessionHash: string;
  csrfToken: string;
  trustedDevice: boolean;
  refreshFamilyId?: string;
}

export interface VerifiedApiKeyContext {
  id: string;
  orgId: string;
  name: string;
  prefix: string;
  scopes: Array<'ingest:alerts' | 'ingest:deploys' | 'ingest:events' | 'read:services'>;
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      rawBody?: Buffer;
      auth?: AuthenticatedContext;
      apiKey?: VerifiedApiKeyContext;
      ingestAuthMethod?: 'webhook_hmac' | 'api_key';
      sanitizedRemovedKeys?: number;
      validatedBody?: unknown;
      validatedQuery?: unknown;
      validatedParams?: unknown;
    }
  }
}

export {};
