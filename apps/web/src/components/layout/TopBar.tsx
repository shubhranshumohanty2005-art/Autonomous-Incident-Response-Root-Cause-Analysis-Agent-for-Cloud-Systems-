import { useNavigate } from 'react-router-dom';
import {
  Building2,
  Clock,
  Cloud,
  Cpu,
  LogOut,
  Menu,
  Moon,
  Search,
  ShieldCheck,
  ShieldOff,
  Sun,
} from 'lucide-react';
import { useUiStore } from '@/stores/uiStore';
import { useAuthStore } from '@/stores/authStore';
import { apiClient } from '@/api/client';
import { signOutFirebase } from '@/lib/firebase';
import { disconnectSocket } from '@/lib/socket';
import { Badge, Button, MockBanner } from '@/components/ui';

export function TopBar() {
  const theme = useUiStore((s) => s.theme);
  const toggleTheme = useUiStore((s) => s.toggleTheme);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const killSwitchActive = useUiStore((s) => s.killSwitchActive);
  const timezone = useUiStore((s) => s.timezone);
  const addToast = useUiStore((s) => s.addToast);
  const user = useAuthStore((s) => s.user);
  const organization = useAuthStore((s) => s.organization);
  const clearSession = useAuthStore((s) => s.clearSession);
  const navigate = useNavigate();

  const activeOrgId = organization?.id ?? user?.orgId ?? 'org-default';
  const cloudOptIn = Boolean(organization?.allowCloudLlm);

  const handleLogout = async () => {
    disconnectSocket();
    try {
      await apiClient.logout();
    } catch {
      // Clear local session regardless of network failure
    }
    await signOutFirebase();
    clearSession();
    addToast({ title: 'Signed out', tone: 'info' });
    navigate('/login');
  };

  return (
    <header className="sticky top-0 z-30 h-14 bg-surface/95 backdrop-blur-sm border-b border-border px-4 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 -ml-2 rounded-md text-fg-secondary hover:bg-surface-hover hover:text-fg cursor-pointer"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="flex items-center gap-2 rounded-lg border border-border bg-surface-sunken px-3 h-8.5 text-xs text-fg-muted hover:text-fg hover:border-border-strong transition-colors w-44 sm:w-64 cursor-pointer"
          aria-label="Open command palette"
        >
          <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate flex-1 text-left">Search or jump...</span>
          <kbd className="hidden sm:inline-flex items-center rounded border border-border bg-surface-elevated px-1.5 py-0.5 text-[10px] font-mono">
            Ctrl+K
          </kbd>
        </button>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <MockBanner />

        {user && (
          <>
            <span
              className="hidden lg:inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-elevated px-2 py-1 text-[11px] font-mono text-fg-secondary"
              title={`Active tenant: ${organization?.name ?? activeOrgId}`}
              aria-label={`Tenant ${activeOrgId}`}
            >
              <Building2 className="h-3 w-3 text-accent" aria-hidden="true" />
              <span className="max-w-28 truncate">{activeOrgId}</span>
            </span>

            <Badge
              tone={cloudOptIn ? 'warn' : 'accent'}
              className="hidden xl:inline-flex"
              title={
                cloudOptIn
                  ? 'Organization opted into redacted cloud LLM routing (Groq/NVIDIA)'
                  : 'Default local privacy mode (Ollama)'
              }
            >
              {cloudOptIn ? (
                <>
                  <Cloud className="h-3 w-3" aria-hidden="true" />
                  Cloud Opt-In
                </>
              ) : (
                <>
                  <Cpu className="h-3 w-3" aria-hidden="true" />
                  Local Ollama
                </>
              )}
            </Badge>
          </>
        )}

        <Badge tone={killSwitchActive ? 'danger' : 'ok'} className="hidden md:inline-flex">
          {killSwitchActive ? (
            <>
              <ShieldOff className="h-3 w-3" aria-hidden="true" />
              Kill Switch ON
            </>
          ) : (
            <>
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              Guardrails Active
            </>
          )}
        </Badge>

        <span
          className="hidden xl:inline-flex items-center gap-1 rounded-md border border-border bg-surface-elevated px-2 py-1 text-[11px] font-mono text-fg-muted"
          title="Display timezone"
        >
          <Clock className="h-3 w-3" aria-hidden="true" />
          {timezone}
        </span>

        <Button
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {theme === 'dark' ? (
            <Sun className="h-4 w-4 text-warn" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4 text-fg-secondary" aria-hidden="true" />
          )}
        </Button>

        {user && (
          <Button
            variant="ghost"
            size="sm"
            onClick={handleLogout}
            aria-label="Sign out"
            className="text-fg-secondary"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Sign out</span>
          </Button>
        )}
      </div>
    </header>
  );
}
