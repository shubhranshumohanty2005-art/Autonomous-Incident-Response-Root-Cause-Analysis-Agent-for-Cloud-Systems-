import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BookOpen,
  Cpu,
  FileText,
  FlaskConical,
  LayoutDashboard,
  MessageSquare,
  Moon,
  Network,
  Search,
  Settings,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { cn } from '@/lib/cn';

interface CommandItem {
  id: string;
  label: string;
  group: 'Navigation' | 'Actions';
  hint?: string;
  keywords?: string;
  icon: typeof LayoutDashboard;
  run: () => void;
}

export function CommandPalette() {
  const open = useUiStore((s) => s.commandPaletteOpen);
  const setOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const toggleTheme = useUiStore((s) => s.toggleTheme);
  const theme = useUiStore((s) => s.theme);
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const items = useMemo<CommandItem[]>(
    () => [
      {
        id: 'nav-overview',
        label: 'Go to Overview',
        group: 'Navigation',
        hint: 'G O',
        keywords: 'home health kpi dashboard',
        icon: LayoutDashboard,
        run: () => navigate('/dashboard'),
      },
      {
        id: 'nav-incidents',
        label: 'Go to Incidents',
        group: 'Navigation',
        keywords: 'alerts outage list search',
        icon: AlertTriangle,
        run: () => navigate('/incidents'),
      },
      {
        id: 'nav-topology',
        label: 'Go to Topology Graph',
        group: 'Navigation',
        keywords: 'services dependencies blast radius flow',
        icon: Network,
        run: () => navigate('/topology'),
      },
      {
        id: 'nav-approvals',
        label: 'Go to Approvals Queue',
        group: 'Navigation',
        keywords: 'remediation pending rollback scale',
        icon: ShieldCheck,
        run: () => navigate('/approvals'),
      },
      {
        id: 'nav-chat',
        label: 'Go to Assistant Chat',
        group: 'Navigation',
        keywords: 'ai question stream citations',
        icon: MessageSquare,
        run: () => navigate('/chat'),
      },
      {
        id: 'nav-postmortems',
        label: 'Go to Postmortems',
        group: 'Navigation',
        keywords: 'blameless markdown export followups',
        icon: FileText,
        run: () => navigate('/postmortems'),
      },
      {
        id: 'nav-knowledge',
        label: 'Go to Knowledge Base',
        group: 'Navigation',
        keywords: 'runbooks rag search chunk',
        icon: BookOpen,
        run: () => navigate('/knowledge'),
      },
      {
        id: 'nav-eval',
        label: 'Go to Evaluation Benchmarks',
        group: 'Navigation',
        keywords: 'accuracy metrics comparison',
        icon: FlaskConical,
        run: () => navigate('/evaluation'),
      },
      ...(user?.role === 'admin'
        ? [
            {
              id: 'nav-models',
              label: 'Go to Model Health',
              group: 'Navigation' as const,
              keywords: 'llm failover probes overrides groq nvidia ollama',
              icon: Cpu,
              run: () => navigate('/models'),
            },
          ]
        : []),
      {
        id: 'nav-settings',
        label: 'Go to Settings',
        group: 'Navigation',
        keywords: 'users roles api keys kill switch trusted devices',
        icon: Settings,
        run: () => navigate('/settings'),
      },
      {
        id: 'act-theme',
        label: theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme',
        group: 'Actions',
        keywords: 'appearance color mode contrast',
        icon: theme === 'dark' ? Sun : Moon,
        run: () => toggleTheme(),
      },
    ],
    [navigate, theme, toggleTheme, user?.role],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        (item.keywords ?? '').toLowerCase().includes(q),
    );
  }, [items, query]);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!open);
      } else if (e.key === 'Escape' && open) {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [open, setOpen]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  if (!open) return null;

  const execute = (item: CommandItem) => {
    item.run();
    setOpen(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="w-full max-w-xl rounded-xl border border-border-strong bg-surface shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-border">
          <Search className="h-4 w-4 text-fg-muted shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && filtered[activeIndex]) {
                e.preventDefault();
                execute(filtered[activeIndex]);
              }
            }}
            placeholder="Type a command or search screens..."
            aria-label="Search commands"
            className="w-full bg-transparent text-sm text-fg placeholder:text-fg-muted focus:outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center rounded border border-border bg-surface-elevated px-1.5 py-0.5 text-[10px] font-mono text-fg-muted">
            ESC
          </kbd>
        </div>
        <ul className="max-h-80 overflow-y-auto py-2" role="listbox" aria-label="Commands">
          {filtered.length === 0 ? (
            <li className="px-4 py-8 text-center text-xs text-fg-muted">
              No commands match &ldquo;{query}&rdquo;.
            </li>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const selected = idx === activeIndex;
              return (
                <li key={item.id} role="option" aria-selected={selected}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => execute(item)}
                    className={cn(
                      'w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left text-sm cursor-pointer transition-colors',
                      selected ? 'bg-accent-soft text-accent' : 'text-fg hover:bg-surface-hover',
                    )}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="truncate font-medium">{item.label}</span>
                    </span>
                    <span className="text-[11px] text-fg-muted shrink-0">{item.group}</span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
