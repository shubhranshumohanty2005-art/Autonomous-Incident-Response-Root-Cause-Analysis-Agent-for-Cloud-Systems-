import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Laptop,
  Lock,
  Plus,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Trash2,
  Users,
} from 'lucide-react';
import type { ApiKey, Role } from '@opspilot/shared';
import { TotpQrCode } from '@/components/auth/TotpQrCode';
import { apiClient } from '@/api/client';
import {
  useApiKeysQuery,
  useAuditLogsQuery,
  useCancelTotpMutation,
  useConfirmTotpMutation,
  useCreateApiKeyMutation,
  useKillSwitchQuery,
  useOrganizationQuery,
  useRevokeApiKeyMutation,
  useRevokeTrustedDeviceMutation,
  useSetupTotpMutation,
  useToggleKillSwitchMutation,
  useTrustedDevicesQuery,
  useUpdateOrganizationMutation,
  useUpdateUserRoleMutation,
  useUsersQuery,
  useVerifyAuditChainMutation,
} from '@/api/queries';
import type { AuditChainVerifyResponse, TotpSetupResponse } from '@/api/types';
import { downloadTextFile } from '@/lib/exportMarkdown';
import { formatTimestamp } from '@/lib/format';
import { hasRequiredRole } from '@/lib/severity';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Input,
  MockBanner,
  Modal,
  Select,
  Textarea,
} from '@/components/ui';

type SettingsTab = 'totp' | 'devices' | 'org' | 'users' | 'apikeys' | 'safety' | 'audit';

