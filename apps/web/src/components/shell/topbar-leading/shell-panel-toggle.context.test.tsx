// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  ShellPanelToggle,
  ShellPanelToggleProvider,
  ShellPanelToggleSlot,
  useHasShellPagePanel,
} from './shell-panel-toggle.context';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

function PagePanel({
  isCollapsed = false,
  isExpanded = false,
  onExpand = vi.fn(),
  onToggle = vi.fn(),
  withExpand = true,
}: {
  isCollapsed?: boolean;
  isExpanded?: boolean;
  onExpand?: () => void;
  onToggle?: () => void;
  withExpand?: boolean;
}) {
  return (
    <ShellPanelToggle
      collapseLabel="Hide threads"
      expand={
        withExpand
          ? {
              collapseLabel: 'Show agent',
              expandLabel: 'Full size',
              isExpanded,
              onToggle: onExpand,
            }
          : undefined
      }
      expandLabel="Show threads"
      isCollapsed={isCollapsed}
      onToggle={onToggle}
    />
  );
}

function PagePanelFlag() {
  return (
    <span data-testid="page-panel-flag">{String(useHasShellPagePanel())}</span>
  );
}

describe('ShellPanelToggle', () => {
  it('draws the panel icon in the top bar slot and closes the panel on press', () => {
    const onToggle = vi.fn();
    render(
      <ShellPanelToggleProvider>
        <ShellPanelToggleSlot />
        <PagePanel onToggle={onToggle} />
      </ShellPanelToggleProvider>,
    );

    const toggle = screen.getByTestId('topbar-panel-toggle');
    expect(screen.getByTestId('topbar-panel-slot')).toContainElement(toggle);
    expect(toggle).toHaveAccessibleName('Hide threads');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('names the toggle for what it does next', () => {
    render(
      <ShellPanelToggleProvider>
        <ShellPanelToggleSlot />
        <PagePanel isCollapsed />
      </ShellPanelToggleProvider>,
    );

    expect(screen.getByTestId('topbar-panel-toggle')).toHaveAccessibleName(
      'Show threads',
    );
    expect(screen.getByTestId('topbar-panel-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('puts the expand icon before the panel icon while the panel is open', () => {
    const onExpand = vi.fn();
    render(
      <ShellPanelToggleProvider>
        <ShellPanelToggleSlot />
        <PagePanel onExpand={onExpand} />
      </ShellPanelToggleProvider>,
    );

    const expand = screen.getByTestId('topbar-panel-expand');
    const toggle = screen.getByTestId('topbar-panel-toggle');
    expect(expand).toHaveAccessibleName('Full size');
    // The page's panel icons are the same size as the shell's own toggles.
    expect(expand).toHaveClass('size-8', 'shrink-0');
    expect(toggle).toHaveClass('size-8', 'shrink-0');
    expect(
      expand.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(expand);
    expect(onExpand).toHaveBeenCalledTimes(1);
  });

  it('offers the way back while the panel is expanded, and no expand icon once it is closed', () => {
    const view = render(
      <ShellPanelToggleProvider>
        <ShellPanelToggleSlot />
        <PagePanel isExpanded />
      </ShellPanelToggleProvider>,
    );
    expect(screen.getByTestId('topbar-panel-expand')).toHaveAccessibleName(
      'Show agent',
    );

    view.rerender(
      <ShellPanelToggleProvider>
        <ShellPanelToggleSlot />
        <PagePanel isCollapsed />
      </ShellPanelToggleProvider>,
    );
    expect(screen.queryByTestId('topbar-panel-expand')).toBeNull();
  });

  it('tells the top bar a page panel is on screen, and removes both with the page', () => {
    const view = render(
      <ShellPanelToggleProvider>
        <ShellPanelToggleSlot />
        <PagePanelFlag />
        <PagePanel />
      </ShellPanelToggleProvider>,
    );
    expect(screen.getByTestId('page-panel-flag')).toHaveTextContent('true');

    view.rerender(
      <ShellPanelToggleProvider>
        <ShellPanelToggleSlot />
        <PagePanelFlag />
      </ShellPanelToggleProvider>,
    );
    expect(screen.getByTestId('page-panel-flag')).toHaveTextContent('false');
    expect(screen.queryByTestId('topbar-panel-toggle')).toBeNull();
    expect(screen.queryByTestId('topbar-panel-expand')).toBeNull();
  });

  it('draws nothing where the top bar has no slot', () => {
    render(
      <ShellPanelToggleProvider>
        <PagePanel />
      </ShellPanelToggleProvider>,
    );

    expect(screen.queryByTestId('topbar-panel-toggle')).toBeNull();
  });
});
