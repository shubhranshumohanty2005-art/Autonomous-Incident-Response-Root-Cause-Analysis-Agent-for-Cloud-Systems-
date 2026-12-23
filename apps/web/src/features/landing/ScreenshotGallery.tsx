import { useEffect, useState } from 'react';
import { Expand, Monitor, Moon, Sun, X } from 'lucide-react';
import { useUiStore } from '@/stores/uiStore';
import { SCREENSHOT_ITEMS, type ScreenshotItem } from './landingData';
import { Reveal, SectionHeading } from './LandingMotion';

type PreviewTheme = 'auto' | 'dark' | 'light';

export function ScreenshotGallery() {
  const appTheme = useUiStore((s) => s.theme);
  const [selectedId, setSelectedId] = useState<ScreenshotItem['id']>('incident-detail');
  const [previewTheme, setPreviewTheme] = useState<PreviewTheme>('auto');
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const selectedItem =
    SCREENSHOT_ITEMS.find((item) => item.id === selectedId) ?? SCREENSHOT_ITEMS[0]!;

  const desiredTheme = previewTheme === 'auto' ? appTheme : previewTheme;
  const showingLight = desiredTheme === 'light' && Boolean(selectedItem.lightSrc);
  const activeSrc = showingLight && selectedItem.lightSrc ? selectedItem.lightSrc : selectedItem.darkSrc;
  const activeAlt = showingLight && selectedItem.altLight ? selectedItem.altLight : selectedItem.altDark;

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLightboxOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen]);

  return (
    <section
      id="screenshots"
      aria-labelledby="screenshots-heading"
      className="border-b border-border/80 bg-surface-sunken/40 py-16 sm:py-20"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <SectionHeading
              id="screenshots-heading"
              eyebrow="Product Views"
              title="Real control-room screens, zero mockups"
              description="Local captures from the OpsPilot web app running in [MOCK] Fixtures mode — showcasing dark and light themes, TOTP approval gates, and service topology."
            />

            <div
              role="group"
              aria-label="Screenshot theme preview"
              className="inline-flex self-start rounded-lg border border-border bg-surface p-1"
            >
              {(
                [
                  { id: 'auto', label: 'Match app', icon: Monitor },
                  { id: 'dark', label: 'Dark', icon: Moon },
                  { id: 'light', label: 'Light', icon: Sun },
                ] as const
              ).map(({ id, label, icon: Icon }) => {
                const active = previewTheme === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPreviewTheme(id)}
                    aria-pressed={active}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-accent-soft text-accent border border-accent/35'
                        : 'text-fg-secondary border border-transparent hover:text-fg hover:bg-surface-hover'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </Reveal>

        <Reveal delay={0.08} className="mt-8">
          {/* Tabs */}
          <div
            role="tablist"
            aria-label="Product screenshot views"
            className="flex gap-2 overflow-x-auto pb-2"
          >
            {SCREENSHOT_ITEMS.map((item) => {
              const isSelected = item.id === selectedItem.id;
              return (
                <button
                  key={item.id}
                  id={`tab-${item.id}`}
                  role="tab"
                  type="button"
                  aria-selected={isSelected}
                  aria-controls={`panel-${item.id}`}
                  onClick={() => setSelectedId(item.id)}
                  className={`shrink-0 cursor-pointer rounded-lg border px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    isSelected
                      ? 'border-accent/50 bg-accent-soft text-accent'
                      : 'border-border bg-surface text-fg-secondary hover:bg-surface-hover hover:text-fg'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Active panel */}
          <div
            id={`panel-${selectedItem.id}`}
            role="tabpanel"
            aria-labelledby={`tab-${selectedItem.id}`}
            className="mt-3 overflow-hidden rounded-xl border border-border-strong bg-surface shadow-xl shadow-black/15"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-elevated px-4 py-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <span className="h-2.5 w-2.5 rounded-full bg-danger/70" aria-hidden="true" />
                <span className="h-2.5 w-2.5 rounded-full bg-warn/70" aria-hidden="true" />
                <span className="h-2.5 w-2.5 rounded-full bg-ok/70" aria-hidden="true" />
                <span className="ml-2 truncate font-mono text-[11px] text-fg-secondary">
                  {selectedItem.title}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span className="rounded-md border border-border bg-surface-sunken px-2 py-0.5 font-mono text-[10px] text-fg-muted">
                  {desiredTheme === 'light' && !selectedItem.lightSrc
                    ? 'Dark capture available'
                    : `${showingLight ? 'Light' : 'Dark'} · ${selectedItem.fixtureNote}`}
                </span>
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  aria-label={`Expand ${selectedItem.label} screenshot`}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-surface px-2 py-1 text-[11px] font-medium text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg"
                >
                  <Expand className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Expand</span>
                </button>
              </div>
            </div>

            <div className="bg-surface-sunken p-2 sm:p-3">
              <img
                src={activeSrc}
                alt={activeAlt}
                loading="lazy"
                className="block w-full h-auto rounded-lg border border-border/70 object-contain"
              />
            </div>

            <div className="border-t border-border bg-surface px-4 py-3.5 sm:px-5">
              <p className="text-xs sm:text-sm text-fg-secondary leading-relaxed">
                {selectedItem.caption}
              </p>
            </div>
          </div>

          {/* All 6 real screenshot quick strip */}
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              {
                id: 'incident-detail' as const,
                mode: 'dark' as const,
                src: '/screenshots/incident-detail-dark.png',
                label: 'Incident Detail (Dark)',
              },
              {
                id: 'incident-detail' as const,
                mode: 'light' as const,
                src: '/screenshots/incident-detail-light.png',
                label: 'Incident Detail (Light)',
              },
              {
                id: 'approvals-totp' as const,
                mode: 'dark' as const,
                src: '/screenshots/approvals-totp-dark.png',
                label: 'Approvals TOTP (Dark)',
              },
              {
                id: 'approvals-totp' as const,
                mode: 'light' as const,
                src: '/screenshots/approvals-totp-light.png',
                label: 'Approvals TOTP (Light)',
              },
              {
                id: 'topology' as const,
                mode: 'dark' as const,
                src: '/screenshots/topology-dark.png',
                label: 'Topology (Dark)',
              },
              {
                id: 'settings-totp' as const,
                mode: 'dark' as const,
                src: '/screenshots/settings-totp-dark.png',
                label: 'TOTP Setup (Dark)',
              },
            ].map((thumb) => {
              const isCurrent = activeSrc === thumb.src;
              return (
                <button
                  key={thumb.src}
                  type="button"
                  onClick={() => {
                    setSelectedId(thumb.id);
                    setPreviewTheme(thumb.mode);
                  }}
                  aria-label={`Preview ${thumb.label}`}
                  className={`group cursor-pointer overflow-hidden rounded-lg border text-left transition-colors ${
                    isCurrent
                      ? 'border-accent bg-accent-soft/60'
                      : 'border-border bg-surface hover:border-border-strong'
                  }`}
                >
                  <div className="aspect-[16/10] w-full overflow-hidden bg-surface-sunken">
                    <img
                      src={thumb.src}
                      alt={thumb.label}
                      loading="lazy"
                      className="h-full w-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                  </div>
                  <p className="truncate px-2 py-1.5 font-mono text-[10px] text-fg-secondary">
                    {thumb.label}
                  </p>
                </button>
              );
            })}
          </div>
        </Reveal>
      </div>

      {lightboxOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${selectedItem.title} enlarged screenshot`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="relative max-h-[92vh] w-full max-w-6xl overflow-hidden rounded-xl border border-border-strong bg-surface shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border bg-surface-elevated px-4 py-2.5">
              <p className="truncate font-mono text-xs font-medium text-fg">
                {selectedItem.title} ({showingLight ? 'Light' : 'Dark'})
              </p>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                aria-label="Close enlarged screenshot"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-border bg-surface text-fg-secondary hover:bg-surface-hover hover:text-fg"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="max-h-[82vh] overflow-auto bg-surface-sunken p-3">
              <img
                src={activeSrc}
                alt={activeAlt}
                className="block w-full h-auto rounded-md border border-border"
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
