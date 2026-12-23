import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export type BadgeTone = 'neutral' | 'accent' | 'ok' | 'warn' | 'danger';

const toneMap: Record<BadgeTone, string> = {
  neutral: 'bg-surface-elevated text-fg-secondary border border-border',
  accent: 'bg-accent-soft text-accent border border-accent/35',
  ok: 'bg-ok-bg text-ok border border-ok-border',
  warn: 'bg-warn-bg text-warn border border-warn-border',
  danger: 'bg-danger-bg text-danger border border-danger-border',
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

export function Badge({ className, tone = 'neutral', ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap',
        toneMap[tone],
        className,
      )}
      {...props}
    />
  );
}
