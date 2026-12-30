import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { apiClient } from '@/api/client';
import { mockStore } from '@/api/mockAdapter';
import { AppRoutes } from '@/App';
import { Sidebar } from '@/components/layout/Sidebar';
import { IncidentDetailPage } from '@/pages/IncidentDetailPage';
import { ModelHealthPage } from '@/pages/ModelHealthPage';
import { renderWithProviders, resetUiStore, seedAuthSession } from './testUtils';

describe('Model Health Registry & Root-Cause Feedback', () => {
  beforeEach(() => {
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

  it.each(['viewer', 'responder', 'operator', 'approver'] as const)(
    'hides Model Health sidebar link and denies /models access for non-admin role (%s)',
    async (role) => {
      seedAuthSession(role);

      const { unmount } = renderWithProviders(<Sidebar />);
      expect(screen.queryByRole('link', { name: /Model Health/i })).not.toBeInTheDocument();
      unmount();

      renderWithProviders(<AppRoutes />, { route: '/models' });
      await waitFor(() => {
        expect(screen.getByText('Access restricted')).toBeInTheDocument();
      });
      expect(screen.getByText(/requires/i)).toBeInTheDocument();
      expect(screen.queryByText(/Model Health & Failover Registry/i)).not.toBeInTheDocument();
    },
  );

  it('shows Model Health sidebar link for admin and supports Test now, Manual Override, and Sync', async () => {
    const user = userEvent.setup();
    seedAuthSession('admin');

    const { unmount } = renderWithProviders(<Sidebar />);
    expect(screen.getByRole('link', { name: /Model Health/i })).toHaveAttribute('href', '/models');
    unmount();

    const testSpy = vi.spyOn(apiClient, 'testModel');
    const overrideSpy = vi.spyOn(apiClient, 'overrideModel');
    const syncSpy = vi.spyOn(apiClient, 'syncModelCatalog');

    renderWithProviders(<ModelHealthPage />);

    await waitFor(() => {
      expect(screen.getByText(/Model Health & Failover Registry/i)).toBeInTheDocument();
    });

    // Status pills for active, cooling_down, and retired models
    expect(screen.getAllByLabelText('Status: Active').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByLabelText('Status: Cooling down')).toBeInTheDocument();
    expect(screen.getByLabelText('Status: Retired')).toBeInTheDocument();

    // Latency, errors/HTTP, tokens, and 3-gate probe badges
    expect(screen.getByText((184_320).toLocaleString())).toBeInTheDocument();
    expect(screen.getByText('4 err')).toBeInTheDocument();
    expect(screen.getAllByText('HTTP 429').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByLabelText(/JSON gate passed/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByLabelText(/Cite gate passed/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByLabelText(/Injection gate failed/i)).toBeInTheDocument();

    // Recent Model Switches feed
    expect(screen.getByText('Recent Model Switches')).toBeInTheDocument();
    expect(screen.getByText('temporary 429')).toBeInTheDocument();
    expect(screen.getAllByText(/retired 410/i).length).toBeGreaterThanOrEqual(1);

    // Trigger "Sync live catalogs"
    await user.click(screen.getByRole('button', { name: /Sync live catalogs/i }));
    await waitFor(() => {
      expect(syncSpy).toHaveBeenCalledTimes(1);
    });

    // Trigger "Test now" on cooling_down nvidia model
    await user.click(
      screen.getByRole('button', { name: /Test now nvidia meta\/llama-3\.1-70b-instruct/i }),
    );
    await waitFor(() => {
      expect(testSpy).toHaveBeenCalledWith({
        provider: 'nvidia',
        model: 'meta/llama-3.1-70b-instruct',
        role: 'logs',
      });
    });
    await waitFor(() => {
      expect(
        screen.getByText(/Live Probe \(nvidia\/meta\/llama-3\.1-70b-instruct\):/i),
      ).toBeInTheDocument();
    });

    // Trigger Manual Override modal and save an override
    await user.click(screen.getByRole('button', { name: /Manual Override/i }));
    const roleSelect = screen.getByLabelText('Override role');
    await user.selectOptions(roleSelect, 'planner');
    await user.selectOptions(
      screen.getByLabelText('Override model'),
      'ollama::qwen2.5:7b-instruct',
    );
    await user.type(screen.getByLabelText('Override reason'), 'Pin planner to local model');
    await user.click(screen.getByRole('button', { name: /Save Override/i }));

    await waitFor(() => {
      expect(overrideSpy).toHaveBeenCalledWith({
        role: 'planner',
        provider: 'ollama',
        model: 'qwen2.5:7b-instruct',
        reason: 'Pin planner to local model',
      });
    });

    // Active override banner appears and Clear button clears it
    await waitFor(() => {
      expect(screen.getByText('Active Manual Role Overrides')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /Clear override for planner/i }));
    await waitFor(() => {
      expect(overrideSpy).toHaveBeenLastCalledWith({
        role: 'planner',
        provider: null,
        model: null,
        reason: 'Cleared via admin console',
      });
    });
  });

  it('allows responder to submit wrong feedback + actual root cause without auto-adding to KB', async () => {
    const user = userEvent.setup({ delay: null });
    seedAuthSession('responder');
    const submitSpy = vi.spyOn(apiClient, 'submitIncidentFeedback');

    renderWithProviders(
      <Routes>
        <Route path="/incidents/:id" element={<IncidentDetailPage />} />
      </Routes>,
      { route: '/incidents/inc-mock-002' },
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Root-Cause Feedback & Knowledge Confirmation/i),
      ).toBeInTheDocument();
    });

    expect(
      screen.getByText(
        /Feedback is added to the knowledge base only after human confirmation\. Evaluation splits are never auto-tuned\./i,
      ),
    ).toBeInTheDocument();

    // Responder must NOT see Confirm & Add to Knowledge Base button
    expect(
      screen.queryByRole('button', { name: /Confirm & Add to Knowledge Base/i }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Wrong$/i }));
    await user.type(
      screen.getByLabelText('Actual root cause'),
      'Upstream connection pool leak in catalog-db client',
    );
    await user.type(
      screen.getByLabelText('Feedback notes'),
      'Verified by heap dump after restart.',
    );
    await user.click(screen.getByRole('button', { name: /Submit Feedback/i }));

    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledWith('inc-mock-002', {
        verdict: 'wrong',
        actualRootCause: 'Upstream connection pool leak in catalog-db client',
        notes: 'Verified by heap dump after restart.',
      });
    });

    await waitFor(() => {
      expect(
        screen.getByText('Upstream connection pool leak in catalog-db client'),
      ).toBeInTheDocument();
    });
    expect(screen.getAllByLabelText('Awaiting human confirmation').length).toBeGreaterThanOrEqual(
      1,
    );
    // Not auto-added to knowledgeDocs
    expect(
      mockStore.knowledgeDocs.some((d) => d.title.includes('inc-mock-002')),
    ).toBe(false);
  });

  it('allows approver to confirm feedback and add it to the Knowledge Base', async () => {
    const user = userEvent.setup();
    seedAuthSession('approver');
    const confirmSpy = vi.spyOn(apiClient, 'confirmFeedbackKnowledge');

    renderWithProviders(
      <Routes>
        <Route path="/incidents/:id" element={<IncidentDetailPage />} />
      </Routes>,
      { route: '/incidents/inc-mock-002' },
    );

    const card = await waitFor(() => {
      const el = document.querySelector('[data-feedback-id="fb-mock-02"]') as HTMLElement | null;
      expect(el).not.toBeNull();
      return el!;
    });

    expect(within(card).getByLabelText('Verdict: Wrong')).toBeInTheDocument();
    expect(within(card).getByLabelText('Awaiting human confirmation')).toBeInTheDocument();

    await user.click(
      within(card).getByRole('button', { name: /Confirm & Add to Knowledge Base/i }),
    );

    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalledWith('inc-mock-002', 'fb-mock-02');
    });

    await waitFor(() => {
      expect(within(card).getByLabelText('Confirmed in Knowledge Base')).toBeInTheDocument();
    });
    expect(mockStore.feedback.find((f) => f.id === 'fb-mock-02')?.confirmedForKnowledge).toBe(true);
  });

  it('keeps ProviderModeBadge visible on every agent lane and highlights failed/fallback steps', async () => {
    seedAuthSession('admin');
    const baseDetail = await apiClient.getIncidentDetail('inc-mock-001');
    const patchedSteps = baseDetail.agentSteps.map((s) => {
      if (s.agent === 'logs') {
        return {
          ...s,
          provider: 'groq' as const,
          model: 'llama-3.3-70b-versatile',
          status: 'failed' as const,
          outputSummary: 'Primary model failed with HTTP 410.',
        };
      }
      if (s.agent === 'metrics') {
        return {
          ...s,
          provider: 'local' as const,
          model: 'deterministic-fallback',
          status: 'succeeded' as const,
          outputSummary: 'Fallback heuristic scorer executed safely.',
        };
      }
      return s;
    });

    vi.spyOn(apiClient, 'getIncidentDetail').mockResolvedValue({
      ...baseDetail,
      agentSteps: patchedSteps,
    });

    renderWithProviders(
      <Routes>
        <Route path="/incidents/:id" element={<IncidentDetailPage />} />
      </Routes>,
      { route: '/incidents/inc-mock-001' },
    );

    await waitFor(() => {
      expect(screen.getByText('Parallel Investigation Lanes')).toBeInTheDocument();
    });

    const lanes = document.querySelectorAll('[data-agent-lane]');
    expect(lanes.length).toBeGreaterThanOrEqual(8);
    for (const lane of lanes) {
      expect(within(lane as HTMLElement).getByText(/^(Live|Recorded|Local)$/i)).toBeInTheDocument();
    }

    const failedLane = document.querySelector('[data-agent-lane="logs"]');
    expect(failedLane).toHaveAttribute('data-lane-failed', 'true');
    expect(failedLane?.className).toContain('border-danger-border');

    const fallbackLane = document.querySelector('[data-agent-lane="metrics"]');
    expect(fallbackLane).toHaveAttribute('data-lane-fallback', 'true');
    expect(fallbackLane?.className).toContain('border-warn-border');
    expect(within(fallbackLane as HTMLElement).getByText('Fallback')).toBeInTheDocument();
    expect(within(fallbackLane as HTMLElement).getByText('Local')).toBeInTheDocument();
  });
});
