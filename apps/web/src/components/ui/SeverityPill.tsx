import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowDownCircle,
  CheckCircle2,
  Clock,
  Flame,
  HelpCircle,
  Info,
  Play,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { Severity } from '@opspilot/shared';
import { SEVERITY_META, type VisualMeta } from '@/lib/severity';
import { cn } from '@/lib/cn';

export function MetaIcon({
  iconKey,
  className,
}: {
  iconKey: VisualMeta['iconKey'];
  className?: string;
}) {
  const cls = cn('h-3.5 w-3.5 shrink-0', className);
  switch (iconKey) {
    case 'flame':
      return <Flame className={cls} aria-hidden="true" />;
    case 'alert-triangle':
      return <AlertTriangle className={cls} aria-hidden="true" />;
    case 'alert-circle':
      return <AlertCircle className={cls} aria-hidden="true" />;
    case 'arrow-down-circle':
      return <ArrowDownCircle className={cls} aria-hidden="true" />;
    case 'info':
      return <Info className={cls} aria-hidden="true" />;
    case 'check-circle':
      return <CheckCircle2 className={cls} aria-hidden="true" />;
    case 'x-circle':
      return <XCircle className={cls} aria-hidden="true" />;
    case 'clock':
      return <Clock className={cls} aria-hidden="true" />;
    case 'activity':
      return <Activity className={cls} aria-hidden="true" />;
    case 'help-circle':
      return <HelpCircle className={cls} aria-hidden="true" />;
    case 'shield-alert':
      return <ShieldAlert className={cls} aria-hidden="true" />;
    case 'play':
      return <Play className={cls} aria-hidden="true" />;
    case 'rotate-ccw':
      return <RotateCcw className={cls} aria-hidden="true" />;
  }
}

export interface SeverityPillProps {
  severity: Severity;
  className?: string;
}

/**
 * Always encodes severity via THREE channels: WCAG AA color + distinct Lucide icon + explicit text label.
 */
export function SeverityPill({ severity, className }: SeverityPillProps) {
  const meta = SEVERITY_META[severity];
  return (
    <span
      data-severity={severity}
      aria-label={`Severity: ${meta.label}`}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wide uppercase whitespace-nowrap',
        meta.className,
        className,
      )}
    >
      <MetaIcon iconKey={meta.iconKey} />
      <span>{meta.label}</span>
    </span>
  );
}
