import { create } from 'zustand';
import type { Role, User } from '@opspilot/shared';
import { hasRequiredRole } from '@/lib/severity';

export interface OtpChallenge {
  challengeId: string;
  emailMasked: string;
  resendAfterSeconds: number;
  expiresAt: string;
}

interface AuthState {
  user: User | null;
  csrfToken: string | null;
  trustedDevice: boolean;
  isInitialized: boolean;
  otpChallenge: OtpChallenge | null;
  setSession: (payload: { user: User; csrfToken: string; trustedDevice: boolean }) => void;
  clearSession: () => void;
  setInitialized: (initialized: boolean) => void;
  setOtpChallenge: (challenge: OtpChallenge | null) => void;
  hasRole: (required: Role) => boolean;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  csrfToken: null,
  trustedDevice: false,
  isInitialized: false,
  otpChallenge: null,

  setSession: ({ user, csrfToken, trustedDevice }) =>
    set({
      user,
      csrfToken,
      trustedDevice,
      isInitialized: true,
      otpChallenge: null,
    }),

  clearSession: () =>
    set({
      user: null,
      csrfToken: null,
      trustedDevice: false,
      isInitialized: true,
      otpChallenge: null,
    }),

  setInitialized: (isInitialized) => set({ isInitialized }),

  setOtpChallenge: (otpChallenge) => set({ otpChallenge }),

  hasRole: (required) => hasRequiredRole(get().user?.role, required),
}));
