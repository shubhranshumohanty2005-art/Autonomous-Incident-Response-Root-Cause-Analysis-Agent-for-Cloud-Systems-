import type { ReactNode } from 'react';
import { render, type RenderOptions } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Role } from '@opspilot/shared';
import { MOCK_USER } from '@opspilot/shared/fixtures';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';

export function seedAuthSession(role: Role = 'admin') {
  useAuthStore.setState({
    user: { ...MOCK_USER, role },
    csrfToken: 'test-csrf-token-0123456789abcdef',
    trustedDevice: false,
    isInitialized: true,
    otpChallenge: null,
  });
}

export function clearAuthSession() {
  useAuthStore.setState({
    user: null,
    csrfToken: null,
    trustedDevice: false,
    isInitialized: true,
    otpChallenge: null,
  });
}

export function resetUiStore() {
  useUiStore.setState({
    theme: 'dark',
    sidebarOpen: false,
    sidebarCollapsed: false,
    commandPaletteOpen: false,
    timezone: 'UTC',
    killSwitchActive: false,
    killSwitchReason: null,
    toasts: [],
  });
}

export function renderWithProviders(
  ui: ReactNode,
  options: { route?: string; renderOptions?: Omit<RenderOptions, 'wrapper'> } = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
      mutations: { retry: false },
    },
  });

  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[options.route ?? '/']}>{children}</MemoryRouter>
      </QueryClientProvider>
    );
  }

  return render(ui, { wrapper: Wrapper, ...options.renderOptions });
}
