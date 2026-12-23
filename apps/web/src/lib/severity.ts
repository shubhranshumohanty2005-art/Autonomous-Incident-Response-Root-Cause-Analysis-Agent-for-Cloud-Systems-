import type {
  ActionStatus,
  HealthStatus,
  IncidentStatus,
  RiskLevel,
  Role,
  Severity,
} from '@opspilot/shared';

export interface VisualMeta {
  label: string;
  className: string;
  iconKey:
    | 'flame'
    | 'alert-triangle'
    | 'alert-circle'
    | 'arrow-down-circle'
    | 'info'
    | 'check-circle'
    | 'x-circle'
    | 'clock'
    | 'activity'
    | 'help-circle'
    | 'shield-alert'
    | 'play'
    | 'rotate-ccw';
}

export const SEVERITY_META: Record<Severity, VisualMeta> = {
  critical: {
    label: 'Critical',
    className:
      'bg-sev-critical-bg text-sev-critical border border-sev-critical-border',
    iconKey: 'flame',
  },
  high: {
    label: 'High',
    className: 'bg-sev-high-bg text-sev-high border border-sev-high-border',
    iconKey: 'alert-triangle',
  },
  medium: {
    label: 'Medium',
    className: 'bg-sev-medium-bg text-sev-medium border border-sev-medium-border',
    iconKey: 'alert-circle',
  },
  low: {
    label: 'Low',
    className: 'bg-sev-low-bg text-sev-low border border-sev-low-border',
    iconKey: 'arrow-down-circle',
  },
  info: {
    label: 'Info',
    className: 'bg-sev-info-bg text-sev-info border border-sev-info-border',
    iconKey: 'info',
  },
};

export const HEALTH_META: Record<HealthStatus, VisualMeta> = {
  healthy: {
    label: 'Healthy',
    className: 'bg-ok-bg text-ok border border-ok-border',
    iconKey: 'check-circle',
  },
  degraded: {
    label: 'Degraded',
    className: 'bg-warn-bg text-warn border border-warn-border',
    iconKey: 'alert-triangle',
  },
  down: {
    label: 'Down',
    className: 'bg-danger-bg text-danger border border-danger-border',
    iconKey: 'x-circle',
  },
  unknown: {
    label: 'Unknown',
    className: 'bg-sev-info-bg text-sev-info border border-sev-info-border',
    iconKey: 'help-circle',
  },
};

export const INCIDENT_STATUS_META: Record<IncidentStatus, VisualMeta> = {
  open: {
    label: 'Open',
    className: 'bg-sev-critical-bg text-sev-critical border border-sev-critical-border',
    iconKey: 'alert-circle',
  },
  investigating: {
    label: 'Investigating',
    className: 'bg-sev-low-bg text-sev-low border border-sev-low-border',
    iconKey: 'activity',
  },
  awaiting_approval: {
    label: 'Awaiting Approval',
    className: 'bg-warn-bg text-warn border border-warn-border',
    iconKey: 'clock',
  },
  mitigating: {
    label: 'Mitigating',
    className: 'bg-sev-low-bg text-sev-low border border-sev-low-border',
    iconKey: 'activity',
  },
  mitigated: {
    label: 'Mitigated',
    className: 'bg-sev-low-bg text-sev-low border border-sev-low-border',
    iconKey: 'shield-alert',
  },
  resolved: {
    label: 'Resolved',
    className: 'bg-ok-bg text-ok border border-ok-border',
    iconKey: 'check-circle',
  },
  inconclusive: {
    label: 'Inconclusive',
    className: 'bg-sev-info-bg text-sev-info border border-sev-info-border',
    iconKey: 'help-circle',
  },
};

export const ACTION_STATUS_META: Record<ActionStatus, VisualMeta> = {
  pending: {
    label: 'Pending',
    className: 'bg-warn-bg text-warn border border-warn-border',
    iconKey: 'clock',
  },
  approved: {
    label: 'Approved',
    className: 'bg-sev-low-bg text-sev-low border border-sev-low-border',
    iconKey: 'check-circle',
  },
  rejected: {
    label: 'Rejected',
    className: 'bg-danger-bg text-danger border border-danger-border',
    iconKey: 'x-circle',
  },
  expired: {
    label: 'Expired',
    className: 'bg-sev-info-bg text-sev-info border border-sev-info-border',
    iconKey: 'clock',
  },
  executing: {
    label: 'Executing',
    className: 'bg-sev-low-bg text-sev-low border border-sev-low-border',
    iconKey: 'play',
  },
  verified: {
    label: 'Verified',
    className: 'bg-ok-bg text-ok border border-ok-border',
    iconKey: 'check-circle',
  },
  unrecovered: {
    label: 'Unrecovered',
    className: 'bg-sev-high-bg text-sev-high border border-sev-high-border',
    iconKey: 'alert-triangle',
  },
  reverted: {
    label: 'Reverted',
    className: 'bg-sev-info-bg text-sev-info border border-sev-info-border',
    iconKey: 'rotate-ccw',
  },
  failed: {
    label: 'Failed',
    className: 'bg-danger-bg text-danger border border-danger-border',
    iconKey: 'x-circle',
  },
};

export const RISK_META: Record<RiskLevel, VisualMeta> = {
  low: {
    label: 'Low Risk',
    className: 'bg-ok-bg text-ok border border-ok-border',
    iconKey: 'info',
  },
  medium: {
    label: 'Medium Risk',
    className: 'bg-warn-bg text-warn border border-warn-border',
    iconKey: 'alert-triangle',
  },
  high: {
    label: 'High Risk',
    className: 'bg-danger-bg text-danger border border-danger-border',
    iconKey: 'shield-alert',
  },
};

export const ROLE_RANK: Record<Role, number> = {
  viewer: 1,
  operator: 2,
  responder: 2,
  approver: 3,
  admin: 4,
};

export function hasRequiredRole(userRole: Role | undefined, required: Role): boolean {
  if (!userRole) return false;
  return ROLE_RANK[userRole] >= ROLE_RANK[required];
}

export function requiredRoleForRisk(risk: RiskLevel): Role {
  if (risk === 'high') return 'admin';
  return 'approver';
}

/**
 * Separation-of-duties check (requester != approver).
 */
export function isSamePrincipal(
  requestedBy: string | null | undefined,
  user: { id?: string; email?: string } | null | undefined,
): boolean {
  if (!requestedBy || !user) return false;
  const req = requestedBy.trim().toLowerCase();
  if (user.id && req === user.id.trim().toLowerCase()) return true;
  if (user.email && req === user.email.trim().toLowerCase()) return true;
  return false;
}
