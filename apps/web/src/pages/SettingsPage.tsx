import { useState } from 'react';
import {
  Copy,
  KeyRound,
  Laptop,
  Lock,
  Plus,
  ScrollText,
  ShieldAlert,
  ShieldOff,
  Trash2,
  Users,
} from 'lucide-react';
import type { ApiKey, Role } from '@opspilot/shared';
import {
  useApiKeysQuery,
  useAuditLogsQuery,
  useCreateApiKeyMutation,
  useKillSwitchQuery,
  useRevokeApiKeyMutation,
  useRevokeTrustedDeviceMutation,
  useToggleKillSwitchMutation,
  useTrustedDevicesQuery,
  useUpdateUserRoleMutation,
  useUsersQuery,
} from '@/api/queries';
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
  Input,
  MockBanner,
  Modal,
  Select,
  Textarea,
} from '@/components/ui';

type SettingsTab = 'devices' | 'users' | 'apikeys' | 'safety' | 'audit';

export function SettingsPage() {
  const user = useAuthStore((s) => s.user);
  const isAdmin = hasRequiredRole(user?.role, 'admin');
  const timezone = useUiStore((s) => s.timezone);
  const addToast = useUiStore((s) => s.addToast);

  const [tab, setTab] = useState<SettingsTab>('devices');
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyScope, setNewKeyScope] = useState<ApiKey['scopes'][number]>('ingest:alerts');
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [killReason, setKillReason] = useState('');

  const devicesQuery = useTrustedDevicesQuery();
  const revokeDevice = useRevokeTrustedDeviceMutation();
  const usersQuery = useUsersQuery(isAdmin);
  const updateRole = useUpdateUserRoleMutation();
  const apiKeysQuery = useApiKeysQuery(isAdmin);
  const createKey = useCreateApiKeyMutation();
  const revokeKey = useRevokeApiKeyMutation();
  const killSwitchQuery = useKillSwitchQuery();
  const toggleKillSwitch = useToggleKillSwitchMutation();
  const auditQuery = useAuditLogsQuery(isAdmin);

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof Laptop; adminOnly?: boolean }> = [
    { id: 'devices', label: 'Trusted Devices', icon: Laptop },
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

  const ksEnabled = killSwitchQuery.data?.enabled ?? false;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-fg">Settings &amp; Administration</h1>
            <MockBanner />
          </div>
          <p className="text-xs text-fg-muted mt-1">
            Manage trusted 2FA devices, RBAC roles, ingestion API keys, and global remediation
            safety controls.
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
              onClick={() => setTab(t.id)}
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
            {(devicesQuery.data ?? []).length === 0 ? (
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
                      <span className="text-sm font-medium text-fg">{dev.label}</span>
                      {dev.current && <Badge tone="ok">Current Device</Badge>}
                    </div>
                    <p className="text-xs font-mono text-fg-muted">
                      Last used {formatTimestamp(dev.lastUsedAt, timezone)} • Expires{' '}
                      {formatTimestamp(dev.expiresAt, timezone)}
                    </p>
                  </div>
                  <Button
                    variant="danger"
                    size="sm"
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
      {tab !== 'devices' && !isAdmin && (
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

      {/* Users & Roles */}
      {tab === 'users' && isAdmin && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Users &amp; Role Assignments</CardTitle>
              <CardDescription>RBAC enforced strictly on server endpoints</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {(usersQuery.data?.items ?? []).map((u) => (
              <div
                key={u.id}
                className="px-5 py-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <p className="text-sm font-medium text-fg">{u.name}</p>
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
                  <option value="operator">operator</option>
                  <option value="admin">admin</option>
                </Select>
              </div>
            ))}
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
            {(apiKeysQuery.data?.items ?? []).map((k) => (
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
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => revokeKey.mutate(k.id)}
                  >
                    Revoke
                  </Button>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Kill Switch */}
      {tab === 'safety' && isAdmin && (
        <Card className={ksEnabled ? 'border-danger-border' : 'border-border-strong'}>
          <CardHeader>
            <div>
              <CardTitle>Global Remediation Kill Switch</CardTitle>
              <CardDescription>
                Immediately pauses all automated and approved remediation executions across every
                service.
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
                Last updated by {killSwitchQuery.data?.updatedBy ?? 'system'}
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

      {/* Audit Log */}
      {tab === 'audit' && isAdmin && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Append-Only Audit Log</CardTitle>
              <CardDescription>Security, RBAC, approval, and kill-switch events</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {(auditQuery.data?.items ?? []).map((entry) => (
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
                </div>
                <span className="font-mono text-fg-muted">
                  {formatTimestamp(entry.createdAt, timezone)}
                </span>
              </div>
            ))}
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
              if (revealedKey && navigator.clipboard) {
                void navigator.clipboard.writeText(revealedKey);
                addToast({ title: 'API key copied to clipboard', tone: 'info' });
              }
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
