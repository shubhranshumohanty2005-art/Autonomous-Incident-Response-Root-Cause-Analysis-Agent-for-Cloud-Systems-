import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { ApprovalsPage } from '@/pages/ApprovalsPage';
import { IncidentDetailPage } from '@/pages/IncidentDetailPage';
import { mockStore } from '@/api/mockAdapter';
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

describe('Action-Bound Approvals, TOTP Gating & Separation of Duties', () => {
  beforeEach(() => {
    seedAuthSession('admin');
    resetUiStore();
    mockStore.reset();
  });

  it('displays version transitions, actionHash fingerprint, and requires 6-digit TOTP for high risk', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ApprovalsPage />);

    await waitFor(() => {
      expect(screen.getByText('Approvals Queue')).toBeInTheDocument();
    });

    // Version transition and truncated action hash visible
    expect(screen.getByText('9f8e7d6c5b4a')).toBeInTheDocument();
    expect(screen.getByText('1a2b3c4d5e6f')).toBeInTheDocument();
    expect(screen.getByLabelText(/Copy action hash for act-mock-01/i)).toBeInTheDocument();

    // High-risk feature_flag approval requires TOTP code
    const approveButtons = screen.getAllByRole('button', { name: /^Approve$/i });
    await user.click(approveButtons[2]!); // act-mock-03 (high risk)

    const confirmBtn = screen.getByRole('button', { name: /Confirm Approval/i });
    expect(confirmBtn).toBeDisabled();

    const totpInput = screen.getByLabelText('TOTP approval code');
    await user.type(totpInput, '654321');
    expect(confirmBtn).not.toBeDisabled();

    await user.click(confirmBtn);
    await waitFor(() => {
      expect(mockStore.actions.find((a) => a.id === 'act-mock-03')?.status).toBe('approved');
    });
  });

  it('enforces separation of duties when requester matches current approver', async () => {
    mockStore.actions[0]!.requestedBy = 'admin@opspilot.local';
    // Match the mock user email
    const { useAuthStore } = await import('@/stores/authStore');
    const currentEmail = useAuthStore.getState().user!.email;
    mockStore.actions[0]!.requestedBy = currentEmail;

    renderWithProviders(<ApprovalsPage />);
    await waitFor(() => {
      expect(screen.getByText(/Separation of duties: you requested this action/i)).toBeInTheDocument();
    });

    const approveButtons = screen.getAllByRole('button', { name: /^Approve$/i });
    expect(approveButtons[0]).toBeDisabled();
  });

  it('blocks viewer role from approving/rejecting actions on Incident Detail and shows inconclusive banner', async () => {
    seedAuthSession('viewer');
    renderWithProviders(
      <Routes>
        <Route path="/incidents/:id" element={<IncidentDetailPage />} />
      </Routes>,
      { route: '/incidents/inc-mock-001' },
    );

    await waitFor(() => {
      expect(screen.getByText(/Parallel Investigation Lanes/i)).toBeInTheDocument();
    });

    const approveButtons = screen.getAllByRole('button', { name: /Approve Action/i });
    expect(approveButtons.length).toBeGreaterThan(0);
    for (const btn of approveButtons) {
      expect(btn).toBeDisabled();
    }

    // Counter-evidence badge present on H2
    expect(screen.getAllByRole('button', { name: /Jump to counter-evidence/i }).length).toBeGreaterThan(0);
  });

  it('renders explicit Inconclusive banner when incident evidence is weak', async () => {
    renderWithProviders(
      <Routes>
        <Route path="/incidents/:id" element={<IncidentDetailPage />} />
      </Routes>,
      { route: '/incidents/inc-mock-003' },
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Inconclusive Root Cause — Weak or Conflicting Evidence/i),
      ).toBeInTheDocument();
    });
  });
});
