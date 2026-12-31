import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import type { QueryClient } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import type {
  IAnalytics,
  IPlatformComparison,
} from '@genfeedai/contracts/interfaces';
import type { IBrandWithStats } from '@services/analytics/analytics.service';
import {
  fireEvent,
  render as renderView,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ImgHTMLAttributes, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AnalyticsOrganizationOverview from '@/features/analytics/organization-overview/analytics-organization-overview';

vi.mock('@/features/analytics/components/AnalyticsReportingFilters', () => ({
  default: () => <div data-testid="reporting-filters" />,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@contexts/ui/context-sidebar-context', () => ({
  useContextSidebar: () => null,
  ContextSidebarPanel: ({
    children,
    selection,
  }: {
    children: ReactNode;
    selection: { kind: string; title: string } | null;
  }) =>
    selection ? (
      <aside data-kind={selection.kind} data-testid="context-sidebar">
        <h2>{selection.title}</h2>
        {children}
      </aside>
    ) : null,
}));

const pushMock = vi.fn();
const getBrandsWithStatsMock = vi.fn();
const getPlatformComparisonMock = vi.fn();
const useAnalyticsOptions: Array<{
  scopeId?: string;
  platform?: string;
  credentialId?: string;
}> = [];
let contextFilters: { platform?: string; credentialId?: string } = {};
let contextBrandId: string | null = null;

let analyticsResult: {
  analytics: Partial<IAnalytics> | null;
  isLoading: boolean;
} = {
  analytics: null,
  isLoading: false,
};

const analyticsFixture = {
  totalBrands: 3,
  totalPosts: 42,
  totalUsers: 7,
  totalViews: 1800,
  viewsGrowth: 12,
} as unknown as IAnalytics;

const brandFixture = {
  activePlatforms: ['twitter'],
  avgEngagementRate: 4.2,
  growth: 5,
  id: 'brand-1',
  logo: '',
  name: 'Acme',
  organizationName: 'Acme Inc',
  totalEngagement: 900,
  totalPosts: 12,
  totalViews: 4200,
} as unknown as IBrandWithStats;

vi.mock('next/image', () => ({
  default: (props: ImgHTMLAttributes<HTMLImageElement>) => (
    <img {...props} alt={props.alt || ''} />
  ),
}));

vi.mock('next/dynamic', () => ({
  default: () =>
    function ChartStub({ data }: { data?: unknown }) {
      return (
        <div data-chart={JSON.stringify(data)} data-testid="analytics-chart" />
      );
    },
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
  useRouter: () => ({ push: pushMock }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: '',
    href: (path: string) => `/acme/~${path}`,
    orgHref: (path: string) => `/acme/~${path}`,
  }),
}));

// A fresh `dateRange` per render would retrigger the fetch effects forever.
const stableDateRange = {
  endDate: new Date('2026-03-12T00:00:00.000Z'),
  startDate: new Date('2026-03-01T00:00:00.000Z'),
};

vi.mock('@contexts/analytics/analytics-context', () => ({
  useAnalyticsContext: () => ({
    brandId: contextBrandId,
    filters: contextFilters,
    dateRange: stableDateRange,
    refreshTrigger: 0,
  }),
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isCollectionFetchReady: () => true,
  useCollectionScope: () => ({
    brandId: undefined,
    isReady: true,
    organizationId: 'org-1',
    pageScope: 'org',
  }),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    isLoaded: true,
    isSignedIn: true,
    userId: 'user-1',
  }),
}));

vi.mock('@/hooks/data/analytics/use-analytics/use-analytics', () => ({
  useAnalytics: (options: { scopeId?: string }) => {
    useAnalyticsOptions.push(options);
    return analyticsResult;
  },
}));

const getAnalyticsServiceMock = async () => ({
  // The brand sidebar reads these two when a row opens.
  findBrandAnalyticsTimeSeries: async () => [],
  findBrandPosts: async () => [],
  getBrandsWithStats: getBrandsWithStatsMock,
  findOrganizationAnalyticsPlatforms: getPlatformComparisonMock,
  getTopAccounts: async () => [],
});

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getAnalyticsServiceMock,
}));

let queryClient: QueryClient;

beforeEach(() => {
  queryClient = createTestQueryClient();
});

/** Every render in a test shares one cache, as the app's provider does. */
function render(ui: ReactNode) {
  return renderView(ui, { wrapper: queryClientWrapper(queryClient) });
}

