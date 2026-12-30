import { NavLink } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Cpu,
  FileText,
  FlaskConical,
  LayoutDashboard,
  MessageSquare,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useUiStore } from '@/stores/uiStore';
import { useAuthStore } from '@/stores/authStore';
import { useActionsQuery } from '@/api/queries';
import { cn } from '@/lib/cn';

const NAV_ITEMS: Array<{
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
  showBadge?: boolean;
  adminOnly?: boolean;
}> = [
  { to: '/dashboard', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/incidents', label: 'Incidents', icon: AlertTriangle },
  { to: '/topology', label: 'Topology', icon: Network },
  { to: '/approvals', label: 'Approvals', icon: ShieldCheck, showBadge: true },
  { to: '/chat', label: 'Assistant', icon: MessageSquare },
  { to: '/postmortems', label: 'Postmortems', icon: FileText },
  { to: '/knowledge', label: 'Knowledge', icon: BookOpen },
  { to: '/evaluation', label: 'Evaluation', icon: FlaskConical },
  { to: '/models', label: 'Model Health', icon: Cpu, adminOnly: true },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function Sidebar() {
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleCollapsed = useUiStore((s) => s.toggleSidebarCollapsed);
  const user = useAuthStore((s) => s.user);
  const { data: pendingActions } = useActionsQuery({ status: 'pending' });
  const pendingCount = pendingActions?.total ?? 0;

  const content = (
    <div className="flex flex-col h-full">
      <div
        className={cn(
          'h-14 border-b border-border flex items-center px-3.5 gap-2.5 shrink-0',
          collapsed ? 'justify-center' : 'justify-between',
        )}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-accent-soft border border-accent/40 flex items-center justify-center shrink-0">
            <Activity className="h-4.5 w-4.5 text-accent" aria-hidden="true" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="text-sm font-bold tracking-tight text-fg leading-none">OpsPilot</p>
              <p className="text-[10px] font-mono text-fg-muted mt-0.5 uppercase tracking-wider">
                Control Room
              </p>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-md text-fg-muted hover:text-fg hover:bg-surface-hover cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto py-3 px-2 space-y-0.5" aria-label="Primary navigation">
        {NAV_ITEMS.filter((item) => !item.adminOnly || user?.role === 'admin').map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setSidebarOpen(false)}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                cn(
                  'group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
                  collapsed && 'justify-center px-0',
                  isActive
                    ? 'bg-accent-soft text-accent border border-accent/30'
                    : 'text-fg-secondary border border-transparent hover:bg-surface-hover hover:text-fg',
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {!collapsed && <span className="truncate flex-1">{item.label}</span>}
              {!collapsed && item.showBadge && pendingCount > 0 && (
                <span
                  aria-label={`${pendingCount} pending approvals`}
                  className="inline-flex items-center justify-center rounded-full bg-warn-bg border border-warn-border text-warn text-[10px] font-mono font-semibold px-1.5 min-w-5 h-5"
                >
                  {pendingCount}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div className="border-t border-border p-3 space-y-2 shrink-0">
        {!collapsed && user && (
          <div className="rounded-lg bg-surface-elevated border border-border px-2.5 py-2">
            <p className="text-xs font-medium text-fg truncate">{user.name}</p>
            <p className="text-[11px] font-mono text-fg-muted uppercase tracking-wide mt-0.5">
              Role: <span className="text-accent font-semibold">{user.role}</span>
            </p>
          </div>
        )}
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className={cn(
            'hidden lg:flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-fg-muted hover:text-fg hover:bg-surface-hover transition-colors cursor-pointer',
            collapsed && 'justify-center px-0',
          )}
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
          ) : (
            <>
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              <span>Collapse sidebar</span>
            </>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop rail */}
      <aside
        className={cn(
          'hidden lg:block shrink-0 bg-surface border-r border-border transition-[width] duration-200',
          collapsed ? 'w-16' : 'w-60',
        )}
      >
        <div className="sticky top-0 h-screen">{content}</div>
      </aside>

      {/* Mobile drawer */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden flex bg-black/60 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSidebarOpen(false);
          }}
        >
          <aside className="w-64 max-w-[82vw] h-full bg-surface border-r border-border shadow-2xl">
            {content}
          </aside>
        </div>
      )}
    </>
  );
}
