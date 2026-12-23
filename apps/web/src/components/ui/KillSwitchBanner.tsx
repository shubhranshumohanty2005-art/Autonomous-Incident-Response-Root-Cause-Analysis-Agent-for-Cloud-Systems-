import { ShieldOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useUiStore } from '@/stores/uiStore';

export function KillSwitchBanner() {
  const active = useUiStore((s) => s.killSwitchActive);
  const reason = useUiStore((s) => s.killSwitchReason);

  if (!active) return null;

  return (
    <div
      role="alert"
      className="bg-danger-bg border-b border-danger-border px-4 py-2 text-xs text-danger flex items-center justify-between gap-3 flex-wrap"
    >
      <div className="flex items-center gap-2 font-medium">
        <ShieldOff className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          <strong>KILL SWITCH ACTIVE:</strong> All automated remediation executions are currently
          halted.{reason ? ` Reason: ${reason}` : ''}
        </span>
      </div>
      <Link
        to="/settings"
        className="underline font-semibold hover:opacity-80 whitespace-nowrap"
      >
        Manage in Settings
      </Link>
    </div>
  );
}
