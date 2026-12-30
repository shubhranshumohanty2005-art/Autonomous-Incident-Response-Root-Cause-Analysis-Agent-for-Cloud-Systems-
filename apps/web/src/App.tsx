import { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'framer-motion';
import { AppShell } from '@/components/layout/AppShell';
import { AuthGuard, RoleGuard } from '@/components/auth/RoleGuard';
import { apiClient } from '@/api/client';
import { env } from '@/lib/env';
import { useAuthStore } from '@/stores/authStore';
import { applyThemeToDom, useUiStore } from '@/stores/uiStore';
import { LoginPage } from '@/pages/LoginPage';
import { OtpVerifyPage } from '@/pages/OtpVerifyPage';
import { OverviewPage } from '@/pages/OverviewPage';
import { IncidentsPage } from '@/pages/IncidentsPage';
import { IncidentDetailPage } from '@/pages/IncidentDetailPage';
import { TopologyPage } from '@/pages/TopologyPage';
import { ApprovalsPage } from '@/pages/ApprovalsPage';
import { ChatPage } from '@/pages/ChatPage';
import { PostmortemsPage } from '@/pages/PostmortemsPage';
import { KnowledgePage } from '@/pages/KnowledgePage';
import { EvaluationPage } from '@/pages/EvaluationPage';
import { ModelHealthPage } from '@/pages/ModelHealthPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { NotFoundPage } from '@/pages/NotFoundPage';

const LandingPage = lazy(() => import('@/features/landing/LandingPage'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 10_000,
    },
  },
});

function SessionBootstrap({ children }: { children: React.ReactNode }) {
  const theme = useUiStore((s) => s.theme);
  const setSession = useAuthStore((s) => s.setSession);
  const clearSession = useAuthStore((s) => s.clearSession);
  const isInitialized = useAuthStore((s) => s.isInitialized);

  useEffect(() => {
    applyThemeToDom(theme);
  }, [theme]);

  useEffect(() => {
    if (isInitialized) return;
    // In mock mode, start unauthenticated so Login / 6-box OTP flow is testable unless already signed in.
    if (env.useMocks) {
      clearSession();
      return;
    }
    apiClient
      .getCurrentUser()
      .then((res) =>
        setSession({
          user: res.user,
          csrfToken: res.csrfToken,
          trustedDevice: res.trustedDevice,
        }),
      )
      .catch(() => clearSession());
  }, [isInitialized, setSession, clearSession]);

  return <>{children}</>;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route
        path="/"
        element={
          <Suspense
            fallback={
              <div className="min-h-screen bg-canvas text-fg flex items-center justify-center text-sm text-fg-muted">
                Loading OpsPilot…
              </div>
            }
          >
            <LandingPage />
          </Suspense>
        }
      />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/otp" element={<OtpVerifyPage />} />
      <Route
        element={
          <AuthGuard>
            <AppShell />
          </AuthGuard>
        }
      >
        <Route path="/dashboard" element={<OverviewPage />} />
        <Route path="/incidents" element={<IncidentsPage />} />
        <Route path="/incidents/:id" element={<IncidentDetailPage />} />
        <Route path="/topology" element={<TopologyPage />} />
        <Route
          path="/approvals"
          element={
            <RoleGuard requiredRole="responder">
              <ApprovalsPage />
            </RoleGuard>
          }
        />
        <Route path="/chat" element={<ChatPage />} />
        <Route path="/postmortems" element={<PostmortemsPage />} />
        <Route path="/knowledge" element={<KnowledgePage />} />
        <Route path="/evaluation" element={<EvaluationPage />} />
        <Route
          path="/models"
          element={
            <RoleGuard requiredRole="admin">
              <ModelHealthPage />
            </RoleGuard>
          }
        />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <SessionBootstrap>
            <AppRoutes />
          </SessionBootstrap>
        </BrowserRouter>
      </QueryClientProvider>
    </MotionConfig>
  );
}

export default App;
