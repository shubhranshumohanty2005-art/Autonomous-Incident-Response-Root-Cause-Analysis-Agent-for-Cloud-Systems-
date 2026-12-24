export interface AppEnv {
  apiBaseUrl: string;
  wsUrl: string;
  useMocks: boolean;
  firebase: {
    apiKey: string;
    authDomain: string;
    projectId: string;
    appId: string;
  };
  isFirebaseConfigured: boolean;
}

function readBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return value.toLowerCase() === 'true' || value === '1';
}

export function getEnv(): AppEnv {
  const isProdBuild = Boolean(import.meta.env.PROD) && import.meta.env.MODE !== 'test';
  const defaultApiBase = isProdBuild ? '/api/v1' : 'http://localhost:4010/api/v1';
  const defaultWsUrl = isProdBuild
    ? typeof window !== 'undefined'
      ? window.location.origin
      : ''
    : 'http://localhost:4010';

  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim() || defaultApiBase;
  const wsUrl = import.meta.env.VITE_WS_URL?.trim() || defaultWsUrl;
  // Mocks are strictly forbidden in production builds even if VITE_USE_MOCKS is accidentally set.
  const useMocks = !isProdBuild && readBool(import.meta.env.VITE_USE_MOCKS, false);

  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim() ?? '';
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() ?? '';
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim() ?? '';
  const appId = import.meta.env.VITE_FIREBASE_APP_ID?.trim() ?? '';

  return {
    apiBaseUrl,
    wsUrl,
    useMocks,
    firebase: {
      apiKey,
      authDomain,
      projectId,
      appId,
    },
    isFirebaseConfigured: Boolean(apiKey && authDomain && projectId && appId),
  };
}

export const env: AppEnv = getEnv();
