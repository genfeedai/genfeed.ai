import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OrgAnalyticsLayout from './layout-client';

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

vi.mock(
  '@/../app/(protected)/[orgSlug]/[brandSlug]/analytics/_surface/analytics-work-surface-adapter',
  () => ({
    AnalyticsScopedExportMenu: () => null,
    default: ({ children }: { children: ReactNode }) => children,
  }),
);

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('OrgAnalyticsLayout', () => {
  beforeEach(() => {
    sidebarNavigation.pageLabel = '';
  });

  it.each([
    ['Accounts', 'Accounts'],
    ['Trends', 'Trends'],
    ['', 'Organization Analytics'],
  ])('names the page after the open menu item %j: %s', (pageLabel, title) => {
    sidebarNavigation.pageLabel = pageLabel;
    render(
      <OrgAnalyticsLayout>
        <div>accounts</div>
      </OrgAnalyticsLayout>,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: title }),
    ).toBeInTheDocument();
  });
});
