import { PageScope } from '@genfeedai/contracts';
import type { AnalyticsScopedReturn } from '@genfeedai/contracts/interfaces/hooks/hooks.interface';
import type { AnchorHTMLAttributes, ImgHTMLAttributes, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server.node';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UseTimeseriesReturn } from '@/features/analytics/hooks/use-timeseries/use-timeseries';
import AnalyticsOverview from '@/features/analytics/overview/analytics-overview';
import type { UseLeaderboardsReturn } from '@/hooks/data/analytics/use-leaderboards/use-leaderboards';
import type { TopPostData } from '@/hooks/data/analytics/use-top-posts/use-top-posts';

vi.mock('@genfeedai/hooks/navigation/use-settings-href', () => ({
  useSettingsModalHref: () => (pageId: string) =>
    `?settings=${encodeURIComponent(
      pageId.startsWith('brand/') && !mockRoute.brandSlug
        ? 'organization/brands'
        : pageId,
    )}`,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

vi.mock('next/dynamic', () => ({
  default: () =>
    function MockDynamicComponent() {
      return <div data-testid="platform-time-series-chart" />;
    },
}));

vi.mock('next/image', () => ({
  default: ({
    alt,
    fill: _fill,
    ...props
  }: ImgHTMLAttributes<HTMLImageElement> & { fill?: boolean }) => (
    <img alt={alt} {...props} />
  ),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const mockRoute = vi.hoisted(() => ({ brandSlug: 'brand-x' }));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({
    brandId: 'brand_1',
    isReady: true,
    organizationId: 'org_1',
    pageScope: 'brand',
  }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: mockRoute.brandSlug,
    href: (path: string) => `/acme/${mockRoute.brandSlug || '~'}${path}`,
    orgHref: (path: string) => `/acme/~${path}`,
    activeHref: (path: string) => `/acme/brand${path}`,
  }),
}));

vi.mock('@genfeedai/contracts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/contracts')>();
  return {
    ...actual,
    AlertCategory: {
      ERROR: 'error',
      INFO: 'info',
      SUCCESS: 'success',
      WARNING: 'warning',
    },
    AnalyticsMetric: {
      COMMENTS: 'comments',
      ENGAGEMENT: 'engagement',
      ENGAGEMENT_RATE: 'engagement_rate',
      LIKES: 'likes',
      POSTS: 'posts',
      SAVES: 'saves',
      SHARES: 'shares',
      VIEWS: 'views',
    },
    ButtonSize: {
      LG: 'lg',
      MD: 'md',
      SM: 'sm',
      XS: 'xs',
    },
    ButtonVariant: {
      DEFAULT: 'default',
      DESTRUCTIVE: 'destructive',
      GHOST: 'ghost',
      LINK: 'link',
      OUTLINE: 'outline',
      SECONDARY: 'secondary',
      UNSTYLED: 'unstyled',
    },
    CardVariant: {
      DEFAULT: 'default',
      GHOST: 'ghost',
      OUTLINE: 'outline',
    },
    PageScope: {
      BRAND: 'brand',
      ORGANIZATION: 'organization',
      PERSONAL: 'personal',
      SUPERADMIN: 'superadmin',
    },
  };
});

const mockAnalyticsContext = {
  filters: {} as { platform?: string; credentialId?: string },
  dateRange: {
    endDate: new Date('2026-03-09'),
    startDate: new Date('2026-03-03'),
  },
  refreshTrigger: 0,
};

const mockAnalyticsStore = {
  blocks: [],
  hydrateState: vi.fn(),
  isAgentModified: false,
  resetToDefaults: vi.fn(),
};

const mockUserContext = {
  currentUser: null,
  mutateUser: vi.fn(),
};

const mockAnalyticsReturn: Pick<
  AnalyticsScopedReturn,
  | 'analytics'
  | 'cachedAt'
  | 'error'
  | 'isLoading'
  | 'isRefreshing'
  | 'isUsingCache'
  | 'refresh'
> = {
  analytics: {
    activePlatforms: [],
    avgEngagementRate: 0,
    engagementGrowth: 0,
    totalBrands: 0,
    totalCredentialsConnected: 0,
    totalEngagement: 0,
    totalImages: 0,
    totalPosts: 0,
    totalSubscriptions: 0,
    totalUsers: 0,
    totalVideos: 0,
    totalViews: 0,
    viewsGrowth: 0,
  },
  cachedAt: null,
  error: null,
  isLoading: false,
  isRefreshing: false,
  isUsingCache: false,
  refresh: vi.fn().mockResolvedValue(undefined),
};

const mockHealthChecksReturn = {
  healthAlertMessage: null,
  healthCheckedAt: null,
  runHealthChecks: vi.fn(),
};

const mockLeaderboardsReturn: UseLeaderboardsReturn = {
  brandsLeaderboard: [],
  fetchLeaderboards: vi.fn(),
  isLeaderboardLoading: false,
  isLeaderboardUsingCache: false,
  leaderboardCachedAt: null,
  orgsLeaderboard: [],
};

const mockTimeseriesReturn: UseTimeseriesReturn = {
  fetchTimeseries: vi.fn(),
  isTimeseriesLoading: false,
  isTimeseriesUsingCache: false,
  timeseriesCachedAt: null,
  timeseriesData: [],
};

const mockTopPostsReturn: {
  cachedAt: string | null;
  isLoading: boolean;
  isUsingCache: boolean;
  topPosts: TopPostData[];
} = {
  cachedAt: null,
  isLoading: false,
  isUsingCache: false,
  topPosts: [],
};
const mockUseAgentDashboardPersistence = vi.hoisted(() => vi.fn());
const mockDataHookOptions = vi.hoisted(() => ({
  leaderboards: vi.fn(),
  timeseries: vi.fn(),
  topPosts: vi.fn(),
}));

const mockToolbar = vi.hoisted(() => ({ node: undefined as ReactNode }));

vi.mock('@contexts/analytics/analytics-context', () => ({
  useAnalyticsContext: () => mockAnalyticsContext,
  useAnalyticsToolbar: (node: ReactNode) => {
    mockToolbar.node = node;
  },
}));

vi.mock('@contexts/user/user-context/user-context', () => ({
  useOptionalUser: () => mockUserContext,
}));

vi.mock('@genfeedai/agent/hooks/use-agent-dashboard-persistence', () => ({
  useAgentDashboardPersistence: mockUseAgentDashboardPersistence,
}));

vi.mock('@genfeedai/agent/components/blocks', () => ({
  DashboardOpenUIRenderer: () => (
    <div data-testid="dashboard-openui-renderer" />
  ),
  DynamicBlockGrid: () => <div data-testid="dynamic-block-grid" />,
}));

vi.mock('@genfeedai/agent', () => ({
  DashboardOpenUIRenderer: () => (
    <div data-testid="dashboard-openui-renderer" />
  ),
  DynamicBlockGrid: () => <div data-testid="dynamic-block-grid" />,
  useAgentDashboardStore: (
    selector: (state: typeof mockAnalyticsStore) => unknown,
  ) => selector(mockAnalyticsStore),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));

vi.mock('@/hooks/data/analytics/use-analytics/use-analytics', () => ({
  useAnalytics: () => mockAnalyticsReturn,
}));

vi.mock(
  '@/features/analytics/hooks/use-health-checks/use-health-checks',
  () => ({
    useHealthChecks: () => mockHealthChecksReturn,
  }),
);

vi.mock('@/hooks/data/analytics/use-leaderboards/use-leaderboards', () => ({
  useLeaderboards: (options: unknown) => {
    mockDataHookOptions.leaderboards(options);
    return mockLeaderboardsReturn;
  },
}));

vi.mock('@/features/analytics/hooks/use-timeseries/use-timeseries', () => ({
  useTimeseries: (options: unknown) => {
    mockDataHookOptions.timeseries(options);
    return mockTimeseriesReturn;
  },
}));

vi.mock('@/hooks/data/analytics/use-top-posts/use-top-posts', () => ({
  useTopPosts: (options: unknown) => {
    mockDataHookOptions.topPosts(options);
    return mockTopPostsReturn;
  },
}));

vi.mock('@models/auth/user.model', () => ({
  User: class User {},
}));

vi.mock('@services/analytics/analytics.service', () => ({
  AnalyticsService: class AnalyticsService {},
}));

vi.mock('@services/organization/users.service', () => ({
  UsersService: class UsersService {},
}));

vi.mock('@/features/analytics/components/AnalyticsReportingFilters', () => ({
  default: () => <div data-testid="reporting-filters" />,
}));

vi.mock('@/features/analytics/accounts/analytics-top-accounts', () => ({
  default: () => <div data-testid="top-accounts-section" />,
}));

vi.mock('./analytics-overview-performance-dataset', () => ({
  default: () => <div data-testid="performance-dataset-section" />,
}));

vi.mock(
  '@/features/analytics/components/analytics/top-posts/TopPostsSection',
  () => ({
    default: () => <div data-testid="top-posts-section" />,
  }),
);

vi.mock('@ui/card/Card', () => ({
  default: ({ children, label }: { children: ReactNode; label?: string }) => (
    <div>
      {label ? <h3>{label}</h3> : null}
      {children}
    </div>
  ),
}));

vi.mock('@ui/display/table/Table', () => ({
  default: () => <div data-testid="table" />,
}));

vi.mock('@ui/kpi/kpi-section/KPISection', () => ({
  default: ({
    title,
    gridCols,
    isLoading,
    items,
  }: {
    title: string;
    gridCols?: { desktop?: number };
    isLoading: boolean;
    items: Array<{ label: string }>;
  }) => (
    <div
      data-testid="kpi-section"
      data-loading={isLoading}
      data-desktop-cols={gridCols?.desktop}
    >
      {title}
      {items.map((item) => (
        <span key={item.label}>{item.label}</span>
      ))}
    </div>
  ),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    children,
    onClick,
    ariaLabel,
  }: {
    children?: ReactNode;
    onClick?: () => void;
    ariaLabel?: string;
  }) => (
    <button type="button" onClick={onClick} aria-label={ariaLabel}>
      {children}
    </button>
  ),
  buttonVariants: () => '',
}));

