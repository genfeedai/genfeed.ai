// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  ShellPanelToggleProvider,
  useRegisterShellPanelToggle,
} from './shell-panel-toggle.context';

vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn() }) }));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@/hooks/ui/use-command-palette/use-command-palette', () => ({
  useCommandPalette: () => ({ open: vi.fn() }),
}));
vi.mock('@/hooks/ui/use-history-navigation/use-history-navigation', () => ({
  useHistoryNavigation: () => ({ canGoBack: false, canGoForward: false }),
}));

const { default: TopbarLeadingControls } = await import(
  './TopbarLeadingControls'
);

function PagePanel({
  isCollapsed,
  onToggle,
}: {
  isCollapsed: boolean;
  onToggle: () => void;
}) {
  useRegisterShellPanelToggle({
    collapseLabel: 'Hide threads',
    expandLabel: 'Show threads',
    isCollapsed,
    onToggle,
  });
  return null;
}

describe('TopbarLeadingControls', () => {
  it('draws the toggle a page registered when there is no module menu', () => {
    const onToggle = vi.fn();
    render(
      <ShellPanelToggleProvider>
        <TopbarLeadingControls
          hasHistoryControls={false}
          sidebarToggle={null}
        />
        <PagePanel isCollapsed={false} onToggle={onToggle} />
      </ShellPanelToggleProvider>,
    );

    const button = screen.getByTestId('topbar-panel-toggle');
    expect(button).toHaveAccessibleName('Hide threads');
    expect(button).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('names the toggle for what it does next', () => {
    render(
      <ShellPanelToggleProvider>
        <TopbarLeadingControls
          hasHistoryControls={false}
          sidebarToggle={null}
        />
        <PagePanel isCollapsed onToggle={vi.fn()} />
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

  it('keeps the module menu toggle when the page has a menu', () => {
    render(
      <ShellPanelToggleProvider>
        <TopbarLeadingControls
          hasHistoryControls={false}
          sidebarToggle={{ isCollapsed: false, onToggle: vi.fn() }}
        />
        <PagePanel isCollapsed={false} onToggle={vi.fn()} />
      </ShellPanelToggleProvider>,
    );

    expect(screen.getByTestId('topbar-sidebar-toggle')).toBeInTheDocument();
    expect(screen.queryByTestId('topbar-panel-toggle')).toBeNull();
  });

  it('draws no toggle when neither a menu nor a page panel exists', () => {
    render(
      <TopbarLeadingControls hasHistoryControls={false} sidebarToggle={null} />,
    );

    expect(screen.queryByTestId('topbar-panel-toggle')).toBeNull();
    expect(screen.queryByTestId('topbar-sidebar-toggle')).toBeNull();
  });
});
