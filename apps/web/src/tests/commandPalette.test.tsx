import { describe, expect, it, beforeEach } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { CommandPalette } from '@/components/ui/CommandPalette';
import { renderWithProviders, resetUiStore } from './testUtils';

describe('CommandPalette (Ctrl+K)', () => {
  beforeEach(() => {
    resetUiStore();
  });

  it('opens on Ctrl+K, filters commands, navigates, and closes on Escape', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <CommandPalette />
        <Routes>
          <Route path="/" element={<div>Home View</div>} />
          <Route path="/topology" element={<div>Topology View</div>} />
        </Routes>
      </>,
      { route: '/' },
    );

    expect(screen.queryByRole('dialog', { name: /Command palette/i })).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: /Command palette/i })).toBeInTheDocument();

    const search = screen.getByLabelText('Search commands');
    await user.type(search, 'topology');

    expect(screen.getByRole('button', { name: /Go to Topology Graph/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Go to Topology Graph/i }));

    expect(screen.getByText('Topology View')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /Command palette/i })).not.toBeInTheDocument();

    // Open again and close via Escape
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: /Command palette/i })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /Command palette/i })).not.toBeInTheDocument();
  });
});
