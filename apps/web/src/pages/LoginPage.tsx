import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Activity, AlertCircle, FlaskConical, Lock, Moon, ShieldCheck, Sun } from 'lucide-react';
import { env } from '@/lib/env';
import { signInWithGooglePopup } from '@/lib/firebase';
import { apiClient } from '@/api/client';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { Button, Card, CardContent, MockBanner } from '@/components/ui';

export function LoginPage() {
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [loadingMock, setLoadingMock] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setOtpChallenge = useAuthStore((s) => s.setOtpChallenge);
  const setSession = useAuthStore((s) => s.setSession);
  const theme = useUiStore((s) => s.theme);
  const toggleTheme = useUiStore((s) => s.toggleTheme);
  const addToast = useUiStore((s) => s.addToast);
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = (location.state as { from?: string } | null)?.from ?? '/dashboard';

  const handleSessionResponse = (res: Awaited<ReturnType<typeof apiClient.createSession>>) => {
    if (res.status === 'authenticated' && res.user && res.csrfToken) {
      setSession({ user: res.user, csrfToken: res.csrfToken, trustedDevice: true });
      addToast({ title: 'Signed in via trusted device', tone: 'success' });
      navigate(redirectTo, { replace: true });
      return;
    }
    if (res.challengeId) {
      setOtpChallenge({
        challengeId: res.challengeId,
        emailMasked: res.emailMasked,
        resendAfterSeconds: res.resendAfterSeconds,
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      });
      navigate('/otp', { state: { from: redirectTo } });
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoadingGoogle(true);
    try {
      const idToken = await signInWithGooglePopup();
      const res = await apiClient.createSession(idToken);
      handleSessionResponse(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to complete Google Sign-In. Please retry.',
      );
    } finally {
      setLoadingGoogle(false);
    }
  };

  const handleMockSignIn = async (skipOtp = false) => {
    setError(null);
    setLoadingMock(true);
    try {
      if (skipOtp) {
        const current = await apiClient.getCurrentUser();
        setSession({
          user: current.user,
          csrfToken: current.csrfToken,
          trustedDevice: current.trustedDevice,
        });
        addToast({
          title: '[MOCK] Signed in as demo admin',
          description: 'Mock fixture mode is active — no live data.',
          tone: 'warning',
        });
        navigate(redirectTo, { replace: true });
        return;
      }
      const res = await apiClient.createSession('mock-firebase-id-token-000000000000');
      handleSessionResponse(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mock sign-in failed.');
    } finally {
      setLoadingMock(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-fg flex flex-col">
      <header className="h-14 px-5 flex items-center justify-between border-b border-border/60">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-accent-soft border border-accent/40 flex items-center justify-center">
            <Activity className="h-4.5 w-4.5 text-accent" aria-hidden="true" />
          </div>
          <span className="text-sm font-bold tracking-tight">OpsPilot</span>
          <MockBanner />
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {theme === 'dark' ? (
            <Sun className="h-4 w-4 text-warn" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4 text-fg-secondary" aria-hidden="true" />
          )}
        </Button>
      </header>

      <main className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md space-y-5">
          <div className="text-center space-y-2">
            <div className="h-12 w-12 rounded-2xl bg-accent-soft border border-accent/40 flex items-center justify-center mx-auto">
              <ShieldCheck className="h-6 w-6 text-accent" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-fg">
              Sign in to OpsPilot
            </h1>
            <p className="text-sm text-fg-muted">
              Autonomous Incident Response &amp; Root-Cause Analysis Control Room
            </p>
          </div>

          <Card className="border-border-strong">
            <CardContent className="p-6 space-y-4">
              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-danger-border bg-danger-bg px-3.5 py-2.5 text-xs text-danger"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <Button
                variant="primary"
                size="lg"
                className="w-full"
                loading={loadingGoogle}
                onClick={handleGoogleSignIn}
              >
                Sign in with Google
              </Button>

              {!env.isFirebaseConfigured && (
                <p className="text-[11px] text-fg-muted text-center leading-relaxed">
                  Firebase Web SDK environment variables (<code className="font-mono">VITE_FIREBASE_*</code>) are not configured in this build.
                </p>
              )}

              {env.useMocks && (
                <div className="pt-3 border-t border-border space-y-2.5">
                  <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold text-warn uppercase tracking-wider">
                    <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                    Development Mock Mode
                  </div>
                  <Button
                    variant="secondary"
                    size="md"
                    className="w-full"
                    loading={loadingMock}
                    onClick={() => handleMockSignIn(false)}
                  >
                    [MOCK] Continue to 6-digit Email OTP
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full text-xs"
                    disabled={loadingMock}
                    onClick={() => handleMockSignIn(true)}
                  >
                    [MOCK] Instant Sign-In (Demo Admin)
                  </Button>
                </div>
              )}

              <div className="pt-3 border-t border-border flex items-start gap-2 text-[11px] text-fg-muted">
                <Lock className="h-3.5 w-3.5 shrink-0 mt-0.5 text-accent" aria-hidden="true" />
                <span>
                  Protected by Firebase Google Sign-In + mandatory 6-digit email OTP second factor
                  with httpOnly SameSite=Strict sessions.
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
