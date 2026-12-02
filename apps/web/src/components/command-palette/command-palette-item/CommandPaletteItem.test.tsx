import type { ICommand } from '@genfeedai/contracts/interfaces/ui/command-palette.interface';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CommandPaletteItem } from '@/components/command-palette/command-palette-item/CommandPaletteItem';

const clientSurface = vi.hoisted(() => ({ isDesktop: true }));

vi.mock('@/hooks/ui/use-is-desktop-client/use-is-desktop-client', () => ({
  useIsDesktopClient: () => clientSurface.isDesktop,
}));

const baseCommand: ICommand = {
  action: vi.fn(),
  category: 'actions',
  id: 'cmd-1',
  label: 'Test Command',
};

function CommandIcon({ className }: { className?: string }) {
  return <svg data-testid="command-icon" className={className} />;
}

describe('CommandPaletteItem', () => {
  it('renders command label and description', () => {
    render(
      <CommandPaletteItem
        command={{ ...baseCommand, description: 'Do something' }}
        isSelected={false}
        onClick={vi.fn()}
      />,
    );

    expect(screen.getByText('Test Command')).toBeInTheDocument();
    expect(screen.getByText('Do something')).toBeInTheDocument();
  });

  it('renders a React icon component', () => {
    render(
      <CommandPaletteItem
        command={{ ...baseCommand, icon: CommandIcon }}
        isSelected={false}
        onClick={vi.fn()}
      />,
    );

    expect(screen.getByTestId('command-icon')).toBeInTheDocument();
  });

  it('renders an icon element a page already has', () => {
    render(
      <CommandPaletteItem
        command={{ ...baseCommand, icon: <CommandIcon /> }}
        isSelected={false}
        onClick={vi.fn()}
      />,
    );

    expect(screen.getByTestId('command-icon')).toBeInTheDocument();
  });

  it('renders a string icon gracefully', () => {
    render(
      <CommandPaletteItem
        command={{ ...baseCommand, icon: '🎯' }}
        isSelected={false}
        onClick={vi.fn()}
      />,
    );

    expect(screen.getByText('🎯')).toBeInTheDocument();
  });

  it('hides keyboard shortcuts outside the desktop app', () => {
    clientSurface.isDesktop = false;
    render(
      <CommandPaletteItem
        command={{ ...baseCommand, shortcut: ['⌘', 'K'] }}
        isSelected={false}
        onClick={vi.fn()}
      />,
    );
    clientSurface.isDesktop = true;

    expect(screen.queryByText('⌘')).toBeNull();
  });

  it('shows keyboard shortcut keys', () => {
    render(
      <CommandPaletteItem
        command={{ ...baseCommand, shortcut: ['⌘', 'K'] }}
        isSelected={false}
        onClick={vi.fn()}
      />,
    );

    expect(screen.getByText('⌘')).toBeInTheDocument();
    expect(screen.getByText('K')).toBeInTheDocument();
  });

  it('calls onClick when clicked', () => {
    const activateCommandPaletteItem = vi.fn();
    render(
      <CommandPaletteItem
        command={baseCommand}
        isSelected={false}
        onClick={activateCommandPaletteItem}
      />,
    );

    fireEvent.click(screen.getByRole('button'));
    expect(activateCommandPaletteItem).toHaveBeenCalledTimes(1);
  });
});
