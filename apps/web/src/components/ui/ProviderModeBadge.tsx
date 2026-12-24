import { Badge } from './Badge';

export interface ProviderModeBadgeProps {
  provider?: string | null;
  model?: string | null;
}

const LIVE_PROVIDERS = new Set(['groq', 'nvidia', 'ollama']);

/**
 * Clearly distinguishes live model responses from recorded fixtures and local fallbacks.
 */
export function ProviderModeBadge({ provider, model }: ProviderModeBadgeProps) {
  const norm = (provider ?? '').trim().toLowerCase();
  const normModel = (model ?? '').trim().toLowerCase();

  if (norm === 'recorded' || normModel.includes('recorded') || normModel.includes('stub')) {
    return (
      <Badge tone="warn" className="text-[10px] font-mono uppercase">
        Recorded
      </Badge>
    );
  }
  if (LIVE_PROVIDERS.has(norm)) {
    return (
      <Badge tone="ok" className="text-[10px] font-mono uppercase">
        Live
      </Badge>
    );
  }
  if (!norm) {
    return null;
  }
  return (
    <Badge tone="neutral" className="text-[10px] font-mono uppercase">
      Local
    </Badge>
  );
}
