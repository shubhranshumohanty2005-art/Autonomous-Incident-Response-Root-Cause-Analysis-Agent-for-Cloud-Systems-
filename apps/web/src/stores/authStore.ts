import { create } from 'zustand';
import type { Organization, Role, User } from '@opspilot/shared';
import { hasRequiredRole } from '@/lib/severity';
import { disconnectSocket } from '@/lib/socket';

export interface OtpChallenge {
  challengeId: string;
  emailMasked: string;
  resendAfterSeconds: number;
  expiresAt: string;
  method?: 'otp' | 'totp';
}

interface AuthState {
  user: User | null;
  organization: Pick<Organization, 'id' | 'name' | 'slug' | 'allowCloudLlm' | 'killSwitchEnabled'> | null;
  csrfToken: string | null;
  trustedDevice: boolean;
  isInitialized: boolean;
  otpChallenge: OtpChallenge | null;
  setSession: (payload: {
    user: User;
    csrfToken: string;
    trustedDevice: boolean;
    organization?: Pick<Organization, 'id' | 'name' | 'slug' | 'allowCloudLlm' | 'killSwitchEnabled'> | null;
  }) => void;
  setOrganization: (
    org: Pick<Organization, 'id' | 'name' | 'slug' | 'allowCloudLlm' | 'killSwitchEnabled'> | null,
  ) => void;
  setTotpEnabled: (enabled: boolean) => void;
  clearSession: () => void;
  setInitialized: (initialized: boolean) => void;
  setOtpChallenge: (challenge: OtpChallenge | null) => void;
  hasRole: (required: Role) => boolean;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  organization: null,
  csrfToken: null,
  trustedDevice: false,
  isInitialized: false,
  otpChallenge: null,

  setSession: ({ user, csrfToken, trustedDevice, organization }) =>
    set({
      user,
      organization: organization ?? get().organization,
      csrfToken,
      trustedDevice,
      isInitialized: true,
      otpChallenge: null,
    }),

  setOrganization: (organization) => set({ organization }),

  setTotpEnabled: (enabled) =>
    set((s) => (s.user ? { user: { ...s.user, totpEnabled: enabled } } : s)),

  clearSession: () => {
    // Always tear down live Socket.IO connections immediately on logout / session clear
    disconnectSocket();
    set({
      user: null,
      organization: null,
      csrfToken: null,
      trustedDevice: false,
      isInitialized: true,
      otpChallenge: null,
    });
  },

  setInitialized: (isInitialized) => set({ isInitialized }),

  setOtpChallenge: (otpChallenge) => set({ otpChallenge }),

  hasRole: (required) => hasRequiredRole(get().user?.role, required),
}));
