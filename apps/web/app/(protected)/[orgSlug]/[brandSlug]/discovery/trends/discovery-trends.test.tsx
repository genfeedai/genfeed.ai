import '@testing-library/jest-dom/vitest';
import { selectFilterOption } from '@app-tests/filter-menu.helpers';
import { Platform, Timeframe } from '@genfeedai/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DiscoveryTrends from './discovery-trends';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useFormatter: () => ({
      dateTime: (date: Date) => date.toISOString().slice(0, 16),
    }),
    useTranslations: translateFromCatalog,
  };
});

const mocks = vi.hoisted(() => ({
  getCorpusFreshnessHealth: vi.fn(),
  getPreferences: vi.fn(),
  getTrendsDiscovery: vi.fn(),
  getTrendingHashtags: vi.fn(),
  getTrendingSounds: vi.fn(),
  getTrendsService: vi.fn(),
  getViralVideos: vi.fn(),
  push: vi.fn(),
  source: 'trends' as string | undefined,
  scanNiche: vi.fn().mockResolvedValue(undefined),
  scanStatus: undefined as
    | {
        hasPlan: boolean;
        library: 'trends';
        limit: { maxScans: number; windowHours: number } | null;
        nextAvailableAt: string | null;
        remaining: number | null;
        used: number;
      }
    | undefined,
  scope: {
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
    pageScope: 'brand',
  },
}));

const isDesktopNavigationMock = vi.fn(() => true);
vi.mock(
  '@/hooks/ui/use-is-desktop-navigation/use-is-desktop-navigation',
  () => ({
    useIsDesktopNavigation: () => isDesktopNavigationMock(),
  }),
);

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: 'brand',
    href: (path: string) => `/org-1/brand-1${path}`,
    orgHref: (path: string) => `/org-1${path}`,
  }),
}));

vi.mock('@/features/trends/outliers/trends-outliers', () => ({
  default: () => <h3>Caption openings</h3>,
}));

vi.mock(
  '@/features/research/work-surface/ResearchWorkSurfaceProvider',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('@/features/research/work-surface/ResearchWorkSurfaceProvider')
      >();
    return {
      ...original,
      useResearchSearchParamState: ({
        defaultValue,
        key,
      }: {
        defaultValue: string;
        key: string;
      }) =>
        original.useResearchSearchParamState({
          defaultValue:
            key === 'source' ? (mocks.source ?? defaultValue) : defaultValue,
          key,
        }),
    };
  },
);

vi.mock('@/features/trends/desk/use-niche-scan', () => ({
  useNicheScan: () => ({
    isScanning: false,
    scan: mocks.scanNiche,
    status: mocks.scanStatus,
  }),
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isBrandResourceReady: () => true,
  useCollectionScope: () => mocks.scope,
}));

vi.mock('@helpers/formatting/date/date.helper', () => ({
  formatDate: (value: string | Date) => `formatted:${String(value)}`,
}));

vi.mock('@helpers/formatting/format/format.helper', () => ({
  formatCompactNumber: (value: number) => `${value}n`,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getTrendsService,
}));

vi.mock('@/features/trends/list/components/HookRemixModal', () => ({
  default: ({
    isOpen,
    onClose,
    video,
  }: {
    isOpen: boolean;
    onClose: () => void;
    video?: { title?: string } | null;
  }) =>
    isOpen ? (
      <section data-testid="remix-modal">
        Remix {video?.title}
        <button type="button" onClick={onClose}>
          Close Remix
        </button>
      </section>
    ) : null,
}));

vi.mock('@services/social/trends.service', () => ({
  TrendsService: {
    getInstance: vi.fn(),
  },
}));

vi.mock('@/components/analytics/trends', () => ({
  TrendingHashtags: ({
    hashtags,
    onHashtagClick,
    selectedPlatform,
  }: {
    hashtags: Array<{ hashtag: string }>;
    onHashtagClick: (hashtag: { hashtag: string }) => void;
    selectedPlatform: string;
  }) => (
    <section>
      <div>Selected hashtag platform: {selectedPlatform || 'all'}</div>
      {hashtags.map((hashtag) => (
        <button
          key={hashtag.hashtag}
          type="button"
          onClick={() => onHashtagClick(hashtag)}
        >
          {hashtag.hashtag}
        </button>
      ))}
    </section>
  ),
  TrendingSounds: ({ sounds }: { sounds: Array<{ soundName: string }> }) => (
    <section>
      {sounds.map((sound) => (
        <span key={sound.soundName}>{sound.soundName}</span>
      ))}
    </section>
  ),
}));

