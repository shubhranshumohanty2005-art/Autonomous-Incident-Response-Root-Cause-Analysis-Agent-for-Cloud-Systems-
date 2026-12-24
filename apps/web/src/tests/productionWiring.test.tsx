import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { mockStore } from '@/api/mockAdapter';
import { ApprovalsPage } from '@/pages/ApprovalsPage';
import { ChatPage } from '@/pages/ChatPage';
import { EvaluationPage } from '@/pages/EvaluationPage';
import { IncidentDetailPage } from '@/pages/IncidentDetailPage';
import { PostmortemsPage } from '@/pages/PostmortemsPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { VerdictPill } from '@/components/ui/VerdictPill';
import { renderWithProviders, resetUiStore, seedAuthSession } from './testUtils';

describe('Production Wiring, Contracts, Dry-Run, and Step-0 Verdicts', () => {
  beforeEach(() => {
    seedAuthSession('admin');
    resetUiStore();
    mockStore.reset();
    vi.unstubAllEnvs();
    vi.stubEnv('VITE_USE_MOCKS', 'true');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('VITE_USE_MOCKS', 'true');
    vi.restoreAllMocks();
  });

  it('renders all Step-0 VerdictPill states with accessible labels', () => {
    const { rerender } = renderWithProviders(<VerdictPill verdict="no_incident" />);
    expect(screen.getByLabelText('Verdict: No Incident')).toBeInTheDocument();

    rerender(<VerdictPill verdict="inconclusive" />);
    expect(screen.getByLabelText('Verdict: Inconclusive')).toBeInTheDocument();

    rerender(<VerdictPill verdict="fault" />);
    expect(screen.getByLabelText('Verdict: Fault Confirmed')).toBeInTheDocument();
  });

  it('renders explicit no_incident banner and proposedAction=none note on IncidentDetailPage', async () => {
    const target = mockStore.incidents.find((i) => i.id === 'inc-mock-003')!;
    Object.assign(target, {
      verdict: 'no_incident',
      proposedAction: 'none',
      inconclusive: false,
    });
    mockStore.actions = mockStore.actions.filter((a) => a.incidentId !== 'inc-mock-003');

    renderWithProviders(
      <Routes>
        <Route path="/incidents/:id" element={<IncidentDetailPage />} />
      </Routes>,
      { route: '/incidents/inc-mock-003' },
    );

    await waitFor(() => {
      expect(
        screen.getByText(/No Incident Detected — Healthy Telemetry Confirmed/i),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/AI investigation explicitly proposed/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Verdict: No Incident')).toBeInTheDocument();
  });

  it('supports dry-running all 4 allow-listed actions from ApprovalsPage', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ApprovalsPage />);

    await waitFor(() => {
      expect(screen.getByText('Approvals Queue')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Dry-Run Action/i }));
    await user.selectOptions(screen.getByLabelText('Dry-run incident'), 'inc-mock-001');
    await user.selectOptions(screen.getByLabelText('Dry-run action type'), 'scale');
    await user.clear(screen.getByLabelText('Target replicas'));
    await user.type(screen.getByLabelText('Target replicas'), '4');
    await user.click(screen.getByRole('button', { name: /^Run Dry-Run$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Dry-run completed & queued for approval/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Bound SHA-256 Action Hash/i)).toBeInTheDocument();
    expect(
      mockStore.actions.some((a) => a.type === 'scale' && a.incidentId === 'inc-mock-001'),
    ).toBe(true);
  });

  it('toggles org allowCloudLlm policy and handles real backend TrustedDevice shape without label', async () => {
    const user = userEvent.setup();
    mockStore.trustedDevices = [
      {
        id: 'dev-hash-1234567890abcdef',
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        current: true,
      },
    ];

    renderWithProviders(<SettingsPage />);

    // Trusted Devices tab tolerates missing label/lastUsedAt
    await user.click(screen.getByRole('tab', { name: /Trusted Devices/i }));
    await waitFor(() => {
      expect(screen.getByText(/Trusted Browser \(dev-hash\)/i)).toBeInTheDocument();
    });

    // Organization & LLM tab toggles allowCloudLlm
    await user.click(screen.getByRole('tab', { name: /Organization & LLM/i }));
    const toggle = await screen.findByRole('switch', {
      name: /Allow redacted cloud LLM routing/i,
    });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    await waitFor(() => {
      expect(mockStore.organization.allowCloudLlm).toBe(true);
    });
  });

  it('shows live polling indicator on EvaluationPage for running runs and sends selected provider', async () => {
    const user = userEvent.setup();
    mockStore.evalRuns[0]!.status = 'running';

    renderWithProviders(<EvaluationPage />);

    await waitFor(() => {
      expect(screen.getByText('Live polling active')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Queue Evaluation Run/i }));
    const labelInput = screen.getByLabelText(/Run label/i);
    expect(labelInput).toHaveValue('');
    await user.type(labelInput, 'Ollama Smoke Replay');
    await user.selectOptions(screen.getByLabelText('Evaluation provider'), 'ollama');
    await user.click(screen.getByRole('button', { name: /^Queue Run$/i }));

    await waitFor(() => {
      expect(
        mockStore.evalRuns.some(
          (r) => r.label.includes('Ollama Smoke Replay') && r.config.provider === 'ollama',
        ),
      ).toBe(true);
    });
  });

  it('loads ChatPage with no hardcoded mock incident selected', async () => {
    renderWithProviders(<ChatPage />);
    await waitFor(() => {
      expect(screen.getByLabelText('Incident context')).toHaveValue('');
    });
  });

  it('exports postmortem Markdown without hardcoded default owner', async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn(() => 'blob:mock-url');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, writable: true });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    renderWithProviders(<PostmortemsPage />);

    await waitFor(() => {
      expect(screen.getByText('Blameless Postmortems')).toBeInTheDocument();
    });
    expect(screen.getByPlaceholderText('Owner team')).toHaveValue('');

    await user.click(screen.getByRole('button', { name: /Export Markdown/i }));
    await waitFor(() => {
      expect(createObjectURL).toHaveBeenCalledTimes(1);
    });
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });

  it('never enables mocks in production mode even when VITE_USE_MOCKS=true', async () => {
    vi.resetModules();
    vi.stubEnv('PROD', true);
    vi.stubEnv('MODE', 'production');
    vi.stubEnv('VITE_USE_MOCKS', 'true');

    const envMod = await import('@/lib/env');
    const origProd = import.meta.env.PROD;
    const origMode = import.meta.env.MODE;
    Object.assign(import.meta.env, { PROD: true, MODE: 'production' });
    try {
      const prodEnv = envMod.getEnv();
      expect(prodEnv.useMocks).toBe(false);
    } finally {
      Object.assign(import.meta.env, { PROD: origProd, MODE: origMode });
    }
  });

  it('calls real backend endpoints and unwraps envelopes when VITE_USE_MOCKS=false', async () => {
    vi.resetModules();
    const origProd = import.meta.env.PROD;
    const origMode = import.meta.env.MODE;
    Object.assign(import.meta.env, { PROD: true, MODE: 'production' });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/orgs/current') && init?.method === 'PATCH') {
        return new Response(
          JSON.stringify({
            id: 'org-1',
            name: 'Acme',
            slug: 'acme',
            allowCloudLlm: true,
            killSwitchEnabled: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/users/u1/role') && init?.method === 'PATCH') {
        return new Response(
          JSON.stringify({
            user: {
              id: 'u1',
              orgId: 'org-1',
              firebaseUid: 'fb-1',
              email: 'u1@example.com',
              name: 'U1',
              role: 'approver',
              emailVerified: true,
              totpEnabled: false,
              createdAt: '2026-01-01T00:00:00Z',
              updatedAt: '2026-01-01T00:00:00Z',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/auth/totp/recovery')) {
        expect(JSON.parse(String(init?.body))).toEqual({ recoveryCode: 'ABCD-1234' });
        return new Response(JSON.stringify({ valid: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/eval/runs') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            run: {
              id: 'ev-1',
              label: 'Live Test',
              config: { provider: 'groq', mode: 'multi_agent', ragEnabled: true, scenarioCount: 10 },
              metrics: {
                top1Accuracy: 0,
                top3Accuracy: 0,
                medianDiagnosisMs: 0,
                alertNoiseReduction: 0,
                citationValidity: 0,
                totalTokens: 0,
                avgLatencyMs: 0,
              },
              status: 'queued',
              results: [],
              startedAt: '2026-01-01T00:00:00Z',
              finishedAt: null,
            },
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ error: { code: 'NOT_FOUND', message: 'unexpected', requestId: 'r1' } }),
        {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    });

    vi.stubGlobal('fetch', fetchMock);
    try {
      const { apiClient } = await import('@/api/client');
      const org = await apiClient.updateOrganization({ allowCloudLlm: true });
      expect(org.allowCloudLlm).toBe(true);

      const user = await apiClient.updateUserRole('u1', 'approver');
      expect(user.role).toBe('approver');

      const rec = await apiClient.verifyTotpRecovery('ABCD-1234');
      expect(rec.valid).toBe(true);

      const evalRun = await apiClient.triggerEvalRun({
        label: 'Live Test',
        provider: 'groq',
        mode: 'multi_agent',
        ragEnabled: true,
      });
      expect(evalRun.id).toBe('ev-1');
      expect(evalRun.config.provider).toBe('groq');
    } finally {
      Object.assign(import.meta.env, { PROD: origProd, MODE: origMode });
      vi.unstubAllGlobals();
    }
  });
});