describe('AnalyticsOrganizationOverview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    analyticsResult = { analytics: analyticsFixture, isLoading: false };
    getBrandsWithStatsMock.mockResolvedValue({ data: [brandFixture] });
    getPlatformComparisonMock.mockResolvedValue([]);
    useAnalyticsOptions.length = 0;
    contextBrandId = null;
    contextFilters = {};
  });

  it('reads the organization from the URL, not the signed-in account', async () => {
    render(<AnalyticsOrganizationOverview organizationId="org-9" />);

    await waitFor(() => {
      expect(getPlatformComparisonMock).toHaveBeenCalledWith(
        'org-9',
        expect.anything(),
      );
    });
    expect(useAnalyticsOptions.at(-1)?.scopeId).toBe('org-9');
  });

  it('omits an empty brand ID for organization-wide platform comparison', async () => {
    contextBrandId = '';
    render(<AnalyticsOrganizationOverview />);
    await waitFor(() => {
      expect(getPlatformComparisonMock).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({ brandId: undefined }),
      );
    });
  });

  // genfeedai/genfeed.ai#5419: `/analytics/platforms` returns an
  // `IPlatformComparison[]`, not a platform-keyed record.
  it('charts real per-platform views and posts', async () => {
    const platforms: IPlatformComparison[] = [
      {
        avgViewsPerPost: 300,
        comments: 12,
        engagementRate: 4,
        likes: 60,
        platform: 'instagram',
        postCount: 4,
        saves: 3,
        shares: 5,
        totalEngagement: 80,
        views: 1200,
      },
      {
        avgViewsPerPost: 250,
        comments: 1,
        engagementRate: 2,
        likes: 8,
        platform: 'tiktok',
        postCount: 2,
        saves: 0,
        shares: 1,
        totalEngagement: 10,
        views: 500,
      },
    ];
    getPlatformComparisonMock.mockResolvedValue(platforms);

    render(<AnalyticsOrganizationOverview />);

    const expected = JSON.stringify([
      { platform: 'instagram', posts: 4, value: 1200 },
      { platform: 'tiktok', posts: 2, value: 500 },
    ]);
    await waitFor(() => {
      expect(
        screen
          .getAllByTestId('analytics-chart')
          .map((chart) => chart.getAttribute('data-chart')),
      ).toContain(expected);
    });
  });

  it('hands the brand chart each brand with its logo', async () => {
    getBrandsWithStatsMock.mockResolvedValue({
      data: [{ ...brandFixture, logo: 'https://cdn.example.com/acme.png' }],
    });

    render(<AnalyticsOrganizationOverview />);

    await waitFor(() => {
      const charts = screen
        .getAllByTestId('analytics-chart')
        .map((chart) => JSON.parse(chart.getAttribute('data-chart') ?? '[]'));
      expect(charts).toContainEqual([
        {
          engagement: 900,
          id: 'brand-1',
          logo: 'https://cdn.example.com/acme.png',
          name: 'Acme',
          posts: 12,
          views: 4200,
        },
      ]);
    });
  });

  it('renders the four-card organization metric strip without a redundant page title', async () => {
    render(<AnalyticsOrganizationOverview />);

    expect(screen.queryByText('Organization Metrics')).not.toBeInTheDocument();
    expect(screen.getByText('Total Brands')).toBeInTheDocument();
    expect(screen.getByText('Total Posts')).toBeInTheDocument();
    expect(screen.getByText('Total Views')).toBeInTheDocument();
    expect(screen.getByText('Total Members')).toBeInTheDocument();
    expect(screen.queryByText('Total Engagement')).not.toBeInTheDocument();
    expect(screen.queryByText('Engagement Rate')).not.toBeInTheDocument();
  });

  it('labels the metric strip for assistive technology', () => {
    render(<AnalyticsOrganizationOverview />);

    expect(
      screen.getByRole('region', { name: 'Organization metrics' }),
    ).toBeInTheDocument();
  });

  it('renders the view growth as a trend when growth is known', () => {
    render(<AnalyticsOrganizationOverview />);

    expect(screen.getByText('+12%')).toBeInTheDocument();
  });

  it('shows no trend when growth is unknown', () => {
    analyticsResult = {
      analytics: { ...analyticsFixture, viewsGrowth: undefined },
      isLoading: false,
    };

    render(<AnalyticsOrganizationOverview />);

    expect(screen.getByText('Total Views')).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });

  it('offers a first-brand next step when the organization has no activity', () => {
    analyticsResult = {
      analytics: {
        totalBrands: 0,
        totalPosts: 0,
        totalUsers: 0,
        totalViews: 0,
      } as unknown as IAnalytics,
      isLoading: false,
    };

    render(<AnalyticsOrganizationOverview />);

    expect(
      screen.getByText('No organization activity yet'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Create your first brand' }),
    ).toHaveClass('bg-primary');
    expect(
      screen.queryByRole('region', { name: 'Organization metrics' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the metric strip while analytics are still loading', () => {
    analyticsResult = { analytics: null, isLoading: true };

    render(<AnalyticsOrganizationOverview />);

    expect(
      screen.getByRole('region', { name: 'Organization metrics' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('No organization activity yet'),
    ).not.toBeInTheDocument();
  });

  it('lists the organization brands returned by the analytics service', async () => {
    render(<AnalyticsOrganizationOverview />);

    await waitFor(() => {
      expect(screen.getByText('Acme')).toBeInTheDocument();
    });

    const heading = screen.getByRole('heading', { name: 'All Brands (3)' });
    const surface = heading
      .closest('section')
      ?.querySelector('[data-slot="workspace-surface-body"]');
    const tableFrame = screen.getByRole('table').closest('div.relative');

    expect(surface).toHaveClass('border', 'border-border', 'rounded-card');
    expect(tableFrame).toHaveClass('border-0', 'rounded-none');
  });
  it('annotates organization posts/views and canonical brand leaderboard metrics', async () => {
    render(<AnalyticsOrganizationOverview />);
    await screen.findByText('Acme');
    expect(screen.getAllByRole('button', { name: 'About Posts' })).toHaveLength(
      2,
    );
    expect(screen.getAllByRole('button', { name: 'About Views' })).toHaveLength(
      2,
    );
    expect(
      screen.getByRole('button', { name: 'About Engagement' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'About Engagement rate' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'About Brands' })).toBeNull();
  });

  it('opens a brand summary in the sidebar from the row while the name stays a link', async () => {
    render(<AnalyticsOrganizationOverview />);

    const link = await screen.findByRole('link', {
      name: 'Open Acme analytics',
    });
    expect(link).toHaveAttribute('href', '/analytics/brands/brand-1');
    fireEvent.click(link);
    expect(screen.queryByTestId('context-sidebar')).not.toBeInTheDocument();

    fireEvent.click(
      within(link.closest('tr') as HTMLElement).getByText('4.2K'),
    );

    const sidebar = await screen.findByTestId('context-sidebar');
    expect(sidebar).toHaveAttribute('data-kind', 'brand');
    expect(
      within(sidebar).getByRole('link', { name: 'Open analytics' }),
    ).toHaveAttribute('href', '/analytics/brands/brand-1');
    // Let the sidebar's own reads settle: a read still in flight when the
    // test ends notifies React after jsdom is gone (`window is not defined`).
    expect(
      await within(sidebar).findByText('No published posts yet'),
    ).toBeInTheDocument();
    expect(
      within(sidebar).getByText('No engagement in this period'),
    ).toBeInTheDocument();
  });

  it("opens the brand's page from the row where there is no sidebar", async () => {
    render(
      <AnalyticsOrganizationOverview
        basePath="/acme/~/analytics"
        hasBrandSidebar={false}
      />,
    );

    // The link covers the whole row, so it takes every click on it.
    const link = await screen.findByRole('link', {
      name: 'Open Acme analytics',
    });
    expect(link).toHaveAttribute('href', '/acme/~/analytics/brands/brand-1');
    expect(link).toHaveClass('absolute', 'inset-0');
    fireEvent.click(
      within(link.closest('tr') as HTMLElement).getByText('4.2K'),
    );
    expect(screen.queryByTestId('context-sidebar')).not.toBeInTheDocument();
  });

  it('keeps narrowed organization reports free of unfiltered brand/platform comparisons', () => {
    contextFilters = {
      platform: 'twitter',
      credentialId: 'caccount000000000000000001',
    };
    render(<AnalyticsOrganizationOverview />);
    expect(useAnalyticsOptions.at(-1)).toMatchObject(contextFilters);
    expect(screen.getByTestId('reporting-filters')).toBeInTheDocument();
    expect(screen.queryByText('Total Brands')).not.toBeInTheDocument();
    expect(screen.queryByText('Total Members')).not.toBeInTheDocument();
    expect(getPlatformComparisonMock).not.toHaveBeenCalled();
  });
});
