// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  ShellPanelToggle,
  ShellPanelToggleProvider,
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
  isCollapsed = false,
  onToggle = vi.fn(),
}: {
  isCollapsed?: boolean;
  onToggle?: () => void;
}) {
  return (
    <ShellPanelToggle
      collapseLabel="Hide threads"
      expandLabel="Show threads"
      isCollapsed={isCollapsed}
      onToggle={onToggle}
    />
  );
}

describe('TopbarLeadingControls', () => {
  it('draws the toggle a page offers when there is no module menu', () => {
    const onToggle = vi.fn();
    render(
      <ShellPanelToggleProvider>
        <TopbarLeadingControls
          hasHistoryControls={false}
          sidebarToggle={null}
        />
        <PagePanel onToggle={onToggle} />
      </ShellPanelToggleProvider>,
    );

    const button = screen.getByTestId('topbar-panel-toggle');
    expect(screen.getByTestId('topbar-leading-controls')).toContainElement(
      button,
    );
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

  it('keeps the module menu toggle when the page has a menu', () => {
    render(
      <ShellPanelToggleProvider>
        <TopbarLeadingControls
          hasHistoryControls={false}
          sidebarToggle={{ isCollapsed: false, onToggle: vi.fn() }}
        />
        <PagePanel />
      </ShellPanelToggleProvider>,
    );

    expect(screen.getByTestId('topbar-sidebar-toggle')).toBeInTheDocument();
    expect(screen.queryByTestId('topbar-panel-toggle')).toBeNull();
  });

  it('removes the toggle with the page that drew it', () => {
    const view = render(
      <ShellPanelToggleProvider>
        <TopbarLeadingControls
          hasHistoryControls={false}
          sidebarToggle={null}
        />
        <PagePanel />
      </ShellPanelToggleProvider>,
    );
    expect(screen.getByTestId('topbar-panel-toggle')).toBeInTheDocument();

    view.rerender(
      <ShellPanelToggleProvider>
        <TopbarLeadingControls
          hasHistoryControls={false}
          sidebarToggle={null}
        />
      </ShellPanelToggleProvider>,
    );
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