export function SettingsPage() {
  const user = useAuthStore((s) => s.user);
  const organization = useAuthStore((s) => s.organization);
  const isAdmin = hasRequiredRole(user?.role, 'admin');
  const timezone = useUiStore((s) => s.timezone);
  const addToast = useUiStore((s) => s.addToast);

  const [tab, setTab] = useState<SettingsTab>('totp');
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyScope, setNewKeyScope] = useState<ApiKey['scopes'][number]>('ingest:alerts');
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [killReason, setKillReason] = useState('');

  // One-time TOTP setup state (held strictly in memory; cleared on confirm, cancel, tab switch, or unmount!)
  const [totpSetup, setTotpSetup] = useState<TotpSetupResponse | null>(null);
  const [totpConfirmCode, setTotpConfirmCode] = useState('');
  const [showManualKey, setShowManualKey] = useState(false);
  const [recoveryCodesOnce, setRecoveryCodesOnce] = useState<string[] | null>(null);
  const hasPendingTotpRef = useRef(false);

  // Audit hash-chain verification result
  const [chainResult, setChainResult] = useState<AuditChainVerifyResponse | null>(null);

  const devicesQuery = useTrustedDevicesQuery();
  const revokeDevice = useRevokeTrustedDeviceMutation();
  const orgQuery = useOrganizationQuery(true);
  const updateOrg = useUpdateOrganizationMutation();
  const usersQuery = useUsersQuery(isAdmin);
  const updateRole = useUpdateUserRoleMutation();
  const apiKeysQuery = useApiKeysQuery(isAdmin);
  const createKey = useCreateApiKeyMutation();
  const revokeKey = useRevokeApiKeyMutation();
  const killSwitchQuery = useKillSwitchQuery();
  const toggleKillSwitch = useToggleKillSwitchMutation();
  const auditQuery = useAuditLogsQuery(isAdmin);
  const setupTotp = useSetupTotpMutation();
  const cancelTotp = useCancelTotpMutation();
  const confirmTotp = useConfirmTotpMutation();
  const verifyChain = useVerifyAuditChainMutation();

  hasPendingTotpRef.current = Boolean(totpSetup);

  // Clear secret and invalidate any unconfirmed server-side secret when leaving Settings
  useEffect(() => {
    return () => {
      if (hasPendingTotpRef.current) {
        hasPendingTotpRef.current = false;
        void apiClient.cancelTotp().catch(() => undefined);
      }
      setTotpSetup(null);
      setTotpConfirmCode('');
      setShowManualKey(false);
      setRecoveryCodesOnce(null);
    };
  }, []);

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof Laptop; adminOnly?: boolean }> = [
    { id: 'totp', label: 'Authenticator (TOTP)', icon: Smartphone },
    { id: 'devices', label: 'Trusted Devices', icon: Laptop },
    { id: 'org', label: 'Organization & LLM', icon: Building2, adminOnly: true },
    { id: 'users', label: 'Users & Roles', icon: Users, adminOnly: true },
    { id: 'apikeys', label: 'API Keys', icon: KeyRound, adminOnly: true },
    { id: 'safety', label: 'Kill Switch', icon: ShieldOff, adminOnly: true },
    { id: 'audit', label: 'Audit Log', icon: ScrollText, adminOnly: true },
  ];

  const handleCreateKey = () => {
    if (!newKeyName.trim()) return;
    createKey.mutate(
      { name: newKeyName.trim(), scopes: [newKeyScope] },
      {
        onSuccess: (res) => {
          setRevealedKey(res.plaintextKey);
          setNewKeyName('');
          setKeyModalOpen(false);
        },
      },
    );
  };

  const clearPendingTotp = (invalidateOnServer: boolean) => {
    if (invalidateOnServer && totpSetup) {
      hasPendingTotpRef.current = false;
      cancelTotp.mutate();
    }
    setTotpSetup(null);
    setTotpConfirmCode('');
    setShowManualKey(false);
  };

  const handleStartTotp = () => {
    setShowManualKey(false);
    setTotpConfirmCode('');
    setRecoveryCodesOnce(null);
    setupTotp.mutate(undefined, {
      onSuccess: (res) => {
        setTotpSetup(res);
      },
    });
  };

  const handleConfirmTotp = () => {
    const cleaned = totpConfirmCode.trim();
    if (!/^\d{6}$/.test(cleaned)) return;
    confirmTotp.mutate(cleaned, {
      onSuccess: (res) => {
        const codes = res.recoveryCodes ?? totpSetup?.recoveryCodes ?? [];
        hasPendingTotpRef.current = false;
        setRecoveryCodesOnce(codes.length > 0 ? codes : null);
        setTotpSetup(null);
        setTotpConfirmCode('');
        setShowManualKey(false);
      },
    });
  };

  const copyText = (text: string, label: string) => {
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(text);
      addToast({ title: `${label} copied`, tone: 'info' });
    }
  };

  const ksEnabled = killSwitchQuery.data?.enabled ?? false;
  const activeOrg = orgQuery.data ?? organization;
  const activeOrgId = activeOrg?.id ?? user?.orgId ?? 'org-default';
  const allowCloudLlm = Boolean(activeOrg?.allowCloudLlm);
  const isAdminOnlyTab = tab !== 'devices' && tab !== 'totp';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-fg">Settings &amp; Administration</h1>
            <MockBanner />
            <Badge tone="neutral" className="font-mono">
              <Building2 className="h-3 w-3 text-accent" aria-hidden="true" />
              {activeOrgId}
            </Badge>
            <Badge tone={allowCloudLlm ? 'warn' : 'accent'}>
              {allowCloudLlm ? 'Cloud LLM Opt-In' : 'Local Ollama Default'}
            </Badge>
          </div>
          <p className="text-xs text-fg-muted mt-1">
            Manage RFC 6238 TOTP MFA, recovery codes, trusted 2FA devices, enterprise RBAC roles,
            ingestion API keys, tamper-evident audit verification, and remediation kill switch.
          </p>
        </div>
      </div>

      {/* Tab Bar */}
      <div
        className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-border"
        role="tablist"
        aria-label="Settings sections"
      >
        {tabs.map((t) => {
          const Icon = t.icon;
          const locked = t.adminOnly && !isAdmin;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                if (tab === 'totp' && t.id !== 'totp' && totpSetup) {
                  clearPendingTotp(true);
                }
                setTab(t.id);
              }}
              className={`inline-flex items-center gap-2 rounded-t-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-accent text-accent bg-accent-soft/40'
                  : 'border-transparent text-fg-muted hover:text-fg hover:bg-surface-hover'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {t.label}
              {locked && <Lock className="h-3 w-3 opacity-70" aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      {/* TOTP Authenticator Setup & One-Time Recovery Codes */}
      {tab === 'totp' && (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Smartphone className="h-4 w-4 text-accent" aria-hidden="true" />
                  TOTP Authenticator App (RFC 6238)
                </CardTitle>
                <CardDescription>
                  Required for approving medium/high-risk remediation actions bound to SHA-256
                  action hashes. Secret is AES-256-GCM encrypted on the server and shown once.
                </CardDescription>
              </div>
              <Badge tone={user?.totpEnabled ? 'ok' : 'warn'}>
                {user?.totpEnabled ? 'TOTP Enabled' : 'Not Configured'}
              </Badge>
            </CardHeader>
            <CardContent className="space-y-4">
              {!totpSetup && !recoveryCodesOnce && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-fg-secondary max-w-xl leading-relaxed">
                    Pair Google Authenticator, 1Password, or Authy to generate fresh 6-digit codes.
                    Each code is single-use with replay protection.
                  </p>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={setupTotp.isPending}
                    onClick={handleStartTotp}
                  >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    {user?.totpEnabled ? 'Reconfigure Authenticator' : 'Enable TOTP Authenticator'}
                  </Button>
                </div>
              )}

              {totpSetup && (
                <div className="space-y-4 rounded-xl border border-warn-border bg-warn-bg/30 p-4">
                  <div className="flex items-start gap-2 text-xs text-warn">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      <strong>Shown once:</strong> Scan this QR code in Google Authenticator,
                      Microsoft Authenticator, 1Password, or Authy before confirming. It is
                      generated locally in your browser and never sent to any external service.
                    </span>
                  </div>

                  <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5">
                    <TotpQrCode value={totpSetup.otpauthUri} size={240} margin={4} />

                    <div className="flex-1 space-y-3 text-xs w-full">
                      <div className="space-y-1 text-fg-secondary leading-relaxed">
                        <p className="font-semibold text-fg">
                          1. Open your authenticator app and scan the QR code.
                        </p>
                        <p>
                          Compatible with Google Authenticator, Microsoft Authenticator, and any
                          RFC 6238 app (6-digit code, 30-second rotation).
                        </p>
                      </div>

                      <div className="space-y-2">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setShowManualKey((prev) => !prev)}
                        >
                          {showManualKey ? (
                            <>
                              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                              Hide key
                            </>
                          ) : (
                            <>
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              Show key
                            </>
                          )}
                        </Button>

                        {showManualKey && (
                          <div className="space-y-1">
                            <span className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                              Manual Base32 Key (Fallback)
                            </span>
                            <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-sunken p-2.5">
                              <code
                                data-testid="totp-manual-key"
                                className="font-mono text-xs font-bold tracking-wider text-accent flex-1 break-all"
                              >
                                {totpSetup.manualEntryKey}
                              </code>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => copyText(totpSetup.manualEntryKey, 'Manual key')}
                              >
                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                Copy Key
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-border flex flex-wrap items-end gap-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-fg">
                        2. Confirm 6-digit code from app
                      </span>
                      <Input
                        aria-label="Confirm TOTP 6-digit code"
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="123456"
                        autoComplete="one-time-code"
                        value={totpConfirmCode}
                        onChange={(e) =>
                          setTotpConfirmCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                        }
                        className="w-40 font-mono text-center tracking-[0.25em]"
                      />
                    </label>
                    <Button
                      variant="primary"
                      size="md"
                      loading={confirmTotp.isPending}
                      disabled={!/^\d{6}$/.test(totpConfirmCode)}
                      onClick={handleConfirmTotp}
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      Confirm &amp; Enable
                    </Button>
                    <Button
                      variant="ghost"
                      size="md"
                      loading={cancelTotp.isPending}
                      onClick={() => clearPendingTotp(true)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}

              {recoveryCodesOnce && (
                <div className="space-y-4 rounded-xl border border-danger-border bg-danger-bg/30 p-4">
                  <div className="flex items-start gap-2 text-xs text-danger">
                    <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      <strong>Save these 10 single-use recovery codes now!</strong> They will only
                      be displayed once and are hashed on the server.
                    </span>
                  </div>

                  <div
                    data-testid="totp-recovery-codes"
                    className="grid grid-cols-2 sm:grid-cols-5 gap-2"
                  >
                    {recoveryCodesOnce.map((code) => (
                      <code
                        key={code}
                        className="rounded-md border border-border bg-surface-sunken px-2.5 py-2 text-center font-mono text-xs font-semibold text-fg"
                      >
                        {code}
                      </code>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => copyText(recoveryCodesOnce.join('\n'), 'Recovery codes')}
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy All Codes
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        downloadTextFile(
                          `opspilot-recovery-codes-${activeOrgId}.txt`,
                          `OpsPilot Single-Use Recovery Codes (${activeOrgId})\nGenerated: ${new Date().toISOString()}\n\n${recoveryCodesOnce.join('\n')}\n`,
                          'text/plain',
                        )
                      }
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Download .txt
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => setRecoveryCodesOnce(null)}
                    >
                      I Have Saved My Recovery Codes
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Trusted Devices */}
      {tab === 'devices' && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Trusted Devices (7-day Email OTP bypass)</CardTitle>
              <CardDescription>
                Revoke any browser that should require a fresh 6-digit email OTP on next sign-in
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {devicesQuery.isError ? (
              <ErrorState
                message={
                  devicesQuery.error instanceof Error
                    ? devicesQuery.error.message
                    : 'Failed to load trusted devices.'
                }
                onRetry={() => void devicesQuery.refetch()}
              />
            ) : (devicesQuery.data ?? []).length === 0 ? (
              <EmptyState
                icon={<Laptop className="h-5 w-5" aria-hidden="true" />}
                title="No trusted devices"
                description="Every sign-in currently requires a fresh 6-digit email OTP code."
              />
            ) : (
              (devicesQuery.data ?? []).map((dev) => (
                <div
                  key={dev.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-elevated p-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-fg">
                        {dev.label ?? `Trusted Browser (${dev.id.slice(0, 8)})`}
                      </span>
                      {dev.current && <Badge tone="ok">Current Device</Badge>}
                    </div>
                    <p className="text-xs font-mono text-fg-muted">
                      {dev.lastUsedAt
                        ? `Last used ${formatTimestamp(dev.lastUsedAt, timezone)}`
                        : `Trusted ${formatTimestamp(dev.createdAt, timezone)}`}{' '}
                      • Expires {formatTimestamp(dev.expiresAt, timezone)}
                    </p>
                  </div>
                  <Button
                    variant="danger"
                    size="sm"
                    loading={revokeDevice.isPending}
                    onClick={() => revokeDevice.mutate(dev.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Revoke
                  </Button>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* Admin guard banner for admin-only tabs */}
      {isAdminOnlyTab && !isAdmin && (
        <Card className="border-danger-border">
          <CardContent className="p-8 text-center space-y-2">
            <ShieldAlert className="h-8 w-8 text-danger mx-auto" aria-hidden="true" />
            <h2 className="text-base font-semibold text-fg">Admin access required</h2>
            <p className="text-xs text-fg-muted">
              Only users with the <code className="font-mono text-fg">admin</code> role may manage
              roles, API keys, the remediation kill switch, or audit logs. Your role is{' '}
              <code className="font-mono text-accent">{user?.role ?? 'unknown'}</code>.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Organization & Cloud LLM Opt-In */}
      {tab === 'org' && isAdmin && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-accent" aria-hidden="true" />
                Organization &amp; LLM Privacy Policy
              </CardTitle>
              <CardDescription>
                Local Ollama is the default privacy mode. Cloud LLM routing (Groq / NVIDIA NIM)
                requires explicit tenant opt-in and always receives redacted telemetry only.
              </CardDescription>
            </div>
            <Badge tone={allowCloudLlm ? 'warn' : 'accent'}>
              {allowCloudLlm ? 'Cloud LLM Opt-In' : 'Local Ollama Default'}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            {orgQuery.isError ? (
              <ErrorState
                message={
                  orgQuery.error instanceof Error
                    ? orgQuery.error.message
                    : 'Failed to load organization settings.'
                }
                onRetry={() => void orgQuery.refetch()}
              />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface-elevated p-4">
                <div className="space-y-1 max-w-xl">
                  <p className="text-sm font-medium text-fg">
                    Allow redacted cloud LLM routing (<code className="font-mono">allowCloudLlm</code>)
                  </p>
                  <p className="text-xs text-fg-muted leading-relaxed">
                    When disabled, investigations stay strictly on local Ollama models. When
                    enabled, secrets and PII are deterministically redacted before any external
                    Groq or NVIDIA NIM API call.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2.5 text-xs font-medium text-fg cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label="Allow redacted cloud LLM routing"
                    checked={allowCloudLlm}
                    disabled={updateOrg.isPending || orgQuery.isLoading}
                    onChange={(e) =>
                      updateOrg.mutate({ allowCloudLlm: e.target.checked })
                    }
                    className="h-4 w-4 accent-accent cursor-pointer"
                  />
                  <span>{allowCloudLlm ? 'Enabled' : 'Disabled'}</span>
                </label>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Users & Roles */}
      {tab === 'users' && isAdmin && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Users &amp; Role Assignments</CardTitle>
              <CardDescription>
                Enterprise RBAC (viewer, responder/operator, approver, admin) enforced strictly on
                server endpoints
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {usersQuery.isError ? (
              <div className="p-5">
                <ErrorState
                  message={
                    usersQuery.error instanceof Error
                      ? usersQuery.error.message
                      : 'Failed to load users.'
                  }
                  onRetry={() => void usersQuery.refetch()}
                />
              </div>
            ) : (usersQuery.data?.items ?? []).length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title="No users found"
                  description="Invited organization members will appear here."
                />
              </div>
            ) : (
              (usersQuery.data?.items ?? []).map((u) => (
              <div
                key={u.id}
                className="px-5 py-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <p className="text-sm font-medium text-fg flex items-center gap-2">
                    {u.name}
                    {u.totpEnabled && (
                      <Badge tone="ok" className="text-[10px]">
                        TOTP
                      </Badge>
                    )}
                  </p>
                  <p className="text-xs font-mono text-fg-muted">{u.email}</p>
                </div>
                <Select
                  aria-label={`Role for ${u.email}`}
                  value={u.role}
                  className="w-36"
                  onChange={(e) =>
                    updateRole.mutate({ userId: u.id, role: e.target.value as Role })
                  }
                >
                  <option value="viewer">viewer</option>
                  <option value="responder">responder</option>
                  <option value="operator">operator</option>
                  <option value="approver">approver</option>
                  <option value="admin">admin</option>
                </Select>
              </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* API Keys */}
      {tab === 'apikeys' && isAdmin && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Ingestion API Keys</CardTitle>
              <CardDescription>
                Keys are HMAC-hashed at rest. Plaintext secret is shown strictly once upon creation.
              </CardDescription>
            </div>
            <Button variant="primary" size="sm" onClick={() => setKeyModalOpen(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Create API Key
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {apiKeysQuery.isError ? (
              <ErrorState
                message={
                  apiKeysQuery.error instanceof Error
                    ? apiKeysQuery.error.message
                    : 'Failed to load API keys.'
                }
                onRetry={() => void apiKeysQuery.refetch()}
              />
            ) : (apiKeysQuery.data?.items ?? []).length === 0 ? (
              <EmptyState
                title="No API keys created"
                description="Create an ingestion API key to send alerts, deploys, or telemetry events."
              />
            ) : (
              (apiKeysQuery.data?.items ?? []).map((k) => (
              <div
                key={k.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-elevated p-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium text-fg">{k.name}</span>
                    {k.revokedAt ? (
                      <Badge tone="danger">Revoked</Badge>
                    ) : (
                      <Badge tone="ok">Active</Badge>
                    )}
                  </div>
                  <p className="text-xs font-mono text-fg-muted">
                    Prefix: {k.prefix}… • Scopes: {k.scopes.join(', ')}
                  </p>
                </div>
                {!k.revokedAt && (
                  <Button variant="danger" size="sm" onClick={() => revokeKey.mutate(k.id)}>
                    Revoke
                  </Button>
                )}
              </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* Kill Switch */}
      {tab === 'safety' && isAdmin && (
        <Card className={ksEnabled ? 'border-danger-border' : 'border-border-strong'}>
          <CardHeader>
            <div>
              <CardTitle>Tenant Remediation Kill Switch ({activeOrgId})</CardTitle>
              <CardDescription>
                Immediately pauses all automated and approved remediation executions for this
                organization.
              </CardDescription>
            </div>
            <Badge tone={ksEnabled ? 'danger' : 'ok'}>
              {ksEnabled ? 'ENGAGED (HALTED)' : 'DISENGAGED (READY)'}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-fg-secondary">Audit reason</span>
              <Textarea
                value={killReason}
                onChange={(e) => setKillReason(e.target.value)}
                placeholder="e.g., Freeze remediation during scheduled maintenance window..."
              />
            </label>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <p className="text-xs text-fg-muted font-mono">
                {killSwitchQuery.isError
                  ? 'Unable to refresh kill switch state'
                  : killSwitchQuery.data?.updatedBy
                    ? `Last updated by ${killSwitchQuery.data.updatedBy}`
                    : 'Server state synchronized'}
              </p>
              <Button
                variant={ksEnabled ? 'primary' : 'danger'}
                size="md"
                loading={toggleKillSwitch.isPending}
                disabled={killReason.trim().length < 3}
                onClick={() =>
                  toggleKillSwitch.mutate(
                    { enabled: !ksEnabled, reason: killReason.trim() },
                    { onSuccess: () => setKillReason('') },
                  )
                }
              >
                <ShieldOff className="h-4 w-4" aria-hidden="true" />
                {ksEnabled ? 'Release Kill Switch' : 'Engage Kill Switch'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Audit Log + Hash-Chain Verification */}
      {tab === 'audit' && isAdmin && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Append-Only Audit Log (SHA-256 Hash-Chained)</CardTitle>
              <CardDescription>
                Tamper-evident <code className="font-mono">prevHash → entryHash</code> chain across
                logins, MFA/TOTP, role changes, approvals, and kill-switch events
              </CardDescription>
            </div>
            <Button
              variant="secondary"
              size="sm"
              loading={verifyChain.isPending}
              onClick={() =>
                verifyChain.mutate(undefined, {
                  onSuccess: (res) => setChainResult(res),
                })
              }
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Verify Hash Chain
            </Button>
          </CardHeader>
          {chainResult && (
            <div
              role="status"
              className={`mx-5 mb-3 rounded-lg border px-3.5 py-2.5 text-xs flex items-center gap-2 ${
                chainResult.valid
                  ? 'border-ok-border bg-ok-bg/60 text-ok'
                  : 'border-danger-border bg-danger-bg/60 text-danger'
              }`}
            >
              {chainResult.valid ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>
                {chainResult.valid
                  ? `Chain intact — verified ${chainResult.checkedCount} entries.`
                  : `Integrity violation at ${chainResult.brokenAtId ?? 'unknown'}: ${chainResult.reason ?? 'hash mismatch'}`}
              </span>
            </div>
          )}
          <CardContent className="divide-y divide-border p-0">
            {auditQuery.isError ? (
              <div className="p-5">
                <ErrorState
                  message={
                    auditQuery.error instanceof Error
                      ? auditQuery.error.message
                      : 'Failed to load audit logs.'
                  }
                  onRetry={() => void auditQuery.refetch()}
                />
              </div>
            ) : (auditQuery.data?.items ?? []).length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title="No audit entries yet"
                  description="Logins, MFA/TOTP actions, role changes, approvals, and kill-switch events will appear here."
                />
              </div>
            ) : (
              (auditQuery.data?.items ?? []).map((entry) => (
              <div
                key={entry.id}
                className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-fg">{entry.eventType}</span>
                    <Badge
                      tone={entry.outcome === 'denied' || entry.outcome === 'failed' ? 'danger' : 'ok'}
                      className="text-[10px]"
                    >
                      {entry.outcome}
                    </Badge>
                  </div>
                  <p className="text-fg-muted font-mono">
                    {entry.actorId} ({entry.actorRole}) → {entry.resourceType}:{entry.resourceId}
                  </p>
                  {entry.entryHash && (
                    <p className="text-[10px] font-mono text-fg-muted opacity-80">
                      {entry.prevHash.slice(0, 10)} → {entry.entryHash.slice(0, 10)}
                    </p>
                  )}
                </div>
                <span className="font-mono text-fg-muted">
                  {formatTimestamp(entry.createdAt, timezone)}
                </span>
              </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* Create Key Modal */}
      <Modal
        open={keyModalOpen}
        onClose={() => setKeyModalOpen(false)}
        title="Create Ingestion API Key"
        description="The full key value will only be displayed once after creation."
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setKeyModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={createKey.isPending}
              disabled={!newKeyName.trim()}
              onClick={handleCreateKey}
            >
              Generate Key
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-fg-secondary">Key name</span>
            <Input
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              placeholder="e.g., Production Alertmanager Webhook"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-fg-secondary">Scope</span>
            <Select
              value={newKeyScope}
              onChange={(e) => setNewKeyScope(e.target.value as ApiKey['scopes'][number])}
            >
              <option value="ingest:alerts">ingest:alerts</option>
              <option value="ingest:deploys">ingest:deploys</option>
              <option value="ingest:events">ingest:events</option>
              <option value="read:services">read:services</option>
            </Select>
          </label>
        </div>
      </Modal>

      {/* One-time plaintext key reveal modal */}
      <Modal
        open={Boolean(revealedKey)}
        onClose={() => setRevealedKey(null)}
        title="Save Your New API Key"
        description="This secret will NOT be shown again. Store it securely in your environment."
        footer={
          <Button variant="primary" size="sm" onClick={() => setRevealedKey(null)}>
            I Have Saved This Key
          </Button>
        }
      >
        <div className="flex items-center gap-2 rounded-lg border border-warn-border bg-warn-bg p-3">
          <code className="font-mono text-xs text-warn flex-1 break-all">{revealedKey}</code>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              if (revealedKey) copyText(revealedKey, 'API key');
            }}
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            Copy
          </Button>
        </div>
      </Modal>
    </div>
  );
}
