import { AlertTriangle, CheckCircle2, HelpCircle } from 'lucide-react';
import type { InvestigationVerdict } from '@/api/types';
import { cn } from '@/lib/cn';

const VERDICT_META: Record<
  InvestigationVerdict,
  { label: string; className: string; icon: typeof CheckCircle2 }
> = {
  fault: {
    label: 'Fault Confirmed',
    className: 'bg-sev-critical-bg text-sev-critical border border-sev-critical-border',
    icon: AlertTriangle,
  },
  no_incident: {
    label: 'No Incident',
    className: 'bg-ok-bg text-ok border border-ok-border',
    icon: CheckCircle2,
  },
  inconclusive: {
    label: 'Inconclusive',
    className: 'bg-warn-bg text-warn border border-warn-border',
    icon: HelpCircle,
  },
};

export function VerdictPill({
  verdict,
  className,
}: {
  verdict: InvestigationVerdict;
  className?: string;
}) {
  const meta = VERDICT_META[verdict];
  const Icon = meta.icon;
  return (
    <span
      aria-label={`Verdict: ${meta.label}`}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap',
        meta.className,
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}
