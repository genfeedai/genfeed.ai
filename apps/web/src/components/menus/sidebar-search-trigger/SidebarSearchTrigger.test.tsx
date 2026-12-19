import { CommandPaletteProvider } from '@genfeedai/contexts/features/command-palette.provider';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useCommandPalette } from '@/hooks/ui/use-command-palette/use-command-palette';
import SidebarSearchTrigger from './SidebarSearchTrigger';

function PaletteState() {
  const { state } = useCommandPalette();
  return <output>{state.isOpen ? 'Palette open' : 'Palette closed'}</output>;
}

describe('SidebarSearchTrigger', () => {
  it('opens the same provider used by the keyboard shortcut', () => {
    render(
      <CommandPaletteProvider>
        <SidebarSearchTrigger />
        <PaletteState />
      </CommandPaletteProvider>,
    );
    const trigger = screen.getByRole('button', {
      name: 'Open command palette',
    });
    expect(trigger).toHaveTextContent(/^Search$/);
    fireEvent.click(trigger);
    expect(screen.getByText('Palette open')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(screen.getByText('Palette closed')).toBeInTheDocument();
  });
});