describe('AnalyticsOverview', () => {
  function renderOverview() {
    return renderToStaticMarkup(<AnalyticsOverview />);
  }

  beforeEach(() => {
    globalThis.IntersectionObserver = class {
      disconnect() {}
      observe() {}
      unobserve() {}
    } as unknown as typeof IntersectionObserver;

    mockAnalyticsContext.filters = {};
    mockAnalyticsStore.blocks = [];
    mockAnalyticsStore.isAgentModified = false;
    mockAnalyticsReturn.isLoading = false;
    mockAnalyticsReturn.isRefreshing = false;
    mockAnalyticsReturn.analytics = {
      activePlatforms: [],
      avgEngagementRate: 0,
      engagementGrowth: 0,
      totalBrands: 0,
      totalCredentialsConnected: 0,
      totalEngagement: 0,
      totalImages: 0,
      totalPosts: 0,
      totalSubscriptions: 0,
      totalUsers: 0,
      totalVideos: 0,
      totalViews: 0,
      viewsGrowth: 0,
    };
    mockLeaderboardsReturn.isLeaderboardLoading = false;
    mockTimeseriesReturn.isTimeseriesLoading = false;
    mockTopPostsReturn.isLoading = false;
    mockLeaderboardsReturn.brandsLeaderboard = [];
    mockLeaderboardsReturn.orgsLeaderboard = [];
    mockTimeseriesReturn.timeseriesData = [];
    mockTopPostsReturn.topPosts = [];
    mockUseAgentDashboardPersistence.mockClear();
    mockDataHookOptions.leaderboards.mockClear();
    mockDataHookOptions.timeseries.mockClear();
    mockDataHookOptions.topPosts.mockClear();
  });

  it('shows the reporting filters in the page header, not in the content', () => {
    const html = renderToStaticMarkup(
      <AnalyticsOverview scope={PageScope.BRAND} />,
    );

    expect(html).not.toContain('reporting-filters');
    expect(renderToStaticMarkup(<div>{mockToolbar.node}</div>)).toContain(
      'reporting-filters',
    );
  });

  it('keeps the header free of reporting filters for superadmins', () => {
    renderToStaticMarkup(<AnalyticsOverview scope={PageScope.SUPERADMIN} />);

    expect(mockToolbar.node).toBeNull();
  });

  it('scopes top posts to the selected brand on a brand page', () => {
    renderToStaticMarkup(<AnalyticsOverview scope={PageScope.BRAND} />);

    expect(mockDataHookOptions.topPosts).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand_1' }),
    );
    expect(mockDataHookOptions.topPosts).not.toHaveBeenCalledWith(
      expect.objectContaining({ brandId: undefined }),
    );
  });

  it('keeps top posts organization-wide outside brand scope', () => {
    renderOverview();

    expect(mockDataHookOptions.topPosts).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: undefined }),
    );
  });

  it('blocks the overview with connect-account onboarding when no analytics data exists', () => {
    const markup = renderOverview();

    expect(markup).toContain('Connect accounts to see analytics');
    expect(markup).toContain('Connect accounts');
    expect(markup).toContain('data-testid="empty-state"');
    expect(markup).not.toContain('First run');
    expect(markup).not.toContain(
      'Trend lines will appear here once performance data lands',
    );
    expect(markup).not.toContain('Top posts will surface here');
    expect(markup).not.toContain(
      'Brand rankings will unlock after the first measurable wins',
    );
    expect(markup).not.toContain('top-accounts-section');
    expect(markup).not.toContain('performance-dataset-section');
    expect(markup).not.toContain('Your analytics home is ready');
    expect(markup).not.toContain('Coverage so far');
    expect(markup).not.toContain('Setup progress');
    expect(markup).not.toContain('font-serif');
  });

  it('does not flash empty dashboard chrome while its queries are loading', () => {
    mockAnalyticsReturn.isLoading = true;
    mockLeaderboardsReturn.isLeaderboardLoading = true;
    mockTimeseriesReturn.isTimeseriesLoading = true;
    mockTopPostsReturn.isLoading = true;

    const markup = renderOverview();

    expect(markup).not.toContain('analytics-overview-loading');
    expect(markup).toContain('data-testid="kpi-section" data-loading="true"');
    expect(markup).not.toContain('top-accounts-section');
    expect(markup).toContain('performance-dataset-section');
    expect(markup).not.toContain('First run');
    expect(markup).not.toContain('Connect accounts to see analytics');
    expect(markup).not.toContain(
      'Trend lines will appear here once performance data lands',
    );
    expect(markup).not.toContain('Top posts will surface here');
    expect(markup).not.toContain(
      'Brand rankings will unlock after the first measurable wins',
    );
  });

  it('shows settled empty panels while core metrics are still loading', () => {
    mockAnalyticsReturn.isLoading = true;
    const markup = renderOverview();
    expect(markup).toContain('data-testid="kpi-section" data-loading="true"');
    expect(markup).toContain(
      'Trend lines will appear here once performance data lands',
    );
    expect(markup).toContain('Top posts will surface here');
    expect(markup).toContain(
      'Brand rankings will unlock after the first measurable wins',
    );
  });

  it('keeps populated KPI cards visible during a background refresh', () => {
    mockAnalyticsReturn.analytics.totalViews = 200;
    mockAnalyticsReturn.isRefreshing = true;
    const markup = renderOverview();
    expect(markup).toContain('data-testid="kpi-section" data-loading="false"');
    expect(markup).not.toContain('data-loading="true"');
  });

  it('mounts agent dashboard persistence before the customized dashboard is visible', async () => {
    const { default: AnalyticsAgentDashboard } = await import(
      './analytics-agent-dashboard'
    );

    renderToStaticMarkup(
      <AnalyticsAgentDashboard
        agentBlocks={[]}
        currentUser={null}
        getLocalSnapshot={() => ({
          blocks: [],
          isAgentModified: false,
        })}
        hydrateState={() => {}}
        isAgentModified={false}
        onResetToDefaults={() => {}}
        persistState={async () => {}}
      />,
    );

    expect(mockUseAgentDashboardPersistence).toHaveBeenCalledTimes(1);
  });

  it('preserves superadmin destinations despite a selected brand payload', () => {
    const markup = renderToStaticMarkup(
      <AnalyticsOverview
        scope={PageScope.SUPERADMIN}
        basePath="/admin/customers"
      />,
    );
    expect(markup).toContain('?settings=organization%2Fintegrations');
    expect(markup).not.toContain('?settings=brand%2Faccounts');
    expect(markup).not.toContain('/acme/brand-x/publishing');
    expect(markup).toContain('href="/publishing');
    expect(markup).toContain('/admin/customers/brands');
  });

  it('shows the six admin totals as one grid of three per row', () => {
    const markup = renderToStaticMarkup(
      <AnalyticsOverview scope={PageScope.SUPERADMIN} />,
    );
    const sections = markup.match(/data-testid="kpi-section"[^>]*/g) ?? [];

    expect(sections).toHaveLength(1);
    expect(sections[0]).toContain('data-desktop-cols="3"');
    for (const label of [
      'Total Subscriptions',
      'Total Users',
      'Total Videos',
      'Total Images',
      'Total Posts',
      'Total Brands',
    ]) {
      expect(markup).toContain(label);
    }
  });

  it('offers brand selection instead of provider settings in organization scope', () => {
    mockRoute.brandSlug = '';
    mockAnalyticsReturn.analytics.totalCredentialsConnected = 2;
    const markup = renderOverview();
    mockRoute.brandSlug = 'brand-x';
    expect(markup).toContain('?settings=organization%2Fbrands');
    expect(markup).not.toContain('?settings=organization%2Fintegrations');
  });

  it('renders warming-up messaging when setup exists but performance is still sparse', () => {
    mockAnalyticsReturn.analytics = {
      ...mockAnalyticsReturn.analytics,
      activePlatforms: ['instagram'],
      totalCredentialsConnected: 2,
      totalPosts: 6,
    };

    const markup = renderOverview();

    expect(markup).toContain('Warming up');
    expect(markup).toContain(
      'Accounts are connected, but there is not enough tracked performance yet.',
    );
    expect(markup).toContain('role="status"');
    expect(markup).toContain('Create content');
    expect(markup).toContain('Manage connections');
    expect(markup).toContain('/acme/brand-x/publishing');
    expect(markup).toContain('?settings=brand%2Faccounts');
    expect(markup).not.toContain('?settings=organization%2Fapi-keys');
    expect(markup).not.toContain('Data is starting to come through');
    expect(markup).not.toContain('Coverage so far');
    expect(markup).not.toContain('Setup progress');
    expect(markup).not.toContain('font-serif');
    expect(markup).not.toContain('rounded-2xl border');
    expect(markup).not.toContain('bg-black/10 p-4');
  });

  it('does not claim accounts are connected when none are', () => {
    mockAnalyticsReturn.analytics = {
      ...mockAnalyticsReturn.analytics,
      totalCredentialsConnected: 0,
      totalPosts: 3,
    };

    const markup = renderOverview();

    expect(markup).toContain('No accounts connected');
    expect(markup).toContain(
      'No social accounts are connected yet. Connect one so published posts can report views and engagement.',
    );
    expect(markup).not.toContain('Accounts are connected');
    expect(markup).not.toContain('Warming up');
    expect(markup).toContain('href="?settings=brand%2Faccounts"');
    expect(markup).toContain('Connect accounts');
    expect(markup).toContain('Create content');
  });

  it('renders the active dashboard when metrics and time series data are available', () => {
    mockAnalyticsReturn.analytics = {
      ...mockAnalyticsReturn.analytics,
      activePlatforms: ['instagram', 'youtube'],
      avgEngagementRate: 4.75,
      engagementGrowth: 16,
      totalCredentialsConnected: 3,
      totalEngagement: 824,
      totalPosts: 18,
      totalViews: 12450,
      viewsGrowth: 21,
    };
    mockTimeseriesReturn.timeseriesData = [
      { date: '2026-03-03', instagram: 10 },
      { date: '2026-03-04', instagram: 25, youtube: 5 },
    ];
    mockTopPostsReturn.topPosts = [
      {
        description: 'Top performer',
        platform: 'instagram',
        engagementRate: 0,
        postId: 'post-1',
        totalComments: 4,
        totalEngagement: 34,
        totalLikes: 30,
        totalSaves: 0,
        totalShares: 0,
        totalViews: 240,
      },
    ];
    mockLeaderboardsReturn.brandsLeaderboard = [
      {
        activePlatforms: ['instagram'],
        avgEngagementRate: 5.2,
        growth: 10,
        id: 'brand-1',
        logo: '',
        name: 'Acme',
        organizationId: 'org-1',
        organizationName: 'Org',
        totalEngagement: 120,
        totalPosts: 8,
        totalViews: 2400,
      },
    ];

    const markup = renderOverview();

    expect(markup).toContain('Top brands');
    expect(markup).not.toContain('Performance snapshot');
    expect(markup).not.toContain('What moved in this range');
    expect(markup).not.toContain('First run');
    expect(markup).toContain('platform-time-series-chart');
    expect(markup).toContain('top-posts-section');
  });
  it('keeps defined performance KPIs and hides broad side sections under a selection', () => {
    mockAnalyticsContext.filters = {
      platform: 'twitter',
      credentialId: 'caccount000000000000000001',
    };
    mockAnalyticsReturn.analytics = {
      ...mockAnalyticsReturn.analytics,
      totalPosts: 1,
      totalViews: 20,
      totalCredentialsConnected: 3,
    };
    const markup = renderOverview();
    expect(markup).toContain('Posts published');
    expect(markup).toContain('Measured views');
    expect(markup).not.toContain('top-accounts-section');
    expect(markup).not.toContain('Top brands');
  });
});
