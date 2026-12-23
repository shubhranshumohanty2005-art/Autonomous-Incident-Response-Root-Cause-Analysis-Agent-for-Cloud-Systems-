import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useUiStore, type ToastItem } from '@/stores/uiStore';
import { cn } from '@/lib/cn';

const toneStyles: Record<ToastItem['tone'], string> = {
  info: 'border-accent/50 bg-surface-elevated text-fg',
  success: 'border-ok-border bg-ok-bg text-fg',
  warning: 'border-warn-border bg-warn-bg text-fg',
  error: 'border-danger-border bg-danger-bg text-fg',
};

function ToastIcon({ tone }: { tone: ToastItem['tone'] }) {
  const cls = 'h-4 w-4 shrink-0 mt-0.5';
  switch (tone) {
    case 'success':
      return <CheckCircle2 className={cn(cls, 'text-ok')} aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle className={cn(cls, 'text-warn')} aria-hidden="true" />;
    case 'error':
      return <XCircle className={cn(cls, 'text-danger')} aria-hidden="true" />;
    default:
      return <Info className={cn(cls, 'text-accent')} aria-hidden="true" />;
  }
}

export function ToastContainer() {
  const toasts = useUiStore((s) => s.toasts);
  const dismissToast = useUiStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-full max-w-sm pointer-events-none px-4 sm:px-0"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className={cn(
            'pointer-events-auto flex items-start gap-3 rounded-lg border px-4 py-3 shadow-xl backdrop-blur-sm',
            toneStyles[toast.tone],
          )}
        >
          <ToastIcon tone={toast.tone} />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-fg">{toast.title}</p>
            {toast.description && (
              <p className="text-xs text-fg-secondary mt-0.5">{toast.description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            aria-label="Dismiss notification"
            className="text-fg-muted hover:text-fg cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
