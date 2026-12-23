import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SettingsPage } from '@/pages/SettingsPage';
import { useAuthStore } from '@/stores/authStore';
import { renderWithProviders, resetUiStore, seedAuthSession } from './testUtils';

vi.mock('@/lib/env', () => ({
  env: {
    apiBaseUrl: 'http://localhost:4010/api/v1',
    wsUrl: 'http://localhost:4010',
    useMocks: true,
    firebase: { apiKey: '', authDomain: '', projectId: '', appId: '' },
    isFirebaseConfigured: false,
  },
}));

describe('Settings: TOTP Setup, One-Time Recovery Codes & Audit Chain Verify', () => {
  beforeEach(() => {
    seedAuthSession('admin');
    useAuthStore.getState().setTotpEnabled(false);
    resetUiStore();
  });

  it('shows otpauth URI once, confirms 6-digit code, displays 10 recovery codes once, and clears on dismiss', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SettingsPage />);

    expect(screen.getByText(/TOTP Authenticator App/i)).toBeInTheDocument();
    expect(screen.getByText(/Not Configured/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Enable TOTP Authenticator/i }));

    await waitFor(() => {
      expect(screen.getByTestId('totp-otpauth-uri')).toHaveTextContent(/^otpauth:\/\/totp\//);
    });
    expect(screen.getByTestId('totp-manual-key')).toHaveTextContent('JBSWY3DPEHPK3PXP4K7M2Q9R');

    const confirmBtn = screen.getByRole('button', { name: /Confirm & Enable/i });
    expect(confirmBtn).toBeDisabled();

    await user.type(screen.getByLabelText('Confirm TOTP 6-digit code'), '123456');
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByTestId('totp-recovery-codes')).toBeInTheDocument();
    });
    const codeEls = screen.getByTestId('totp-recovery-codes').querySelectorAll('code');
    expect(codeEls).toHaveLength(10);
    expect(useAuthStore.getState().user?.totpEnabled).toBe(true);

    // Dismissing clears one-time recovery codes from DOM
    await user.click(screen.getByRole('button', { name: /I Have Saved My Recovery Codes/i }));
    expect(screen.queryByTestId('totp-recovery-codes')).not.toBeInTheDocument();
    expect(screen.getByText(/TOTP Enabled/i)).toBeInTheDocument();
  });

  it('verifies hash-chained audit log integrity for admin', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SettingsPage />);

    await user.click(screen.getByRole('tab', { name: /Audit Log/i }));
    await waitFor(() => {
      expect(screen.getByText(/SHA-256 Hash-Chained/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Verify Hash Chain/i }));
    await waitFor(() => {
      expect(screen.getByText(/Chain intact — verified/i)).toBeInTheDocument();
    });
  });
});
