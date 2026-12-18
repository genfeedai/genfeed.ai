import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AnalyticsLayout from './layout-client';

const route = vi.hoisted(() => ({ path: '/analytics/overview' }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => route.path,
}));
vi.mock('@ui/primitives/date-range-picker', () => ({
  default: () => <button type="button">Reporting period</button>,
}));
const sidebarNavigation = vi.hoisted(() => ({ pageLabel: '' }));

vi.mock(
  '@genfeedai/contexts/ui/sidebar-navigation-context',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@genfeedai/contexts/ui/sidebar-navigation-context')
      >();
    return {
      ...actual,
      useSidebarNavigation: () => ({
        ...actual.useSidebarNavigation(),
        breadcrumbPageLabel: sidebarNavigation.pageLabel,
      }),
    };
  },
);

const analyticsContextValue = vi.hoisted(() => ({
  dateRange: {
    endDate: new Date('2024-06-30T00:00:00.000Z'),
    startDate: new Date('2024-06-01T00:00:00.000Z'),
  },
  isRefreshing: false,
  searchNode: null,
  setDateRange: () => {},
  toolbarNode: null,
  triggerRefresh: () => {},
}));

vi.mock('@contexts/analytics/analytics-context', () => ({
  useAnalyticsContext: () => analyticsContextValue,
}));

vi.mock('./_surface/analytics-work-surface-adapter', () => ({
  AnalyticsScopedExportMenu: () => null,
  default: ({ children }: { children: ReactNode }) => children,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('AnalyticsLayout', () => {
  beforeEach(() => {
    sidebarNavigation.pageLabel = '';
    route.path = '/analytics/overview';
  });

  it.each(['streaks', 'breakouts', 'insights'])(
    'removes the period control when navigating from overview to %s',
    (page) => {
      const view = render(<AnalyticsLayout>Content</AnalyticsLayout>);
      expect(screen.getByText('Reporting period')).toBeVisible();
      route.path = `/analytics/${page}`;
      view.rerender(<AnalyticsLayout>Content</AnalyticsLayout>);
      expect(screen.queryByText('Reporting period')).toBeNull();
    },
  );

  it.each([
    ['Hooks', 'Hooks'],
    ['Insights', 'Insights'],
    ['', 'Analytics'],
  ])('names the page after the open menu item %j: %s', (pageLabel, title) => {
    sidebarNavigation.pageLabel = pageLabel;
    render(
      <AnalyticsLayout>
        <div>hooks</div>
      </AnalyticsLayout>,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: title }),
    ).toBeInTheDocument();
  });
});
