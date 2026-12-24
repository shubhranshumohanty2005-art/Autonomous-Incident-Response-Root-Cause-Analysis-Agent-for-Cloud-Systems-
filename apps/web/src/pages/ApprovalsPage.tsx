import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Clock,
  Copy,
  Fingerprint,
  KeyRound,
  Play,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  XCircle,
} from 'lucide-react';
import type { Action, RiskLevel } from '@opspilot/shared';
import {
  useActionsQuery,
  useApproveActionMutation,
  useIncidentsQuery,
  useRejectActionMutation,
  useServicesQuery,
} from '@/api/queries';
import { DryRunActionModal } from '@/components/actions/DryRunActionModal';
import { formatCountdown } from '@/lib/format';
import { hasRequiredRole, isSamePrincipal, requiredRoleForRisk } from '@/lib/severity';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import {
  ActionStatusPill,
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  ErrorState,
  Input,
  MockBanner,
  Modal,
  PageSkeleton,
  RiskPill,
  Select,
  Textarea,
} from '@/components/ui';

function truncateHash(hash: string): string {
  if (hash.length <= 18) return hash;
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
}

export function ApprovalsPage() {
  const [statusFilter, setStatusFilter] = useState<string>('pending');
  const [riskFilter, setRiskFilter] = useState<RiskLevel | ''>('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [approveTarget, setApproveTarget] = useState<Action | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [rejectTarget, setRejectTarget] = useState<Action | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [dryRunOpen, setDryRunOpen] = useState(false);

  const user = useAuthStore((s) => s.user);
  const canDryRun = hasRequiredRole(user?.role, 'responder');
  const killSwitchActive = useUiStore((s) => s.killSwitchActive);
  const addToast = useUiStore((s) => s.addToast);
  const approveMutation = useApproveActionMutation();
  const rejectMutation = useRejectActionMutation();

  const actionsQuery = useActionsQuery({
    status: (statusFilter || undefined) as Action['status'] | undefined,
    risk: riskFilter || undefined,
  });
  const servicesQuery = useServicesQuery();
  const incidentsQuery = useIncidentsQuery({ limit: 25 });

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  if (actionsQuery.isLoading) return <PageSkeleton cards={3} />;
  if (actionsQuery.isError) {
    return (
      <ErrorState
        message={
          actionsQuery.error instanceof Error
            ? actionsQuery.error.message
            : 'Failed to load approval queue.'
        }
        onRetry={() => void actionsQuery.refetch()}
      />
    );
  }

  const actions = actionsQuery.data?.items ?? [];
  const requiresTotpForTarget = Boolean(
    approveTarget &&
      (approveTarget.risk === 'medium' ||
        approveTarget.risk === 'high' ||
        user?.totpEnabled),
  );
  const totpValid = /^\d{6}$/.test(totpCode.trim());

  const handleCopyHash = (hash: string) => {
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(hash);
      addToast({ title: 'Action hash copied', description: truncateHash(hash), tone: 'info' });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-fg">Approvals Queue</h1>
            <MockBanner />
            {killSwitchActive && (
              <Badge tone="danger">
                <ShieldOff className="h-3 w-3" aria-hidden="true" />
                Kill Switch Engaged
              </Badge>
            )}
          </div>
          <p className="text-xs text-fg-muted mt-1">
            Approver+ authorizes low/medium risk actions; Admin authorizes high risk. Approvals are
            bound to SHA-256 <code className="font-mono">actionHash</code>, expire after 5 minutes,
            enforce separation of duties (<code className="font-mono">requester ≠ approver</code>),
            and require fresh 6-digit TOTP for medium/high risk.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="secondary"
            size="sm"
            disabled={!canDryRun}
            title={!canDryRun ? 'Requires responder/operator role or higher' : undefined}
            onClick={() => setDryRunOpen(true)}
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Dry-Run Action
          </Button>
          <Select
            aria-label="Filter by action status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-36"
          >
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="verified">Verified</option>
            <option value="expired">Expired</option>
          </Select>

          <Select
            aria-label="Filter by risk level"
            value={riskFilter}
            onChange={(e) => setRiskFilter(e.target.value as RiskLevel | '')}
            className="w-36"
          >
            <option value="">All risks</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </Select>
        </div>
      </div>

      {actions.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="h-5 w-5" aria-hidden="true" />}
          title="Approval queue is clear"
          description="No remediation actions match your current filter criteria."
        />
      ) : (
        <div className="space-y-4">
          {actions.map((action) => {
            const reqRole = requiredRoleForRisk(action.risk);
            const roleAllowed = hasRequiredRole(user?.role, reqRole);
            const selfRequested = isSamePrincipal(action.requestedBy, user);
            const allowed = roleAllowed && !selfRequested;
            const countdown = formatCountdown(action.expiresAt, nowMs);
            const isPending = action.status === 'pending';
            const hasVersions = Boolean(action.currentVersion || action.targetVersion);

            return (
              <Card key={action.id} className="border-border-strong">
                <CardContent className="p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-sm font-bold text-fg uppercase">
                          {action.type}
                        </span>
                        <RiskPill risk={action.risk} />
                        <ActionStatusPill status={action.status} />
                        <Link
                          to={`/incidents/${action.incidentId}`}
                          className="font-mono text-xs text-accent hover:underline"
                        >
                          {action.incidentId}
                        </Link>
                      </div>
                      <p className="text-xs text-fg-muted">
                        Requested by{' '}
                        <span className="font-mono text-fg-secondary">{action.requestedBy}</span> •
                        Required authority:{' '}
                        <strong className="font-mono text-fg uppercase">{reqRole}</strong>
                        {(action.risk === 'medium' || action.risk === 'high') && (
                          <span className="ml-2 text-warn font-medium">• Fresh TOTP required</span>
                        )}
                      </p>

                      {/* Action-bound version transition + SHA-256 fingerprint */}
                      <div className="flex items-center gap-2 flex-wrap pt-0.5 text-[11px] font-mono">
                        {hasVersions && (
                          <span className="inline-flex items-center gap-1 rounded border border-border bg-surface-sunken px-2 py-0.5 text-fg-secondary">
                            <span>{action.currentVersion ?? 'unknown'}</span>
                            <ArrowRight className="h-3 w-3 text-accent" aria-hidden="true" />
                            <span className="text-fg font-semibold">
                              {action.targetVersion ?? 'target'}
                            </span>
                          </span>
                        )}
                        {action.actionHash && (
                          <button
                            type="button"
                            onClick={() => handleCopyHash(action.actionHash!)}
                            aria-label={`Copy action hash for ${action.id}`}
                            title={`Action hash: ${action.actionHash}`}
                            className="inline-flex items-center gap-1.5 rounded border border-border bg-surface-sunken px-2 py-0.5 text-fg-muted hover:text-fg hover:border-border-strong cursor-pointer"
                          >
                            <Fingerprint className="h-3 w-3 text-accent" aria-hidden="true" />
                            <span>{truncateHash(action.actionHash)}</span>
                            <Copy className="h-3 w-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 flex-wrap">
                      {isPending && (
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-mono font-semibold ${
                            countdown.expired
                              ? 'border-danger-border bg-danger-bg text-danger'
                              : countdown.remainingSeconds < 120
                                ? 'border-warn-border bg-warn-bg text-warn'
                                : 'border-border bg-surface-elevated text-fg-secondary'
                          }`}
                        >
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                          {countdown.expired ? 'Expired' : `Expires ${countdown.label}`}
                        </span>
                      )}

                      {isPending && (
                        <div className="flex items-center gap-2">
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={!roleAllowed}
                            onClick={() => setRejectTarget(action)}
                          >
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            Reject
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={!allowed || countdown.expired || killSwitchActive}
                            title={
                              killSwitchActive
                                ? 'Kill switch is active'
                                : selfRequested
                                  ? 'Separation of duties: requester cannot approve own action'
                                  : !roleAllowed
                                    ? `Requires ${reqRole} role`
                                    : undefined
                            }
                            onClick={() => {
                              setTotpCode('');
                              setApproveTarget(action);
                            }}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            Approve
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>

                  {selfRequested && isPending && (
                    <div
                      role="note"
                      className="rounded-lg border border-warn-border bg-warn-bg/60 px-3 py-2 text-xs text-warn flex items-center gap-2"
                    >
                      <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Separation of duties: you requested this action, so a different approver must
                      authorize it.
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg border border-border bg-surface-sunken p-3 space-y-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                        Dry-Run Preview
                      </p>
                      <p className="text-fg-secondary">
                        {action.dryRunResult?.summary ?? 'No dry-run summary recorded.'}
                      </p>
                      <pre className="font-mono text-[11px] text-fg-muted pt-1 overflow-x-auto">
                        {JSON.stringify(action.params)}
                      </pre>
                    </div>
                    <div className="rounded-lg border border-border bg-surface-sunken p-3 space-y-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                        Rollback Plan
                      </p>
                      <p className="text-fg-secondary leading-relaxed">{action.rollbackPlan}</p>
                      {action.rejectionReason && (
                        <p className="text-danger pt-1 border-t border-border">
                          Rejected: {action.rejectionReason}
                        </p>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Approve confirmation modal with action-bound hash & fresh TOTP */}
      <Modal
        open={Boolean(approveTarget)}
        onClose={() => {
          setApproveTarget(null);
          setTotpCode('');
        }}
        title="Confirm Action-Bound Approval"
        description={
          approveTarget
            ? `Approve ${approveTarget.type.toUpperCase()} (${approveTarget.risk} risk) for incident ${approveTarget.incidentId}.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setApproveTarget(null);
                setTotpCode('');
              }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={approveMutation.isPending}
              disabled={requiresTotpForTarget && !totpValid}
              onClick={() => {
                if (!approveTarget) return;
                approveMutation.mutate(
                  {
                    id: approveTarget.id,
                    totpCode: totpCode.trim() || undefined,
                    actionHash: approveTarget.actionHash ?? undefined,
                  },
                  {
                    onSuccess: () => {
                      setApproveTarget(null);
                      setTotpCode('');
                    },
                  },
                );
              }}
            >
              Confirm Approval
            </Button>
          </>
        }
      >
        {approveTarget && (
          <div className="space-y-3.5 text-xs">
            <p className="text-fg-secondary">{approveTarget.dryRunResult?.expectedEffect}</p>

            {(approveTarget.currentVersion || approveTarget.targetVersion) && (
              <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-sunken px-3 py-2 font-mono text-[11px]">
                <span className="text-fg-muted">Version:</span>
                <span>{approveTarget.currentVersion ?? 'unknown'}</span>
                <ArrowRight className="h-3 w-3 text-accent" aria-hidden="true" />
                <span className="font-semibold text-fg">
                  {approveTarget.targetVersion ?? 'target'}
                </span>
              </div>
            )}

            {approveTarget.actionHash && (
              <div className="rounded-lg border border-border bg-surface-sunken px-3 py-2 space-y-1">
                <span className="text-[10px] uppercase tracking-wider text-fg-muted flex items-center gap-1">
                  <Fingerprint className="h-3 w-3 text-accent" aria-hidden="true" />
                  Bound SHA-256 Action Hash
                </span>
                <code className="block font-mono text-[11px] text-fg break-all">
                  {approveTarget.actionHash}
                </code>
              </div>
            )}

            <div className="rounded-lg border border-border bg-surface-sunken p-3 font-mono text-[11px]">
              {JSON.stringify(approveTarget.params, null, 2)}
            </div>

            <p className="text-fg-muted">
              <strong>Rollback plan:</strong> {approveTarget.rollbackPlan}
            </p>

            {requiresTotpForTarget && (
              <label className="block space-y-1.5 pt-2 border-t border-border">
                <span className="text-xs font-medium text-fg flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-warn" aria-hidden="true" />
                  Fresh 6-digit TOTP Authenticator Code (required for {approveTarget.risk} risk)
                </span>
                <Input
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="one-time-code"
                  aria-label="TOTP approval code"
                  placeholder="123456"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="font-mono tracking-[0.35em] text-center text-base"
                />
              </label>
            )}
          </div>
        )}
      </Modal>

      {/* Reject confirmation modal */}
      <Modal
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        title="Reject Remediation Action"
        description="Provide a reason for auditing and postmortem records."
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setRejectTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={rejectMutation.isPending}
              disabled={rejectReason.trim().length < 3}
              onClick={() => {
                if (!rejectTarget) return;
                rejectMutation.mutate(
                  { id: rejectTarget.id, reason: rejectReason.trim() },
                  {
                    onSuccess: () => {
                      setRejectTarget(null);
                      setRejectReason('');
                    },
                  },
                );
              }}
            >
              Reject Action
            </Button>
          </>
        }
      >
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-fg-secondary">Reason</span>
          <Textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Explain why this action should not execute..."
          />
        </label>
      </Modal>

      <DryRunActionModal
        open={dryRunOpen}
        onClose={() => setDryRunOpen(false)}
        incidentOptions={(incidentsQuery.data?.items ?? []).map((i) => ({
          id: i.id,
          title: i.title,
        }))}
        services={servicesQuery.data?.items ?? []}
      />
    </div>
  );
}
