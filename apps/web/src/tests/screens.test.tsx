import { describe, expect, it, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { OverviewPage } from '@/pages/OverviewPage';
import { IncidentsPage } from '@/pages/IncidentsPage';
import { IncidentDetailPage } from '@/pages/IncidentDetailPage';
import { ApprovalsPage } from '@/pages/ApprovalsPage';
import { KnowledgePage } from '@/pages/KnowledgePage';
import { EvaluationPage } from '@/pages/EvaluationPage';
import { SettingsPage } from '@/pages/SettingsPage';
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

describe('Dashboard Screen Renders (Mock Mode)', () => {
  beforeEach(() => {
    seedAuthSession('admin');
    resetUiStore();
  });

  it('renders Overview with honest "No data yet" KPIs and [MOCK] badge', async () => {
    renderWithProviders(<OverviewPage />);
    await waitFor(() => {
      expect(screen.getByText('Operations Overview')).toBeInTheDocument();
    });
    expect(screen.getAllByText(/No data yet/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/\[MOCK\]/i).length).toBeGreaterThanOrEqual(1);
  });

  it('renders Incidents list and filters by search query', async () => {
    const user = userEvent.setup();
    renderWithProviders(<IncidentsPage />);
    await waitFor(() => {
      expect(screen.getByText(/Checkout 5xx spike/i)).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText('Search incidents'), 'catalog');
    await waitFor(() => {
      expect(screen.getByText(/Catalog p95 latency/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/Checkout 5xx spike/i)).not.toBeInTheDocument();
  });

  it('renders Incident Detail with untrusted-data warning and hypotheses', async () => {
    renderWithProviders(
      <Routes>
        <Route path="/incidents/:id" element={<IncidentDetailPage />} />
      </Routes>,
      { route: '/incidents/inc-mock-001' },
    );
    await waitFor(() => {
      expect(screen.getByText(/Parallel Investigation Lanes/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Untrusted External Data/i)).toBeInTheDocument();
    expect(screen.getByText(/Prompt-injection defense/i)).toBeInTheDocument();
    expect(screen.getAllByText(/checkout deploy 9f8e7d6c5b4a/i).length).toBeGreaterThanOrEqual(1);
  });

  it('renders Approvals queue with risk pills and expiry countdowns', async () => {
    renderWithProviders(<ApprovalsPage />);
    await waitFor(() => {
      expect(screen.getByText('Approvals Queue')).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Risk: Low Risk')).toBeInTheDocument();
    expect(screen.getByLabelText('Risk: Medium Risk')).toBeInTheDocument();
    expect(screen.getByLabelText('Risk: High Risk')).toBeInTheDocument();
  });

  it('shows explicit "No relevant documents found" on unmatched Knowledge search', async () => {
    const user = userEvent.setup();
    renderWithProviders(<KnowledgePage />);
    await waitFor(() => {
      expect(screen.getByText('Knowledge Base')).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText('Search knowledge base'), 'zzz-nonexistent-query-123');
    await user.click(screen.getByRole('button', { name: /^Search$/i }));
    await waitFor(() => {
      expect(screen.getByText(/No relevant documents found/i)).toBeInTheDocument();
    });
  });

  it('renders honest Evaluation empty chart state without fabricated accuracy scores', async () => {
    renderWithProviders(<EvaluationPage />);
    await waitFor(() => {
      expect(screen.getByText('Evaluation Harness')).toBeInTheDocument();
    });
    expect(screen.getByText(/No completed benchmark runs yet/i)).toBeInTheDocument();
    expect(screen.getByText(/never fabricates benchmark accuracy/i)).toBeInTheDocument();
  });

  it('renders Settings admin tabs and guards admin-only sections for viewer', async () => {
    const user = userEvent.setup();
    seedAuthSession('viewer');
    renderWithProviders(<SettingsPage />);
    await waitFor(() => {
      expect(screen.getByText(/Settings & Administration/i)).toBeInTheDocument();
    });
    await user.click(screen.getByRole('tab', { name: /API Keys/i }));
    expect(screen.getByText(/Admin access required/i)).toBeInTheDocument();
  });
});
