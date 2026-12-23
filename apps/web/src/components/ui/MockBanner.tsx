import { FlaskConical } from 'lucide-react';
import { env } from '@/lib/env';

export function MockBanner({ dataSource }: { dataSource?: 'live' | 'seed' | 'mock' }) {
  const showMock = env.useMocks || dataSource === 'mock';
  const showSeed = !showMock && dataSource === 'seed';
  if (!showMock && !showSeed) return null;

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border border-warn-border bg-warn-bg px-2.5 py-0.5 text-[11px] font-semibold text-warn whitespace-nowrap"
      title={
        showMock
          ? 'Frontend is running against clearly labelled mock fixtures — not live telemetry.'
          : 'Backend returned seeded demo records — not live telemetry.'
      }
    >
      <FlaskConical className="h-3 w-3 shrink-0" aria-hidden="true" />
      {showMock ? '[MOCK] Fixtures' : '[SEED] Demo Data'}
    </span>
  );
}
