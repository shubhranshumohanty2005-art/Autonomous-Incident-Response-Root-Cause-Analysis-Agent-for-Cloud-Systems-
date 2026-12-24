import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ProviderModeBadge } from '@/components/ui';

describe('ProviderModeBadge', () => {
  it('labels recorded provider and stub models as Recorded', () => {
    const { rerender } = render(<ProviderModeBadge provider="recorded" model="fixture-v1" />);
    expect(screen.getByText('Recorded')).toBeInTheDocument();

    rerender(<ProviderModeBadge provider="local" model="mock-contract-stub" />);
    expect(screen.getByText('Recorded')).toBeInTheDocument();
  });

  it('labels groq, nvidia, and ollama providers as Live', () => {
    const { rerender } = render(<ProviderModeBadge provider="groq" model="openai/gpt-oss-20b" />);
    expect(screen.getByText('Live')).toBeInTheDocument();

    rerender(<ProviderModeBadge provider="nvidia" model="nvidia/nemotron-3" />);
    expect(screen.getByText('Live')).toBeInTheDocument();

    rerender(<ProviderModeBadge provider="ollama" model="qwen2.5:3b" />);
    expect(screen.getByText('Live')).toBeInTheDocument();
  });

  it('labels deterministic local fallbacks as Local', () => {
    render(<ProviderModeBadge provider="local" model="deterministic-scorer" />);
    expect(screen.getByText('Local')).toBeInTheDocument();
  });
});
