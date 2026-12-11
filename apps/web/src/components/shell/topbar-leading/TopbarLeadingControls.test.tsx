// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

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

describe('TopbarLeadingControls', () => {
  it('starts with the module menu toggle when the page has a menu', () => {
    render(
      <TopbarLeadingControls
        hasHistoryControls={false}
        sidebarToggle={{ isCollapsed: false, onToggle: vi.fn() }}
      />,
    );

    expect(screen.getByTestId('topbar-sidebar-toggle')).toBeInTheDocument();
    expect(screen.getByTestId('topbar-search')).toBeInTheDocument();
  });

  it('sizes the module menu toggle like every other top bar icon', () => {
    render(
      <TopbarLeadingControls
        hasHistoryControls={false}
        sidebarToggle={{ isCollapsed: false, onToggle: vi.fn() }}
      />,
    );

    expect(screen.getByTestId('topbar-sidebar-toggle')).toHaveClass(
      'size-8',
      'shrink-0',
    );
  });

  it('draws no toggle when there is no module menu', () => {
    render(
      <TopbarLeadingControls hasHistoryControls={false} sidebarToggle={null} />,
    );

    expect(screen.queryByTestId('topbar-sidebar-toggle')).toBeNull();
    expect(screen.queryByTestId('topbar-panel-toggle')).toBeNull();
    expect(screen.getByTestId('topbar-search')).toBeInTheDocument();
  });
});
