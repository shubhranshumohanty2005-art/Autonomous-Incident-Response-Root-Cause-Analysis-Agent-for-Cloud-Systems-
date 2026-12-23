import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, ShieldCheck, ShieldOff, XCircle } from 'lucide-react';
import type { Action, RiskLevel } from '@opspilot/shared';
import {
  useActionsQuery,
  useApproveActionMutation,
  useRejectActionMutation,
} from '@/api/queries';
import { formatCountdown } from '@/lib/format';
import { hasRequiredRole, requiredRoleForRisk } from '@/lib/severity';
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
  MockBanner,
  Modal,
  PageSkeleton,
  RiskPill,
  Select,
  Textarea,
} from '@/components/ui';

export function ApprovalsPage() {
  const [statusFilter, setStatusFilter] = useState<string>('pending');
  const [riskFilter, setRiskFilter] = useState<RiskLevel | ''>('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [approveTarget, setApproveTarget] = useState<Action | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Action | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const user = useAuthStore((s) => s.user);
  const killSwitchActive = useUiStore((s) => s.killSwitchActive);
  const approveMutation = useApproveActionMutation();
  const rejectMutation = useRejectActionMutation();

  const actionsQuery = useActionsQuery({
    status: (statusFilter || undefined) as Action['status'] | undefined,
    risk: riskFilter || undefined,
  });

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
            Operator+ approves low/medium risk actions. Admin approves high risk actions. All
            pending requests expire after 15 minutes.
          </p>
        </div>

        <div className="flex items-center gap-2">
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
            const allowed = hasRequiredRole(user?.role, reqRole);
            const countdown = formatCountdown(action.expiresAt, nowMs);
            const isPending = action.status === 'pending';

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
                        Requested by <span className="font-mono text-fg-secondary">{action.requestedBy}</span> •
                        Required authority:{' '}
                        <strong className="font-mono text-fg uppercase">{reqRole}</strong>
                      </p>
                    </div>

                    <div className="flex items-center gap-3 flex-wrap">
                      {isPending && (
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-mono font-semibold ${
                            countdown.expired
                              ? 'border-danger-border bg-danger-bg text-danger'
                              : countdown.remainingSeconds < 180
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
                            disabled={!allowed}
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
                                : !allowed
                                  ? `Requires ${reqRole} role`
                                  : undefined
                            }
                            onClick={() => setApproveTarget(action)}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            Approve
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>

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

      {/* Approve confirmation modal */}
      <Modal
        open={Boolean(approveTarget)}
        onClose={() => setApproveTarget(null)}
        title="Confirm Remediation Approval"
        description={
          approveTarget
            ? `Approve ${approveTarget.type.toUpperCase()} (${approveTarget.risk} risk) for incident ${approveTarget.incidentId}.`
            : undefined
        }
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setApproveTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={approveMutation.isPending}
              onClick={() => {
                if (!approveTarget) return;
                approveMutation.mutate(approveTarget.id, {
                  onSuccess: () => setApproveTarget(null),
                });
              }}
            >
              Confirm Approval
            </Button>
          </>
        }
      >
        {approveTarget && (
          <div className="space-y-3 text-xs">
            <p className="text-fg-secondary">{approveTarget.dryRunResult?.expectedEffect}</p>
            <div className="rounded-lg border border-border bg-surface-sunken p-3 font-mono text-[11px]">
              {JSON.stringify(approveTarget.params, null, 2)}
            </div>
            <p className="text-fg-muted">
              <strong>Rollback plan:</strong> {approveTarget.rollbackPlan}
            </p>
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
    </div>
  );
}