vi.mock('@/components/analytics/trends/social-media-player', () => ({
  default: ({ title, sourceUrl }: { title: string; sourceUrl?: string }) => (
    <figure aria-label={title}>
      {sourceUrl ? <a href={sourceUrl}>Open source</a> : null}
    </figure>
  ),
}));

vi.mock('@ui/card/Card', () => ({
  default: ({
    children,
    description,
    headerAction,
    label,
  }: {
    children: ReactNode;
    description?: ReactNode;
    headerAction?: ReactNode;
    label?: string;
  }) => (
    <section>
      {label && <h2>{label}</h2>}
      {description && <p>{description}</p>}
      {headerAction}
      {children}
    </section>
  ),
}));

vi.mock('@ui/primitives/badge', () => ({
  Badge: ({
    children,
    value,
  }: {
    children?: ReactNode;
    value?: string | number;
  }) => <span>{children ?? value}</span>,
}));

vi.mock('@ui/display/table/Table', () => ({
  default: ({
    columns,
    getRowKey,
    getRowLink,
    items,
    onRowClick,
  }: {
    columns: Array<{
      key: string;
      render?: (item: Record<string, unknown>) => ReactNode;
    }>;
    getRowKey: (item: Record<string, unknown>) => string;
    getRowLink?: (item: Record<string, unknown>) => {
      href: string;
      label: string;
    };
    items: Array<Record<string, unknown>>;
    onRowClick?: (item: Record<string, unknown>) => void;
  }) => (
    <table>
      <tbody>
        {items.map((item) => {
          const rowLink = getRowLink?.(item);
          return (
            <tr key={getRowKey(item)}>
              {columns.map((column) => (
                <td key={column.key}>
                  {column.render
                    ? column.render(item)
                    : String(item[column.key])}
                </td>
              ))}
              {rowLink && (
                <td>
                  <a aria-label={rowLink.label} href={rowLink.href}>
                    {rowLink.label}
                  </a>
                </td>
              )}
              {onRowClick && (
                <td>
                  <button type="button" onClick={() => onRowClick(item)}>
                    Open {String(item.topic ?? item.title)}
                  </button>
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  ),
}));

vi.mock('@ui/typography/heading', () => ({
  Heading: ({
    as: Component = 'h2',
    children,
    className,
  }: {
    as?: 'h1' | 'h2';
    children: ReactNode;
    className?: string;
  }) => <Component className={className}>{children}</Component>,
}));

vi.mock('@ui/typography/text', () => ({
  Text: ({
    as: Component = 'span',
    children,
  }: {
    as?: 'p' | 'span';
    children: ReactNode;
  }) => <Component>{children}</Component>,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({
    push: mocks.push,
  }),
}));

function makeTrend(overrides: Record<string, unknown> = {}) {
  return {
    growthRate: 22,
    id: 'trend-1',
    mentions: 1200,
    platform: Platform.TIKTOK,
    topic: 'AI video',
    viralityScore: 82,
    ...overrides,
  };
}

function makeViralVideo(overrides: Record<string, unknown> = {}) {
  return {
    creatorHandle: 'creator',
    hashtags: ['AIAgents'],
    engagementRate: 8.5,
    id: 'viral-1',
    platform: Platform.TIKTOK,
    thumbnailUrl: 'https://example.test/thumbnail.jpg',
    title: 'Launch hook',
    velocity: 40,
    videoUrl: 'https://example.test/video',
    viralScore: 91,
    views: 100_000,
    ...overrides,
  };
}

function configureSuccessfulService() {
  const healthyPlatforms = ['youtube', 'twitter', 'reddit', 'tiktok'];
  mocks.getCorpusFreshnessHealth.mockResolvedValue({
    generatedAt: '2026-08-31T08:05:00.000Z',
    providerFailures: [],
    refreshHealth: healthyPlatforms.map((platform) => ({
      platform,
      dataset: 'videos',
      scope: 'global',
      outcome: 'native_available',
      lastAttemptAt: '2026-08-31T08:00:00.000Z',
      lastSuccessfulRefreshAt: '2026-08-31T08:00:00.000Z',
    })),
    segments: healthyPlatforms.map((platform) => ({
      id: `${platform}:native-api`,
      latestSeenAt: new Date().toISOString(),
      platform,
      provider: 'native-api',
      status: 'healthy',
    })),
    status: 'healthy',
    summary: {
      activeTrends: 2,
      failingProviders: 0,
      freshSegments: healthyPlatforms.length,
      platforms: healthyPlatforms,
      referenceRecords: 4,
      staleSegments: 0,
      totalSegments: healthyPlatforms.length,
    },
  });
  mocks.getPreferences.mockResolvedValue({
    categories: [],
    hashtags: [],
    keywords: ['ai video'],
  });
  mocks.getTrendsDiscovery.mockResolvedValue({
    trends: [
      makeTrend(),
      makeTrend({
        growthRate: -3,
        id: 'trend-2',
        platform: Platform.YOUTUBE,
        topic: 'Creator ops',
        viralityScore: 35,
      }),
    ],
  });
  mocks.getViralVideos.mockResolvedValue([
    makeViralVideo(),
    makeViralVideo({
      id: undefined,
      hashtags: ['other'],
      platform: Platform.YOUTUBE,
      title: 'External video',
      videoUrl: 'https://example.test/external-video',
    }),
  ]);
  mocks.getTrendingHashtags.mockResolvedValue([
    { hashtag: '#AIAgents', platform: Platform.TIKTOK },
  ]);
  mocks.getTrendingSounds.mockResolvedValue([
    { playUrl: 'https://example.test/sound', soundName: 'Launch audio' },
  ]);
}

describe('DiscoveryTrends', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.scanStatus = undefined;
    mocks.source = 'trends';
    mocks.scope = {
      brandId: 'brand-1',
      isReady: true,
      organizationId: 'org-1',
      pageScope: 'brand',
    };
    configureSuccessfulService();
    mocks.getTrendsService.mockResolvedValue({
      getCorpusFreshnessHealth: mocks.getCorpusFreshnessHealth,
      getPreferences: mocks.getPreferences,
      getTrendsDiscovery: mocks.getTrendsDiscovery,
      getTrendingHashtags: mocks.getTrendingHashtags,
      getTrendingSounds: mocks.getTrendingSounds,
      getViralVideos: mocks.getViralVideos,
    });
  });

  function renderDiscoveryTrends(isStrictMode: boolean = false) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const content = <DiscoveryTrends />;

    const rendered = render(
      <QueryClientProvider client={queryClient}>
        {isStrictMode ? <StrictMode>{content}</StrictMode> : content}
      </QueryClientProvider>,
    );
    return { ...rendered, queryClient };
  }

  it.each([undefined, 'outliers'])('shows openings for source %s', (source) => {
    mocks.source = source;
    renderDiscoveryTrends();
    expect(
      screen.getByRole('heading', { name: 'Caption openings' }),
    ).toBeInTheDocument();
    expect(mocks.getTrendsDiscovery).not.toHaveBeenCalled();
  });

  it('loads trend surfaces and routes interactive trend content for source=trends', async () => {
    renderDiscoveryTrends();

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Trends',
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    // Platforms are a Filters facet like everywhere else, not a tab row.
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByTestId('container')).toBeInTheDocument();
    expect(await screen.findByText('AI video')).toBeInTheDocument();
    expect(screen.getByText('Creator ops')).toBeInTheDocument();
    expect(screen.getByText('#AIAgents')).toBeInTheDocument();
    expect(screen.getByText('Launch audio')).toBeInTheDocument();
    // Collection diagnostics live behind the source-health button, not in the page body.
    expect(screen.queryByText(/Highest term volume/)).not.toBeInTheDocument();
    expect(screen.queryByText(/source segments fresh/)).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Sources healthy' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sources healthy' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Source health' })).getByText(
        'YouTube',
      ),
    ).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(/Native Api/)).not.toBeInTheDocument();

    // A real anchor, not a click handler: the router prefetches the trend
    // detail route before the click and cmd-click opens it in a new tab.
    expect(screen.getByRole('link', { name: 'Open AI video' })).toHaveAttribute(
      'href',
      '/org-1/brand-1/discovery/trends/trend-1',
    );

    // Brand relevance applies to public discovery evidence.
    await waitFor(() => {
      expect(mocks.getViralVideos).toHaveBeenCalledWith({
        brandId: 'brand-1',
        limit: 100,
        relevance: 'brand',
        platform: undefined,
        signal: expect.any(AbortSignal),
        timeframe: Timeframe.H72,
      });
    });
    const user = userEvent.setup();
    await selectFilterOption(user, 'Trend timeframe', '7 days');
    await waitFor(() => {
      expect(mocks.getViralVideos).toHaveBeenLastCalledWith({
        brandId: 'brand-1',
        limit: 100,
        relevance: 'brand',
        platform: undefined,
        signal: expect.any(AbortSignal),
        timeframe: Timeframe.D7,
      });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remix' }));
    expect(screen.getByTestId('remix-modal')).toHaveTextContent('Launch hook');
    fireEvent.click(screen.getByRole('button', { name: 'Close Remix' }));
    expect(screen.queryByTestId('remix-modal')).toBeNull();

    expect(
      screen
        .getAllByRole('link', { name: 'Open source' })
        .some(
          (link) =>
            link.getAttribute('href') === 'https://example.test/external-video',
        ),
    ).toBe(true);
  });

  it('defaults every surface to brand and changes all reads on explicit Market opt-in', async () => {
    renderDiscoveryTrends();
    await screen.findByText('AI video');
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'For this brand' }),
    ).not.toBeInTheDocument();
    for (const read of [
      mocks.getTrendsDiscovery,
      mocks.getViralVideos,
      mocks.getTrendingHashtags,
      mocks.getTrendingSounds,
    ]) {
      expect(read).toHaveBeenLastCalledWith(
        expect.objectContaining({
          relevance: 'brand',
          timeframe: Timeframe.H72,
        }),
      );
    }
    await selectFilterOption(
      userEvent.setup(),
      'Trend relevance',
      'Market trends',
    );
    await waitFor(() => {
      for (const read of [
        mocks.getTrendsDiscovery,
        mocks.getViralVideos,
        mocks.getTrendingHashtags,
        mocks.getTrendingSounds,
      ]) {
        expect(read).toHaveBeenLastCalledWith(
          expect.objectContaining({
            relevance: 'market',
            timeframe: Timeframe.H72,
          }),
        );
      }
    });
  });

  it('changes every platform read and clears the dependent hashtag filter', async () => {
    renderDiscoveryTrends();
    await screen.findByText('#AIAgents');
    fireEvent.click(screen.getByRole('button', { name: '#AIAgents' }));
    expect(screen.queryByText('External video')).not.toBeInTheDocument();
    const user = userEvent.setup();
    await selectFilterOption(user, 'Trend platform', 'YouTube');
    await waitFor(() => {
      for (const read of [
        mocks.getTrendsDiscovery,
        mocks.getViralVideos,
        mocks.getTrendingHashtags,
        mocks.getTrendingSounds,
      ]) {
        expect(read).toHaveBeenLastCalledWith(
          expect.objectContaining({ platform: 'youtube', relevance: 'brand' }),
        );
      }
    });
    expect(
      screen.queryByRole('button', { name: 'Clear hashtag filter' }),
    ).not.toBeInTheDocument();
  });

  it('preserves explicit research scope and separates caches across brand switches', async () => {
    const view = renderDiscoveryTrends();
    await screen.findByText('#AIAgents');
    await selectFilterOption(
      userEvent.setup(),
      'Trend relevance',
      'Market trends',
    );
    await waitFor(() =>
      expect(mocks.getTrendingSounds).toHaveBeenLastCalledWith(
        expect.objectContaining({ relevance: 'market' }),
      ),
    );
    mocks.scope = {
      ...mocks.scope,
      brandId: 'brand-2',
      organizationId: 'org-2',
    };
    mocks.getTrendingHashtags.mockResolvedValue([]);
    mocks.getTrendingSounds.mockResolvedValue([]);
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <DiscoveryTrends />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(mocks.getTrendingHashtags).toHaveBeenLastCalledWith(
        expect.objectContaining({ relevance: 'market', brandId: 'brand-2' }),
      ),
    );
    expect(screen.queryByText('#AIAgents')).not.toBeInTheDocument();
    expect(
      view.queryClient.getQueryData([
        'discovery-hashtags',
        'org-1',
        'brand-1',
        'market',
        '',
        Timeframe.H72,
      ]),
    ).toHaveLength(1);
    expect(
      view.queryClient.getQueryData([
        'discovery-hashtags',
        'org-2',
        'brand-2',
        'market',
        '',
        Timeframe.H72,
      ]),
    ).toEqual([]);
    mocks.scope = {
      ...mocks.scope,
      brandId: 'brand-1',
      organizationId: 'org-1',
    };
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <DiscoveryTrends />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    const relevanceFacet = await screen.findByRole('menuitem', {
      name: /^Trend relevance/,
    });
    relevanceFacet.focus();
    await user.keyboard('{ArrowRight}');
    expect(
      await screen.findByRole('menuitemradio', { name: /^Market trends/ }),
    ).toHaveAttribute('aria-checked', 'true');
  });

  it('filters the content gallery by the selected hashtag', async () => {
    renderDiscoveryTrends();
    await screen.findByText('#AIAgents');
    expect(await screen.findByText('External video')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '#AIAgents' }));
    expect(screen.getByText('Launch hook')).toBeInTheDocument();
    expect(screen.queryByText('External video')).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Clear hashtag filter' }),
    );
    expect(screen.getByText('External video')).toBeInTheDocument();
  });

  it('keeps missing collection evidence separate from preview warnings', async () => {
    mocks.getCorpusFreshnessHealth.mockResolvedValue({
      generatedAt: '2026-08-31T08:05:00.000Z',
      providerFailures: [
        {
          affectedTrendCount: 1,
          latestObservedAt: '2026-08-31T08:00:00.000Z',
          message: 'Fallback data is currently unavailable.',
          platform: 'youtube',
          provider: 'apify',
          reason: 'fallback_source_preview',
          retryAction: 'Wait for scheduled ingestion.',
          severity: 'warning',
        },
      ],
      segments: [],
      status: 'degraded',
      summary: {
        activeTrends: 2,
        failingProviders: 1,
        freshSegments: 0,
        platforms: ['youtube'],
        referenceRecords: 4,
        staleSegments: 0,
        totalSegments: 0,
      },
    });

    renderDiscoveryTrends();

    fireEvent.click(
      await screen.findByRole('button', { name: 'No collection recorded' }),
    );
    expect(
      screen.getByText(/Source previews use fallback data/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Live sync')).not.toBeInTheDocument();
    expect(
      screen.getByText('No saved collection attempts for this scope.'),
    ).toBeInTheDocument();
  });

  it('moves calm source health into the "..." menu on a phone', async () => {
    isDesktopNavigationMock.mockReturnValue(false);
    const user = userEvent.setup();
    renderDiscoveryTrends();

    await user.click(
      await screen.findByRole('button', { name: 'More actions' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Source health' }),
    );
    expect(
      screen.getByRole('dialog', { name: 'Source health' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'No collection recorded' }),
    ).not.toBeInTheDocument();
    isDesktopNavigationMock.mockReturnValue(true);
  });

  it('shows corpus health as unavailable when its request fails', async () => {
    mocks.getCorpusFreshnessHealth.mockRejectedValue(
      new Error('corpus health failed'),
    );

    renderDiscoveryTrends();

    fireEvent.click(await screen.findByRole('button', { name: 'Unavailable' }));
    expect(
      screen.getByText(/Collection health could not be loaded/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Checking collection')).not.toBeInTheDocument();
  });

  it('retains scoped query data when a reload fails and reports the failure', async () => {
    const { queryClient } = renderDiscoveryTrends();
    await screen.findByText('#AIAgents');
    await screen.findByText('Launch audio');
    mocks.getTrendsDiscovery.mockRejectedValue(new Error('topics failed'));
    mocks.getTrendingHashtags.mockRejectedValue(new Error('hashtags failed'));
    mocks.getTrendingSounds.mockRejectedValue(new Error('sounds failed'));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Some trend data could not be loaded.',
    );
    expect(screen.getByText('#AIAgents')).toBeInTheDocument();
    expect(screen.getByText('Launch audio')).toBeInTheDocument();
    expect(
      queryClient.getQueryData([
        'discovery-hashtags',
        'org-1',
        'brand-1',
        'brand',
        '',
        Timeframe.H72,
      ]),
    ).toEqual([{ hashtag: '#AIAgents', platform: Platform.TIKTOK }]);
  });

  it('renders an empty observed topic state without requiring connections', async () => {
    mocks.getPreferences.mockResolvedValue({
      categories: [],
      hashtags: [],
      keywords: ['ai video'],
    });
    mocks.getTrendsDiscovery.mockResolvedValue({ trends: [] });
    renderDiscoveryTrends();
    expect(
      await screen.findByText('No trends match this brand yet.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Connect your social accounts/),
    ).not.toBeInTheDocument();
  });

  it('aborts the corpus health request across a Strict Mode remount', async () => {
    mocks.getCorpusFreshnessHealth.mockReturnValue(
      new Promise(() => undefined),
    );

    const view = renderDiscoveryTrends(true);

    await waitFor(() => {
      expect(mocks.getCorpusFreshnessHealth).toHaveBeenCalled();
    });

    const corpusHealthCall = mocks.getCorpusFreshnessHealth.mock.calls.at(-1);
    const corpusHealthSignal = corpusHealthCall?.[0] as AbortSignal;
    view.unmount();
    expect(corpusHealthSignal.aborted).toBe(true);
  });

  it('falls back to the shared market feed when brand trends are empty and shows the scan limit CTA when no scans remain', async () => {
    mocks.scanStatus = {
      hasPlan: false,
      library: 'trends',
      limit: { maxScans: 1, windowHours: 168 },
      nextAvailableAt: '2026-12-20T12:00:00.000Z',
      remaining: 0,
      used: 1,
    };
    mocks.getTrendsDiscovery.mockImplementation(
      async ({ relevance }: { relevance: string }) =>
        relevance === 'market'
          ? { trends: [makeTrend({ id: 'market-1', topic: 'Market topic' })] }
          : { trends: [] },
    );
    mocks.getViralVideos.mockImplementation(
      async ({ relevance }: { relevance: string }) =>
        relevance === 'market'
          ? [makeViralVideo({ id: 'market-video', title: 'Market video' })]
          : [],
    );
    mocks.getTrendingHashtags.mockImplementation(
      async ({ relevance }: { relevance: string }) =>
        relevance === 'market'
          ? [{ hashtag: '#MarketTag', platform: Platform.TIKTOK }]
          : [],
    );
    mocks.getTrendingSounds.mockImplementation(
      async ({ relevance }: { relevance: string }) =>
        relevance === 'market'
          ? [
              {
                playUrl: 'https://example.test/sound',
                soundName: 'Market sound',
              },
            ]
          : [],
    );

    renderDiscoveryTrends();

    expect(await screen.findByText('Market topic')).toBeInTheDocument();
    expect(await screen.findByText('Market video')).toBeInTheDocument();
    expect(await screen.findByText('#MarketTag')).toBeInTheDocument();
    expect(await screen.findByText('Market sound')).toBeInTheDocument();
    expect(screen.getByTestId('shared-trends-fallback')).toHaveTextContent(
      'Showing shared market trends',
    );
    const limitAlert = screen.getByTestId('research-scan-limit');
    expect(
      within(limitAlert).getByRole('link', { name: 'See plans' }),
    ).toHaveAttribute(
      'href',
      expect.stringContaining('settings=organization%2Fsubscription'),
    );
    expect(
      within(screen.getByTestId('shared-trends-fallback')).queryByRole('link', {
        name: 'See plans',
      }),
    ).not.toBeInTheDocument();
    expect(mocks.scanNiche).not.toHaveBeenCalled();
  });

  it('shows the set niche keywords CTA instead of subscribe when a subscribed brand has no niche keywords', async () => {
    mocks.scanStatus = {
      hasPlan: true,
      library: 'trends',
      limit: { maxScans: 5, windowHours: 24 },
      nextAvailableAt: null,
      remaining: 5,
      used: 0,
    };
    mocks.getPreferences.mockResolvedValue({
      categories: [],
      hashtags: [],
      keywords: [],
    });
    mocks.getTrendsDiscovery.mockImplementation(
      async ({ relevance }: { relevance: string }) =>
        relevance === 'market'
          ? { trends: [makeTrend({ id: 'market-1', topic: 'Shared topic' })] }
          : { trends: [] },
    );
    mocks.getViralVideos.mockResolvedValue([]);
    mocks.getTrendingHashtags.mockResolvedValue([]);
    mocks.getTrendingSounds.mockResolvedValue([]);

    renderDiscoveryTrends();

    expect(await screen.findByText('Shared topic')).toBeInTheDocument();
    const fallback = screen.getByTestId('shared-trends-fallback');
    expect(fallback).toHaveTextContent('Showing shared market trends');
    expect(
      within(fallback).getByRole('link', { name: 'Set niche keywords' }),
    ).toHaveAttribute(
      'href',
      expect.stringContaining('settings=brand%2Fprofile'),
    );
    expect(
      screen.queryByRole('link', { name: 'See plans' }),
    ).not.toBeInTheDocument();
  });
});
