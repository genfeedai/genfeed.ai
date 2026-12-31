import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import OrganizationDetailPage from './organization-detail-page';

type ShellTab = { href: string; id: string; label: string };
const shell = vi.hoisted(() => ({
  tabs: null as null | { ariaLabel: string; tabs: ShellTab[] },
}));

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
const route = vi.hoisted((): { id: string | undefined } => ({ id: 'org-1' }));
vi.mock('@genfeedai/hooks/navigation/use-route-params', () => ({
  useRouteParams: () => ({ id: route.id }),
}));
vi.mock('@ui/loading/fallback/LazyLoadingFallback', () => ({
  default: () => <div data-testid="loading" />,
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
const settingsModal = vi.hoisted(() => ({
  open: vi.fn(),
  pageId: null as string | null,
}));
vi.mock('@/features/settings/modal/use-settings-modal', () => ({
  useSettingsModal: () => settingsModal,
}));
vi.mock('next/dynamic', () => ({
  default:
    () =>
    ({ organizationName }: { organizationName: string }) => (
      <p>Settings of {organizationName}</p>
    ),
}));
vi.mock(
  '@protected/customers/organizations/hooks/use-organization-profile',
  () => ({
    useOrganizationProfile: () => ({
      data: { name: 'Acme Studio' },
      isLoading: false,
    }),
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
    secondaryActions,
    tabs,
  }: {
    children: ReactNode;
    secondaryActions?: ReactNode;
    tabs?: { ariaLabel: string; tabs: ShellTab[] };
  }) => {
    shell.tabs = tabs ?? null;
    return (
      <main>
        {secondaryActions}
        {children}
      </main>
    );
  },
}));

describe('OrganizationDetailPage', () => {
  it('shows the loading placeholder, and no error, until the id is known', () => {
    route.id = undefined;
    const { rerender } = render(
      <OrganizationDetailPage activeTab="analytics" />,
    );

    expect(screen.getByTestId('loading')).toBeInTheDocument();
    expect(screen.queryByText('missingId')).not.toBeInTheDocument();

    route.id = 'org-1';
    rerender(<OrganizationDetailPage activeTab="analytics" />);
    expect(screen.getByText('Analytics body')).toBeInTheDocument();
  });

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
    ]);
  });

  it('opens the settings window from its button on every tab', () => {
    render(<OrganizationDetailPage activeTab="analytics" />);

    expect(screen.queryByText(/Settings of/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'openSettingsOf' }));
    expect(settingsModal.open).toHaveBeenCalledWith('customer/apps');
  });

  it("opens the customer's window from a direct link, never for the person's own settings", () => {
    settingsModal.pageId = 'customer/features';
    const { rerender } = render(
      <OrganizationDetailPage activeTab="analytics" />,
    );
    expect(screen.getByText('Settings of Acme Studio')).toBeInTheDocument();

    settingsModal.pageId = 'organization/general';
    rerender(<OrganizationDetailPage activeTab="analytics" />);
    expect(screen.queryByText(/Settings of/)).not.toBeInTheDocument();
    settingsModal.pageId = null;
  });
});
