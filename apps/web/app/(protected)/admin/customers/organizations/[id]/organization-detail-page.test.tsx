import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import OrganizationDetailPage from './organization-detail-page';

type ShellTab = { href: string; id: string; label: string };
const shell = vi.hoisted(() => ({
  tabs: null as null | { ariaLabel: string; tabs: ShellTab[] },
}));

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@genfeedai/hooks/navigation/use-route-params', () => ({
  useRouteParams: () => ({ id: 'org-1' }),
}));
vi.mock('@contexts/analytics/analytics-context', () => ({
  AnalyticsProvider: ({ children }: { children: ReactNode }) => children,
  useAnalyticsContext: () => ({
    isRefreshing: false,
    setDateRange: vi.fn(),
    toolbarNode: null,
    triggerRefresh: vi.fn(),
  }),
}));
vi.mock(
  '@protected/customers/organizations/hooks/use-organization-settings',
  () => ({
    useOrganizationSettings: () => ({
      error: null,
      isLoading: false,
      isRefreshing: false,
      refresh: vi.fn(),
      settings: null,
      updateSettings: vi.fn(),
    }),
  }),
);
vi.mock(
  '@protected/customers/organizations/hooks/use-organization-profile',
  () => ({
    useOrganizationProfile: () => ({ data: null, isLoading: false }),
  }),
);
vi.mock('@/features/admin/learning/use-learning-report', () => ({
  useLearningReport: () => ({ isFetching: false, refetch: vi.fn() }),
}));
vi.mock(
  '@protected/economics/unit-economics/use-unit-economics-report',
  () => ({
    useUnitEconomicsReport: () => ({
      isFetching: false,
      isLoading: false,
      refetch: vi.fn(),
      resetPage: vi.fn(),
    }),
  }),
);
vi.mock(
  '@protected/customers/organizations/components/organization-profile-header',
  () => ({ default: () => null }),
);
vi.mock(
  '@/features/analytics/organization-overview/analytics-organization-overview',
  () => ({ default: () => <p>Analytics body</p> }),
);
vi.mock('@ui/primitives/date-range-picker', () => ({ default: () => null }));
vi.mock('@ui/layout/admin-page-shell/AdminPageShell', () => ({
  default: ({
    children,
    tabs,
  }: {
    children: ReactNode;
    tabs?: { ariaLabel: string; tabs: ShellTab[] };
  }) => {
    shell.tabs = tabs ?? null;
    return <main>{children}</main>;
  },
}));

describe('OrganizationDetailPage', () => {
  it('hands its section tabs to the page header instead of the body', () => {
    render(<OrganizationDetailPage activeTab="analytics" />);

    expect(screen.getByText('Analytics body')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(shell.tabs?.tabs.map((tab) => [tab.id, tab.href])).toEqual([
      ['analytics', '/admin/customers/organizations/org-1'],
      ['spending', '/admin/customers/organizations/org-1/spending'],
      ['learning', '/admin/customers/organizations/org-1/learning'],
      ['library', '/admin/customers/organizations/org-1/library'],
      ['community', '/admin/customers/organizations/org-1/community'],
      ['settings', '/admin/customers/organizations/org-1/settings'],
    ]);
  });
});
