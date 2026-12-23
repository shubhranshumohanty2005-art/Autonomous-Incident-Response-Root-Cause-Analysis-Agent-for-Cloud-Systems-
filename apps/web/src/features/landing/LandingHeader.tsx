import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, Github, Menu, Moon, Sun, X } from 'lucide-react';
import { useUiStore } from '@/stores/uiStore';
import { GITHUB_REPO_URL, NAV_LINKS } from './landingData';

export function LandingHeader() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const theme = useUiStore((s) => s.theme);
  const toggleTheme = useUiStore((s) => s.toggleTheme);

  return (
    <header className="sticky top-0 z-40 border-b border-border/80 bg-canvas/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <a
          href="#top"
          className="flex items-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          aria-label="OpsPilot home"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-accent/40 bg-accent-soft">
            <Activity className="h-4.5 w-4.5 text-accent" aria-hidden="true" />
          </span>
          <span className="flex flex-col">
            <span className="text-sm font-bold leading-none tracking-tight text-fg">
              OpsPilot
            </span>
            <span className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-fg-muted">
              Control Room
            </span>
          </span>
        </a>

        <nav
          aria-label="Landing page sections"
          className="hidden md:flex items-center gap-1 rounded-full border border-border/80 bg-surface/70 px-1.5 py-1"
        >
          {NAV_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="rounded-full px-3.5 py-1.5 text-xs font-medium text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="OpsPilot GitHub repository"
            title="View on GitHub"
            className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-md border border-border bg-surface text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <Github className="h-4 w-4" aria-hidden="true" />
          </a>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-border bg-surface text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <Link
            to="/login"
            className="inline-flex h-9 items-center justify-center rounded-md bg-accent px-4 text-xs sm:text-sm font-semibold text-accent-fg shadow-sm transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Sign in
          </Link>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
            aria-controls="landing-mobile-nav"
            className="inline-flex md:hidden h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-border bg-surface text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg"
          >
            {mobileMenuOpen ? (
              <X className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Menu className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {mobileMenuOpen && (
        <nav
          id="landing-mobile-nav"
          aria-label="Mobile navigation"
          className="md:hidden border-t border-border bg-surface px-4 py-3"
        >
          <div className="flex flex-col gap-1">
            {NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-md px-3 py-2 text-sm font-medium text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg"
              >
                {item.label}
              </a>
            ))}
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setMobileMenuOpen(false)}
              className="mt-1 inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm font-medium text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg"
            >
              <Github className="h-4 w-4" aria-hidden="true" />
              GitHub Repository
            </a>
          </div>
        </nav>
      )}
    </header>
  );
}
