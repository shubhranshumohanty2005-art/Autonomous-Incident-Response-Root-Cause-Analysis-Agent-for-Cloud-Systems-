import type { ActionStatus, HealthStatus, IncidentStatus, RiskLevel } from '@opspilot/shared';
import {
  ACTION_STATUS_META,
  HEALTH_META,
  INCIDENT_STATUS_META,
  RISK_META,
} from '@/lib/severity';
import { cn } from '@/lib/cn';
import { MetaIcon } from './SeverityPill';

function Pill({
  label,
  iconKey,
  toneClass,
  ariaPrefix,
  className,
}: {
  label: string;
  iconKey: Parameters<typeof MetaIcon>[0]['iconKey'];
  toneClass: string;
  ariaPrefix: string;
  className?: string;
}) {
  return (
    <span
      aria-label={`${ariaPrefix}: ${label}`}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap',
        toneClass,
        className,
      )}
    >
      <MetaIcon iconKey={iconKey} />
      <span>{label}</span>
    </span>
  );
}

export function HealthPill({ status, className }: { status: HealthStatus; className?: string }) {
  const meta = HEALTH_META[status];
  return (
    <Pill
      label={meta.label}
      iconKey={meta.iconKey}
      toneClass={meta.className}
      ariaPrefix="Health"
      className={className}
    />
  );
}

export function IncidentStatusPill({
  status,
  className,
}: {
  status: IncidentStatus;
  className?: string;
}) {
  const meta = INCIDENT_STATUS_META[status];
  return (
    <Pill
      label={meta.label}
      iconKey={meta.iconKey}
      toneClass={meta.className}
      ariaPrefix="Status"
      className={className}
    />
  );
}

export function ActionStatusPill({
  status,
  className,
}: {
  status: ActionStatus;
  className?: string;
}) {
  const meta = ACTION_STATUS_META[status];
  return (
    <Pill
      label={meta.label}
      iconKey={meta.iconKey}
      toneClass={meta.className}
      ariaPrefix="Action status"
      className={className}
    />
  );
}

export function RiskPill({ risk, className }: { risk: RiskLevel; className?: string }) {
  const meta = RISK_META[risk];
  return (
    <Pill
      label={meta.label}
      iconKey={meta.iconKey}
      toneClass={meta.className}
      ariaPrefix="Risk"
      className={className}
    />
  );
}
