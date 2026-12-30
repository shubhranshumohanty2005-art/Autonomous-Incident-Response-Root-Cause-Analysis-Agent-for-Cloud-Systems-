import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Activity, AlertCircle, FlaskConical, Lock, Moon, ShieldCheck, Sun } from 'lucide-react';
import { env } from '@/lib/env';
import {
  signInWithEmailPassword,
  signInWithGooglePopup,
  signUpWithEmailPassword,
} from '@/lib/firebase';
import { apiClient } from '@/api/client';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { Button, Card, CardContent, Input, MockBanner } from '@/components/ui';

type AuthMode = 'signin' | 'signup';

export function LoginPage() {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [loadingEmail, setLoadingEmail] = useState(false);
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

  const isBusy = loadingGoogle || loadingEmail || loadingMock;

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
        method: res.status === 'totp_required' ? 'totp' : 'otp',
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

  const handleEmailSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (mode === 'signup') {
      if (!name.trim()) {
        setError('Please enter your full name.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
    } else if (!password) {
      setError('Please enter your password.');
      return;
    }

    setLoadingEmail(true);
    try {
      const idToken =
        mode === 'signup'
          ? await signUpWithEmailPassword({ name, email: trimmedEmail, password })
          : await signInWithEmailPassword({ email: trimmedEmail, password });
      const res = await apiClient.createSession(idToken);
      handleSessionResponse(res);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : mode === 'signup'
            ? 'Unable to create account. Please retry.'
            : 'Unable to sign in. Please retry.',
      );
    } finally {
      setLoadingEmail(false);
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

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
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
              {mode === 'signup' ? 'Create your OpsPilot account' : 'Sign in to OpsPilot'}
            </h1>
            <p className="text-sm text-fg-muted">
              Autonomous Incident Response &amp; Root-Cause Analysis Control Room
            </p>
          </div>

          <Card className="border-border-strong">
            <CardContent className="p-6 space-y-4">
              <div
                role="tablist"
                aria-label="Authentication mode"
                className="grid grid-cols-2 rounded-lg border border-border bg-surface-muted p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signin'}
                  onClick={() => switchMode('signin')}
                  className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
                    mode === 'signin'
                      ? 'bg-surface text-fg shadow-sm'
                      : 'text-fg-muted hover:text-fg'
                  }`}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signup'}
                  onClick={() => switchMode('signup')}
                  className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
                    mode === 'signup'
                      ? 'bg-surface text-fg shadow-sm'
                      : 'text-fg-muted hover:text-fg'
                  }`}
                >
                  Create account
                </button>
              </div>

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
                disabled={isBusy && !loadingGoogle}
                onClick={handleGoogleSignIn}
              >
                {mode === 'signup' ? 'Sign up with Google' : 'Sign in with Google'}
              </Button>

              <div className="relative flex items-center py-0.5">
                <div className="flex-1 border-t border-border" />
                <span className="px-3 text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                  or with email
                </span>
                <div className="flex-1 border-t border-border" />
              </div>

              <form onSubmit={handleEmailSubmit} className="space-y-3" noValidate>
                {mode === 'signup' && (
                  <div className="space-y-1">
                    <label htmlFor="auth-name" className="block text-xs font-medium text-fg-secondary">
                      Full name
                    </label>
                    <Input
                      id="auth-name"
                      type="text"
                      autoComplete="name"
                      placeholder="Alex Rivera"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      disabled={isBusy}
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label htmlFor="auth-email" className="block text-xs font-medium text-fg-secondary">
                    Work email
                  </label>
                  <Input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={isBusy}
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="auth-password" className="block text-xs font-medium text-fg-secondary">
                    Password
                  </label>
                  <Input
                    id="auth-password"
                    type="password"
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={isBusy}
                  />
                </div>

                <Button
                  type="submit"
                  variant="secondary"
                  size="lg"
                  className="w-full"
                  loading={loadingEmail}
                  disabled={isBusy && !loadingEmail}
                >
                  {mode === 'signup' ? 'Create account & send OTP' : 'Sign in with email'}
                </Button>
              </form>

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
                  Protected by Firebase Auth (Google or Email/Password) + mandatory 6-digit email
                  OTP second factor with httpOnly SameSite=Strict sessions.
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
