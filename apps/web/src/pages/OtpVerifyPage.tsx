import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  KeyRound,
  Mail,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { apiClient } from '@/api/client';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { formatCountdown } from '@/lib/format';
import { env } from '@/lib/env';
import { Button, Card, CardContent, Input } from '@/components/ui';

const OTP_LENGTH = 6;

export function OtpVerifyPage() {
  const challenge = useAuthStore((s) => s.otpChallenge);
  const setSession = useAuthStore((s) => s.setSession);
  const addToast = useUiStore((s) => s.addToast);
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = (location.state as { from?: string } | null)?.from ?? '/dashboard';

  const isTotp = challenge?.method === 'totp';

  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(''));
  const [useRecovery, setUseRecovery] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [trustDevice, setTrustDevice] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(challenge?.resendAfterSeconds ?? 60);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!useRecovery) {
      inputsRef.current[0]?.focus();
    }
  }, [useRecovery]);

  if (!challenge) {
    return (
      <div className="min-h-screen bg-canvas text-fg flex items-center justify-center p-4">
        <Card className="max-w-md w-full">
          <CardContent className="p-6 text-center space-y-4">
            <Mail className="h-8 w-8 text-fg-muted mx-auto" aria-hidden="true" />
            <div>
              <h1 className="text-lg font-semibold">No active verification challenge</h1>
              <p className="text-xs text-fg-muted mt-1">
                Start by signing in to complete two-factor verification.
              </p>
            </div>
            <Link to="/login">
              <Button variant="primary" size="sm">
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Back to Sign In
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const expiry = formatCountdown(challenge.expiresAt, nowMs);
  const code = digits.join('');
  const trimmedRecovery = recoveryCode.trim();
  const canSubmit = isTotp && useRecovery ? trimmedRecovery.length >= 8 : code.length === OTP_LENGTH;

  const handleDigitChange = (index: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...digits];
      next[index] = '';
      setDigits(next);
      return;
    }

    if (cleaned.length > 1) {
      applyPastedDigits(cleaned, index);
      return;
    }

    const next = [...digits];
    next[index] = cleaned;
    setDigits(next);
    setError(null);
    if (index < OTP_LENGTH - 1) {
      inputsRef.current[index + 1]?.focus();
    }
  };

  const applyPastedDigits = (text: string, startIndex = 0) => {
    const numeric = text.replace(/\D/g, '').slice(0, OTP_LENGTH);
    if (!numeric) return;
    const next = [...digits];
    for (let i = 0; i < numeric.length; i++) {
      const targetIdx = startIndex + i < OTP_LENGTH ? startIndex + i : i;
      if (startIndex === 0 || numeric.length === OTP_LENGTH) {
        next[i] = numeric[i] ?? '';
      } else {
        next[targetIdx] = numeric[i] ?? '';
      }
    }
    setDigits(next);
    setError(null);
    const focusIdx = Math.min(OTP_LENGTH - 1, numeric.length === OTP_LENGTH ? OTP_LENGTH - 1 : numeric.length);
    inputsRef.current[focusIdx]?.focus();
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    const numeric = pasted.replace(/\D/g, '');
    if (numeric.length > 0) {
      e.preventDefault();
      applyPastedDigits(numeric, 0);
    }
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputsRef.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputsRef.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < OTP_LENGTH - 1) {
      inputsRef.current[index + 1]?.focus();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || locked || expiry.expired) return;

    setSubmitting(true);
    setError(null);
    try {
      const res = isTotp
        ? await apiClient.verifyLoginTotp(
            useRecovery
              ? { challengeId: challenge.challengeId, recoveryCode: trimmedRecovery }
              : { challengeId: challenge.challengeId, code },
          )
        : await apiClient.verifyOtp({
            challengeId: challenge.challengeId,
            code,
            trustDevice,
          });
      setSession({
        user: res.user,
        csrfToken: res.csrfToken,
        trustedDevice: Boolean(res.trustedDeviceExpiresAt),
      });
      addToast({
        title: 'Verification succeeded',
        description: isTotp
          ? useRecovery
            ? 'Signed in with a single-use recovery code.'
            : 'Authenticator verified. Welcome to OpsPilot Control Room.'
          : res.trustedDeviceExpiresAt
            ? 'This device is trusted for 7 days.'
            : 'Welcome to OpsPilot Control Room.',
        tone: 'success',
      });
      navigate(redirectTo, { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Verification failed.';
      setError(msg);
      if (msg.toLowerCase().includes('locked') || (err as { status?: number })?.status === 429) {
        setLocked(true);
      }
      if (useRecovery) {
        setRecoveryCode('');
      } else {
        setDigits(Array(OTP_LENGTH).fill(''));
        inputsRef.current[0]?.focus();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (isTotp || resendCooldown > 0 || locked) return;
    setResending(true);
    setError(null);
    try {
      const res = await apiClient.resendOtp(challenge.challengeId);
      setResendCooldown(res.resendAfterSeconds);
      addToast({ title: 'Verification code resent', tone: 'info' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend code.');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-fg flex items-center justify-center p-4">
      <div className="w-full max-w-md space-y-5">
        <div className="text-center space-y-2">
          <div className="h-12 w-12 rounded-2xl bg-accent-soft border border-accent/40 flex items-center justify-center mx-auto">
            {isTotp ? (
              <ShieldCheck className="h-6 w-6 text-accent" aria-hidden="true" />
            ) : (
              <Mail className="h-6 w-6 text-accent" aria-hidden="true" />
            )}
          </div>
          <h1 className="text-2xl font-bold tracking-tight">
            {isTotp
              ? useRecovery
                ? 'Use a recovery code'
                : 'Enter authenticator code'
              : 'Verify your email'}
          </h1>
          <p className="text-sm text-fg-muted">
            {isTotp ? (
              useRecovery ? (
                <>
                  Enter one of your single-use recovery codes for{' '}
                  <span className="font-mono text-fg">{challenge.emailMasked}</span>
                </>
              ) : (
                <>
                  Enter the 6-digit code from Google or Microsoft Authenticator for{' '}
                  <span className="font-mono text-fg">{challenge.emailMasked}</span>
                </>
              )
            ) : (
              <>
                Enter the 6-digit code sent to{' '}
                <span className="font-mono text-fg">{challenge.emailMasked}</span>
              </>
            )}
          </p>
        </div>

        <Card className="border-border-strong">
          <CardContent className="p-6">
            <form onSubmit={handleSubmit} className="space-y-5" noValidate>
              <div className="flex items-center justify-between text-xs text-fg-muted">
                <span className="inline-flex items-center gap-1.5 font-mono">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  {expiry.expired ? (
                    <span className="text-danger font-semibold">Challenge expired</span>
                  ) : (
                    <span>Expires in {expiry.label}</span>
                  )}
                </span>
                {env.useMocks && (
                  <span className="text-warn font-mono font-semibold">[MOCK code: 123456]</span>
                )}
              </div>

              {isTotp && useRecovery ? (
                <div className="space-y-1.5">
                  <label htmlFor="recovery-code-input" className="text-xs font-medium text-fg">
                    Single-use recovery code
                  </label>
                  <Input
                    id="recovery-code-input"
                    aria-label="Recovery code"
                    placeholder="OPSP-XXXX-XXXX"
                    autoComplete="off"
                    disabled={locked || expiry.expired || submitting}
                    value={recoveryCode}
                    onChange={(e) => {
                      setRecoveryCode(e.target.value.toUpperCase());
                      setError(null);
                    }}
                    className="font-mono text-center tracking-wider"
                  />
                </div>
              ) : (
                <div
                  className="flex items-center justify-between gap-2"
                  role="group"
                  aria-label="6-digit verification code"
                >
                  {digits.map((digit, index) => (
                    <input
                      key={index}
                      ref={(el) => {
                        inputsRef.current[index] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      autoComplete={index === 0 ? 'one-time-code' : 'off'}
                      maxLength={OTP_LENGTH}
                      value={digit}
                      disabled={locked || expiry.expired || submitting}
                      aria-label={`Digit ${index + 1}`}
                      onChange={(e) => handleDigitChange(index, e.target.value)}
                      onPaste={handlePaste}
                      onKeyDown={(e) => handleKeyDown(index, e)}
                      className="h-12 w-full rounded-lg border border-border-strong bg-surface-sunken text-center font-mono text-xl font-bold text-fg focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/40 disabled:opacity-50"
                    />
                  ))}
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-bg px-3.5 py-2.5 text-xs text-danger"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              {!isTotp && (
                <label className="flex items-center gap-2.5 text-xs text-fg-secondary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={trustDevice}
                    onChange={(e) => setTrustDevice(e.target.checked)}
                    className="h-4 w-4 rounded border-border-strong accent-accent"
                  />
                  <span>Trust this device for 7 days (skip OTP on future sign-ins)</span>
                </label>
              )}

              <Button
                type="submit"
                variant="primary"
                size="lg"
                className="w-full"
                loading={submitting}
                disabled={!canSubmit || locked || expiry.expired}
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                Verify &amp; Continue
              </Button>

              <div className="flex items-center justify-between pt-2 border-t border-border text-xs">
                <Link to="/login" className="text-fg-muted hover:text-fg inline-flex items-center gap-1">
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Change account
                </Link>
                {isTotp ? (
                  <button
                    type="button"
                    disabled={locked || expiry.expired}
                    onClick={() => {
                      setUseRecovery((prev) => !prev);
                      setError(null);
                      setRecoveryCode('');
                      setDigits(Array(OTP_LENGTH).fill(''));
                    }}
                    className="inline-flex items-center gap-1.5 font-medium text-accent hover:text-accent-hover disabled:text-fg-muted disabled:cursor-not-allowed cursor-pointer"
                  >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    {useRecovery ? 'Use authenticator code' : 'Use a recovery code'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={resendCooldown > 0 || resending || locked}
                    onClick={handleResend}
                    className="inline-flex items-center gap-1.5 font-medium text-accent hover:text-accent-hover disabled:text-fg-muted disabled:cursor-not-allowed cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend code'}
                  </button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
