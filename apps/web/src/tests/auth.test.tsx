import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { LoginPage } from '@/pages/LoginPage';
import { OtpVerifyPage } from '@/pages/OtpVerifyPage';
import { useAuthStore } from '@/stores/authStore';
import { clearAuthSession, renderWithProviders, resetUiStore } from './testUtils';

vi.mock('@/lib/env', () => ({
  env: {
    apiBaseUrl: 'http://localhost:4010/api/v1',
    wsUrl: 'http://localhost:4010',
    useMocks: true,
    firebase: { apiKey: '', authDomain: '', projectId: '', appId: '' },
    isFirebaseConfigured: false,
  },
}));

describe('Auth: Login & 6-box Email OTP', () => {
  beforeEach(() => {
    clearAuthSession();
    resetUiStore();
  });

  it('renders Google Sign-In and clearly labelled [MOCK] buttons in mock mode', () => {
    renderWithProviders(<LoginPage />, { route: '/login' });
    expect(screen.getByRole('button', { name: /Sign in with Google/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /\[MOCK\] Continue to 6-digit Email OTP/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /\[MOCK\] Instant Sign-In/i })).toBeInTheDocument();
  });

  it('switches to Create account tab and validates name and password length', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LoginPage />, { route: '/login' });

    await user.click(screen.getByRole('tab', { name: /Create account/i }));
    expect(screen.getByRole('heading', { name: /Create your OpsPilot account/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sign up with Google/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Full name/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Full name/i), 'Alex Rivera');
    await user.type(screen.getByLabelText(/Work email/i), 'alex@example.com');
    await user.type(screen.getByLabelText(/Password/i), 'short');
    await user.click(screen.getByRole('button', { name: /Create account & send OTP/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/at least 8 characters/i);
  });

  it('supports pasting a 6-digit OTP code across all 6 boxes and verifying', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      otpChallenge: {
        challengeId: 'chal-paste-test',
        emailMasked: 'o***@opspilot.local',
        resendAfterSeconds: 60,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      },
    });

    renderWithProviders(
      <Routes>
        <Route path="/otp" element={<OtpVerifyPage />} />
        <Route path="/dashboard" element={<div>Dashboard Home</div>} />
      </Routes>,
      { route: '/otp' },
    );

    const firstBox = screen.getByLabelText('Digit 1');
    fireEvent.paste(firstBox, {
      clipboardData: { getData: () => '123456' },
    });

    for (let i = 1; i <= 6; i++) {
      expect(screen.getByLabelText(`Digit ${i}`)).toHaveValue(String(i));
    }

    await user.click(screen.getByLabelText(/Trust this device for 7 days/i));
    await user.click(screen.getByRole('button', { name: /Verify & Continue/i }));

    await waitFor(() => {
      expect(screen.getByText('Dashboard Home')).toBeInTheDocument();
    });
    expect(useAuthStore.getState().trustedDevice).toBe(true);
  });

  it('shows attempt error and locks out after 5 invalid OTP submissions', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      otpChallenge: {
        challengeId: 'chal-lockout-test',
        emailMasked: 'o***@opspilot.local',
        resendAfterSeconds: 60,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      },
    });

    renderWithProviders(<OtpVerifyPage />, { route: '/otp' });

    for (let attempt = 1; attempt <= 5; attempt++) {
      fireEvent.paste(screen.getByLabelText('Digit 1'), {
        clipboardData: { getData: () => '999999' },
      });
      await user.click(screen.getByRole('button', { name: /Verify & Continue/i }));
      if (attempt < 5) {
        await waitFor(() => {
          expect(screen.getByRole('alert')).toHaveTextContent(/remaining/i);
        });
      }
    }

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/locked/i);
    });
    expect(screen.getByLabelText('Digit 1')).toBeDisabled();
  });

  it('shows resend cooldown timer button disabled initially', () => {
    useAuthStore.setState({
      otpChallenge: {
        challengeId: 'chal-cooldown',
        emailMasked: 'o***@opspilot.local',
        resendAfterSeconds: 60,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      },
    });

    renderWithProviders(<OtpVerifyPage />, { route: '/otp' });
    const resendBtn = screen.getByRole('button', { name: /Resend in 60s/i });
    expect(resendBtn).toBeDisabled();
  });

  it('handles TOTP login challenge mode with 6-box paste and hides email resend & trust-device checkbox', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      otpChallenge: {
        challengeId: 'chal-totp-login',
        emailMasked: 'a***@opspilot.local',
        resendAfterSeconds: 0,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        method: 'totp',
      },
    });

    renderWithProviders(
      <Routes>
        <Route path="/otp" element={<OtpVerifyPage />} />
        <Route path="/dashboard" element={<div>OpsPilot Dashboard</div>} />
      </Routes>,
      { route: '/otp' },
    );

    expect(screen.getByRole('heading', { name: /Enter authenticator code/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resend/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Trust this device/i)).not.toBeInTheDocument();

    fireEvent.paste(screen.getByLabelText('Digit 1'), {
      clipboardData: { getData: () => '123456' },
    });
    await user.click(screen.getByRole('button', { name: /Verify & Continue/i }));

    await waitFor(() => {
      expect(screen.getByText('OpsPilot Dashboard')).toBeInTheDocument();
    });
    expect(useAuthStore.getState().user?.totpEnabled).toBe(true);
  });

  it('allows switching to a single-use recovery code during TOTP login', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      otpChallenge: {
        challengeId: 'chal-totp-recovery',
        emailMasked: 'a***@opspilot.local',
        resendAfterSeconds: 0,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        method: 'totp',
      },
    });

    renderWithProviders(
      <Routes>
        <Route path="/otp" element={<OtpVerifyPage />} />
        <Route path="/dashboard" element={<div>OpsPilot Dashboard</div>} />
      </Routes>,
      { route: '/otp' },
    );

    await user.click(screen.getByRole('button', { name: /Use a recovery code/i }));
    await user.type(screen.getByLabelText(/Recovery code/i), 'OPSP-1A2B-3C4D');
    await user.click(screen.getByRole('button', { name: /Verify & Continue/i }));

    await waitFor(() => {
      expect(screen.getByText('OpsPilot Dashboard')).toBeInTheDocument();
    });
  });
});
