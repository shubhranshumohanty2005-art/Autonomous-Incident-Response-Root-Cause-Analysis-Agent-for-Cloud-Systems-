import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Severity } from '@opspilot/shared';
import { SeverityPill } from '@/components/ui/SeverityPill';

const ALL_SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

describe('SeverityPill Accessibility', () => {
  it.each(ALL_SEVERITIES)(
    'encodes %s severity using color class, icon svg, and explicit text label',
    (severity) => {
      const { container } = render(<SeverityPill severity={severity} />);
      const pill = screen.getByLabelText(new RegExp(`Severity: ${severity}`, 'i'));
      expect(pill).toBeInTheDocument();
      expect(pill).toHaveAttribute('data-severity', severity);
      expect(pill).toHaveTextContent(new RegExp(`^${severity}$`, 'i'));
      // Icon SVG is always rendered alongside text label
      expect(container.querySelector('svg')).not.toBeNull();
    },
  );
});
