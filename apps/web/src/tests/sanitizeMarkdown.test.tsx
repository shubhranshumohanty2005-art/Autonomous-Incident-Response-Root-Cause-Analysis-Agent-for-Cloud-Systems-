import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SafeMarkdown } from '@/components/ui/SafeMarkdown';
import {
  sanitizeMarkdownForExport,
  sanitizeUntrustedText,
  sanitizeUrl,
} from '@/lib/sanitizeMarkdown';
import { buildPostmortemMarkdown } from '@/lib/exportMarkdown';
import { SEED_MOCK_POSTMORTEMS } from '@/api/mockData';

describe('Markdown & Untrusted Text XSS Sanitization', () => {
  it('neutralizes <script>, <img>, <iframe>, and <svg> injection payloads in SafeMarkdown', () => {
    const payload = [
      '# Postmortem Notes',
      '<script>alert(1)</script>',
      'Log excerpt: <img src="x" onerror="alert(2)" /> error occurred',
      '<iframe src="https://evil.example/phish"></iframe>',
      '<svg onload="alert(3)"></svg>',
      'Click [bad link](javascript:alert(4)) or [data link](data:text/html,<script>alert(5)</script>).',
      'Safe link: [Runbook](https://docs.example.com/runbook).',
    ].join('\n');

    const { container } = render(<SafeMarkdown content={payload} />);

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('svg')).toBeNull();
    expect(container.innerHTML).not.toMatch(/onerror\s*=/i);
    expect(container.innerHTML).not.toMatch(/onload\s*=/i);
    expect(container.innerHTML).not.toMatch(/javascript:/i);
    expect(container.innerHTML).not.toMatch(/data:text\/html/i);

    // Safe link IS preserved with rel hardening
    const safeAnchor = screen.getByRole('link', { name: 'Runbook' });
    expect(safeAnchor).toHaveAttribute('href', 'https://docs.example.com/runbook');
    expect(safeAnchor).toHaveAttribute('rel', 'noopener noreferrer nofollow');

    // Dangerous links rendered as inert text (no anchor)
    expect(screen.queryByRole('link', { name: 'bad link' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'data link' })).toBeNull();
    expect(container.textContent).toContain('bad link');
  });

  it('rejects dangerous URL schemes in sanitizeUrl and allows only safe schemes', () => {
    expect(sanitizeUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeUrl('  java\tscript:alert(1)')).toBeNull();
    expect(sanitizeUrl('vbscript:msgbox(1)')).toBeNull();
    expect(sanitizeUrl('data:text/html;base64,PHNjcmlwdD4=')).toBeNull();
    expect(sanitizeUrl('//evil.example/x')).toBeNull();

    expect(sanitizeUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(sanitizeUrl('http://localhost:5174/incidents')).toBe('http://localhost:5174/incidents');
    expect(sanitizeUrl('mailto:sre@opspilot.local')).toBe('mailto:sre@opspilot.local');
    expect(sanitizeUrl('/incidents/inc-1')).toBe('/incidents/inc-1');
  });

  it('sanitizes exported postmortem markdown and untrusted log excerpts', () => {
    const poisoned = {
      ...SEED_MOCK_POSTMORTEMS[0]!,
      summary: 'Boom <script>alert(1)</script> [exploit](javascript:alert(9))',
      rootCause: '<img src=x onerror=alert(1)> bad deploy',
    };
    const md = buildPostmortemMarkdown(poisoned);
    expect(md).not.toContain('<script>');
    expect(md).not.toContain('alert(1)');
    expect(md).not.toMatch(/javascript:/i);
    expect(md).not.toContain('<img');
    expect(md).toContain('exploit');

    const cleanedLog = sanitizeUntrustedText('ERR <script>evil()</script> javascript:foo()');
    expect(cleanedLog).not.toContain('<script>');
    expect(cleanedLog).not.toContain('javascript:');
    expect(sanitizeMarkdownForExport('[x](vbscript:1)')).toBe('x');
  });
});
