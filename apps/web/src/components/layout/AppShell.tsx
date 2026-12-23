import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { CommandPalette, KillSwitchBanner, ToastContainer } from '@/components/ui';
import { useKillSwitchQuery } from '@/api/queries';
import { useUiStore } from '@/stores/uiStore';

export function AppShell() {
  const { data: killSwitch } = useKillSwitchQuery();
  const setKillSwitch = useUiStore((s) => s.setKillSwitch);

  useEffect(() => {
    if (killSwitch) {
      setKillSwitch(killSwitch.enabled, killSwitch.reason);
    }
  }, [killSwitch, setKillSwitch]);

  return (
    <div className="min-h-screen flex bg-canvas text-fg">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-accent focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-accent-fg"
      >
        Skip to main content
      </a>

      <Sidebar />

      <div className="flex-1 flex flex-col min-w-0">
        <TopBar />
        <KillSwitchBanner />
        <main id="main-content" className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          <Outlet />
        </main>
      </div>

      <CommandPalette />
      <ToastContainer />
    </div>
  );
}
