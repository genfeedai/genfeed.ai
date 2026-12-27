import {
  AdsChannel,
  AdsPlatform,
  type AdsResearchDetail,
} from '@genfeedai/contracts/interfaces';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';

vi.mock('@/features/settings/modal/use-settings-modal', () => ({
  useSettingsModalHref: () => (pageId: string) =>
    `?settings=${encodeURIComponent(pageId)}`,
}));

vi.mock(
  '@genfeedai/hooks/ui/use-intersection-observer/use-intersection-observer',
  () => ({
    useIntersectionObserver: () => ({
      isIntersecting: true,
      ref: { current: null },
    }),
  }),
);

vi.mock(
  '@hooks/ui/use-intersection-observer/use-intersection-observer',
  () => ({
    useIntersectionObserver: () => ({
      isIntersecting: true,
      ref: { current: null },
    }),
  }),
);

const agentApp = vi.hoisted(() => ({ isAvailable: true }));

const useBrandMock = vi.fn();
const createRemixWorkflowMock = vi.fn();
const generateAdPackMock = vi.fn();
const getAdsResearchServiceMock = vi.fn();
const remixAvailability = vi.hoisted(() => ({ isAvailable: true }));
const watchlistHook = vi.hoisted(() => ({
  advertisers: [] as unknown[],
  loadError: null as string | null,
  onPolled: undefined as (() => void) | undefined,
  scanStatus: undefined as { remaining: number | null } | undefined,
  suggestions: [] as string[],
}));
const openRemixMock = vi.fn();
const prepareCampaignForReviewMock = vi.fn();
const saveSavedAdsMock = vi.fn();
const unsaveSavedAdsMock = vi.fn();
const updateSavedNotesMock = vi.fn();
const savedAdsState: { savedAds: Array<Record<string, unknown>> } = {
  savedAds: [],
};
let useQueryCallIndex = 0;

const publicAd = {
  accountName: 'Founders Club',
  body: 'Meta ad body copy',
  channel: 'all',
  credentialId: 'cred-meta',
  headline: 'Meta hook copy',
  id: 'public-1',
  imageUrls: ['https://cdn.example.com/meta-ad.jpg'],
  industry: 'SaaS',
  metrics: {
    conversions: 11,
    ctr: 1.3,
    performanceScore: 96,
    roas: 4.2,
    spendEfficiency: 1.4,
  },
  longevity: { daysLive: 120, isStillRunning: true, score: 100 },
  platform: 'meta',
  source: 'public',
  title: 'Meta hook story',
} as const;

const connectedAd = {
  accountName: 'Growth Account',
  adAccountId: 'acct-google-1',
  body: 'Google search ad body',
  channel: AdsChannel.SEARCH,
  credentialId: 'cred-google',
  headline: 'Google lead gen headline',
  id: 'connected-1',
  industry: 'Marketing',
  explanation: 'Search intent with a clear promise converts well.',
  loginCustomerId: 'mcc-111',
  metrics: {
    conversions: 19,
    ctr: 2.4,
    performanceScore: 99,
    roas: 5.5,
    spendEfficiency: 2.1,
  },
  platform: AdsPlatform.GOOGLE,
  source: 'my_accounts',
  sourceId: 'source-google-1',
  title: 'Google lead gen winner',
} as const;

const detailResult = {
  accountName: 'Growth Account',
  campaignName: 'Search Prospecting',
  channel: 'search',
  creative: {
    body: 'Search detail body',
    headline: 'Search detail headline',
  },
  explanation: 'The ad aligns to search intent and converts well.',
  landingPageUrl: 'https://example.com/landing',
  metrics: {
    ctr: 2.4,
    roas: 5.5,
  },
  patternSummary: [
    {
      id: 'pattern-1',
      label: 'Intent capture',
      score: 93,
      summary: 'Uses search intent and a clear promise.',
    },
  ],
  platform: 'google',
  status: 'active',
  title: 'Google lead gen detail',
} as const;

const resultsState = {
  connectedAds: [connectedAd],
  filters: {},
  publicAds: [publicAd],
  summary: {
    connectedCount: 1,
    publicCount: 1,
    reviewPolicy:
      'Launch plans require review. Ads Research does not create external campaign objects.',
    selectedPlatform: 'all',
    selectedSource: 'all',
  },
};

const adAccountsState = [
  {
    currency: 'USD',
    id: 'acct-google-1',
    name: 'Growth Account',
    platform: 'google',
    status: 'active',
    timezone: 'UTC',
  },
];

/** One `useQuery` result per call, in the order the page client calls it. */
type QueryState = {
  data: unknown;
  error: Error | null;
  isLoading: boolean;
  refetch: Mock;
};

const useQueryStates: QueryState[] = [
  {
    data: resultsState,
    error: null,
    isLoading: false,
    refetch: vi.fn(),
  },
  {
    data: adAccountsState,
    error: null,
    isLoading: false,
    refetch: vi.fn(),
  },
  {
    data: detailResult,
    error: null,
    isLoading: false,
    refetch: vi.fn(),
  },
  {
    data: [] as string[],
    error: null,
    isLoading: false,
    refetch: vi.fn(),
  },
];

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// The shell owns the real sidebar chrome; this stand-in renders the panel in
// place with the sidebar header's title and close control.
vi.mock('@contexts/ui/context-sidebar-context', () => ({
  useContextSidebar: () => null,
  ContextSidebarPanel: ({
    children,
    onClose,
    selection,
  }: {
    children: ReactNode;
    onClose?: () => void;
    selection: { title: string } | null;
  }) =>
    selection ? (
      <section aria-label="Selection details">
        <h2>{selection.title}</h2>
        <button type="button" aria-label="Close detail" onClick={onClose} />
        {children}
      </section>
    ) : null,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog, useLocale: () => 'en' };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useParams: () => ({
    brandSlug: 'moonrise-studio',
    orgSlug: 'moonrise-org',
  }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => useBrandMock(),
}));

vi.mock('@/features/research/remix/DiscoveryRemixProvider', () => ({
  useOptionalDiscoveryRemix: () =>
    remixAvailability.isAvailable ? { openRemix: openRemixMock } : null,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getAdsResearchServiceMock,
}));

vi.mock('@/hooks/data/analytics/use-saved-ads/use-saved-ads', () => ({
  useSavedAds: () => ({
    brandId: 'brand-1',
    error: null,
    isLoading: false,
    isMutating: false,
    save: saveSavedAdsMock,
    savedAds: savedAdsState.savedAds,
    unsave: unsaveSavedAdsMock,
    updateNotes: updateSavedNotesMock,
  }),
}));

// The watchlist owns its own queries. Mocked whole rather than left to the
// positional `useQuery` stub below, which binds call order to the three
// research queries and would silently reassign them.
// The saved-ads search owns its own query, so it is mocked whole for the same
// reason as the watchlist.
const discoveryHook = vi.hoisted(() => ({
  state: {
    brandId: 'brand-1',
    countries: ['US', 'FR'],
    country: 'all',
    format: 'visual',
    isActive: false,
    provider: 'meta' as string | null,
    refetch: vi.fn(),
    sampleCount: 0,
    setCountry: vi.fn(),
    setFormat: vi.fn(),
    status: 'idle',
    tiles: [] as unknown[],
  },
}));
vi.mock('./useAdsDiscovery', () => ({
  useAdsDiscovery: () => discoveryHook.state,
}));

vi.mock('./useAdsResearchWatchlist', () => ({
  useAdsResearchWatchlist: (onPolled?: () => void) => {
    watchlistHook.onPolled = onPolled;
    return {
      addAdvertiser: vi.fn(),
      advertisers: watchlistHook.advertisers,
      isAdding: false,
      isLoading: false,
      loadError: watchlistHook.loadError,
      readiness: [],
      pollAdvertiser: vi.fn(),
      removeAdvertiser: vi.fn(),
      scanStatus: watchlistHook.scanStatus,
      suggestions: watchlistHook.suggestions,
    };
  },
}));

// The scan components read the real intl formatter and the org URL; the page
// only decides where they go, so they are stood in for here and covered by
// `research-scans.test.tsx`.
vi.mock('@/features/research/scans/ResearchScanBadge', () => ({
  default: ({ status }: { status?: { remaining: number | null } }) =>
    status ? <span data-testid="scan-badge">{status.remaining}</span> : null,
}));
vi.mock('@/features/research/scans/ResearchScanLimitAlert', () => ({
  default: ({ status }: { status?: { remaining: number | null } }) =>
    status?.remaining === 0 ? <div data-testid="scan-limit" /> : null,
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => useQueryStates[useQueryCallIndex++ % useQueryStates.length],
  useQueryClient: () => ({
    setQueryData: vi.fn(),
  }),
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    headerTabs,
    label,
    leading,
    refresh,
    right,
  }: {
    children: ReactNode;
    headerTabs?: {
      activeTab?: string;
      items?: Array<{ id: string; label: string }>;
      onTabChange?: (tabId: string) => void;
    };
    label?: string;
    leading?: ReactNode;
    refresh?: ReactNode;
    right?: ReactNode;
  }) => (
    <section>
      <header>
        <h1>{label}</h1>
        {leading}
        <div data-testid="container-refresh">{refresh}</div>
        {headerTabs?.items ? (
          <nav>
            {headerTabs.items.map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={headerTabs.activeTab === tab.id}
                onClick={() => headerTabs.onTabChange?.(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        ) : null}
        {right}
      </header>
      <div>{children}</div>
    </section>
  ),
}));

vi.mock('@ui/buttons/refresh/button-refresh/ButtonRefresh', () => ({
  default: ({ onClick }: { isRefreshing?: boolean; onClick?: () => void }) => (
    <button type="button" onClick={onClick}>
      Refresh
    </button>
  ),
}));

vi.mock('@ui/primitives/badge', () => ({
  Badge: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

vi.mock('@ui/primitives/alert', () => ({
  Alert: ({
    children,
    className,
  }: {
    children?: ReactNode;
    className?: string;
  }) => (
    <div className={className} role="alert">
      {children}
    </div>
  ),
}));

// Stub commits every keystroke synchronously; the real primitive debounces.
vi.mock('@ui/primitives/searchbar', () => ({
  default: ({
    onSearch,
    placeholder,
    value,
  }: {
    onSearch: (value: string) => void;
    placeholder?: string;
    value: string;
  }) => (
    <div>
      <input
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onSearch(event.target.value)}
      />
      <button onClick={() => onSearch('')} type="button">
        Clear
      </button>
    </div>
  ),
}));

vi.mock('@ui/navigation/view-menu/ViewMenu', () => ({
  default: ({ onChange }: { onChange: (value: string) => void }) => (
    <div data-testid="view-toggle">
      <button type="button" onClick={() => onChange('table')}>
        Table view
      </button>
      <button type="button" onClick={() => onChange('grid')}>
        Grid view
      </button>
    </div>
  ),
}));

vi.mock('@ui/primitives/input', () => ({
  Input: ({
    onChange,
    placeholder,
    value,
  }: {
    onChange: (event: { target: { value: string } }) => void;
    placeholder?: string;
    value: string;
  }) => (
    <input
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event as never)}
    />
  ),
}));

// The real menu is covered by FilterMenu's own tests; here every option is a
// plain button named "<facet>: <option>" so page wiring can be asserted.
vi.mock('@ui/navigation/filter-menu/FilterMenu', () => ({
  default: ({
    facets,
    onClear,
  }: {
    facets: Array<{
      key: string;
      label: string;
      onChange: (value: string) => void;
      options: Array<{ count?: number; label: string; value: string }>;
    }>;
    onClear: () => void;
  }) => (
    <div data-testid="filter-menu">
      {facets.map((facet) => (
        <fieldset aria-label={facet.label} key={facet.key}>
          {facet.options.map((option) => (
            <button
              data-count={option.count}
              key={option.value}
              onClick={() => facet.onChange(option.value)}
              type="button"
            >
              {`${facet.label}: ${option.label}`}
            </button>
          ))}
        </fieldset>
      ))}
      <button onClick={onClear} type="button">
        Clear filters
      </button>
    </div>
  ),
}));

import { DetailSidebar } from './AdsResearchDetailSidebar';
import AdsResearchPageClient from './AdsResearchPageClient';
import {
  buildSaveAdInput,
  useAdsResearchPageClient,
} from './useAdsResearchPageClient';

function getSourceSelect() {
  return screen.getByRole('group', { name: 'Source' });
}

// Every app is on offer unless a test turns the agent off.
vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useHasAppsBeyondDashboard: () => true,
  useIsAppAvailable: (appId: string) =>
    appId !== 'agent' || agentApp.isAvailable,
  useIsHrefAvailable: () => () => true,
}));

describe('AdsResearchPageClient', () => {
  beforeEach(() => {
    Object.assign(discoveryHook.state, {
      isActive: false,
      provider: 'meta',
      sampleCount: 0,
      status: 'idle',
      tiles: [],
    });
    discoveryHook.state.refetch.mockClear();
    discoveryHook.state.setCountry.mockClear();
    discoveryHook.state.setFormat.mockClear();
    vi.clearAllMocks();
    watchlistHook.advertisers = [];
    watchlistHook.loadError = null;
    watchlistHook.scanStatus = undefined;
    watchlistHook.suggestions = [];
    savedAdsState.savedAds = [];
    remixAvailability.isAvailable = true;
    agentApp.isAvailable = true;
    useQueryCallIndex = 0;
    useQueryStates[0].data = resultsState;
    useQueryStates[0].error = null;
    useQueryStates[0].isLoading = false;
    useQueryStates[1].data = adAccountsState;
    useQueryStates[1].error = null;
    useQueryStates[1].isLoading = false;
    useQueryStates[2].data = detailResult;
    useQueryStates[2].error = null;
    useQueryStates[2].isLoading = false;
    useQueryStates[3].data = [];
    createRemixWorkflowMock.mockResolvedValue({
      adPack: {
        assetCreativeBrief: 'Workflow creative brief',
        campaignRecipe: {
          budgetStrategy: 'Start with a $50 daily validation budget.',
          channel: 'search',
          placements: ['Search'],
          platform: 'google',
        },
        cta: 'Book demo',
        headlines: ['Workflow headline'],
        primaryText: 'Workflow primary text',
        targetingNotes: 'Target founders.',
      },
      workflowDescription: 'Workflow description',
      workflowId: 'workflow-1',
      workflowName: 'Ads remix workflow',
    });
    generateAdPackMock.mockResolvedValue({
      assetCreativeBrief: 'Ad pack creative brief',
      campaignRecipe: {
        budgetStrategy: 'Spend carefully.',
        channel: 'search',
        placements: ['Search'],
        platform: 'google',
      },
      cta: 'Start now',
      headlines: ['Ad pack headline'],
      primaryText: 'Ad pack primary text',
      targetingNotes: 'Target operators.',
    });
    prepareCampaignForReviewMock.mockResolvedValue({
      ad: { name: 'Launch ad' },
      adPack: {
        assetCreativeBrief: 'Launch creative brief',
        campaignRecipe: {
          budgetStrategy: 'Launch with a constrained test budget.',
          channel: 'search',
          placements: ['Search'],
          platform: 'google',
        },
        cta: 'Launch',
        headlines: ['Launch headline'],
        primaryText: 'Launch primary text',
        targetingNotes: 'Target high-intent searches.',
      },
      adSet: { name: 'Launch ad set', optimizationGoal: 'Conversions' },
      campaign: { name: 'Launch campaign', objective: 'Conversions' },
      notes: ['Review creative before publishing.'],
      publishMode: 'paused',
      workflowId: 'workflow-launch',
      workflowName: 'Launch workflow',
    });
    getAdsResearchServiceMock.mockResolvedValue({
      createRemixWorkflow: createRemixWorkflowMock,
      generateAdPack: generateAdPackMock,
      listIndustries: vi.fn().mockResolvedValue([]),
      prepareCampaignForReview: prepareCampaignForReviewMock,
    });
    useBrandMock.mockReturnValue({
      brandId: 'brand-1',
      isBrandScopeResolved: true,
      isReady: true,
      selectedBrand: {
        credentials: [
          {
            externalHandle: 'Google Ads',
            id: 'cred-google',
            isConnected: true,
            platform: 'google',
          },
          {
            externalHandle: 'Meta Ads',
            id: 'cred-meta',
            isConnected: true,
            platform: 'meta',
          },
        ],
        label: 'Moonrise Studio',
      },
    });
  });

  it('refreshes the ads results after a watchlist poll', () => {
    useQueryStates[0].refetch.mockClear();

    render(<AdsResearchPageClient />);
    watchlistHook.onPolled?.();

    expect(useQueryStates[0].refetch).toHaveBeenCalledTimes(1);
  });

  it('filters ads, opens detail sidebar, and exposes remix and planning actions', () => {
    useQueryStates[0].refetch.mockClear();
    useQueryStates[1].refetch.mockClear();
    useQueryStates[2].refetch.mockClear();

    const { container } = render(<AdsResearchPageClient />);

    expect(screen.getByRole('heading', { name: 'Ads' })).toBeInTheDocument();
    // Launch policy is a footnote when credentials exist — not a second alert.
    expect(
      screen.getByText(/No external campaign objects are created/i),
    ).toBeInTheDocument();
    expect(screen.queryByText('Launch policy')).not.toBeInTheDocument();
    expect(screen.queryByText('Review Policy')).not.toBeInTheDocument();
    expect(screen.getByTestId('filter-menu')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search ads')).toBeInTheDocument();
    expect(screen.getByText('Meta hook story')).toBeInTheDocument();
    expect(screen.getByText('Google lead gen winner')).toBeInTheDocument();

    expect(screen.getByRole('group', { name: 'Metric' })).toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: 'Timeframe' }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Search ads'), {
      target: { value: 'google' },
    });

    expect(screen.queryByText('Meta hook story')).not.toBeInTheDocument();
    expect(screen.getByText('Google lead gen winner')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', {
        name: /^Select Google lead gen winner for research context$/i,
      }),
    );

    expect(
      screen.getByRole('heading', { name: 'Ad detail' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Google lead gen detail')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /close detail/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /remix for my brand/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /create workflow/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /build launch plan/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /open landing page/i }),
    ).toHaveAttribute('href', 'https://example.com/landing');
    expect(screen.queryByText('Workflow Created')).not.toBeInTheDocument();
    expect(container).toBeInTheDocument();
  });

  it('switches to table mode, refreshes, and runs remix workflow actions', async () => {
    render(<AdsResearchPageClient />);

    fireEvent.click(screen.getByRole('button', { name: 'Table view' }));
    expect(screen.getByText('Platform')).toBeInTheDocument();
    expect(screen.getByText('Title')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Sort: CTR (High → Low)' }),
    );
    expect(screen.getByText('2.40')).toBeInTheDocument();

    const refreshButton = screen.getByRole('button', { name: 'Refresh' });
    // Refresh is passed through the Container `refresh` slot; the filters sit
    // inside the search field in the leading slot.
    expect(screen.getByTestId('container-refresh')).toContainElement(
      refreshButton,
    );
    const searchField = screen.getByPlaceholderText('Search ads').closest('div')
      ?.parentElement as HTMLElement;
    expect(searchField).toContainElement(screen.getByTestId('filter-menu'));
    fireEvent.click(refreshButton);
    expect(useQueryStates[0].refetch).toHaveBeenCalled();

    fireEvent.click(screen.getByText('Google lead gen winner'));
    fireEvent.click(screen.getByRole('button', { name: /create workflow/i }));

    expect(await screen.findByText('Workflow Created')).toBeInTheDocument();
    expect(screen.getByText('Ads remix workflow')).toBeInTheDocument();
    expect(createRemixWorkflowMock).toHaveBeenCalledWith(
      expect.objectContaining({
        adId: 'source-google-1',
        brandName: 'Moonrise Studio',
        source: 'my_accounts',
      }),
    );
    expect(
      screen.getByRole('link', { name: /open workflow editor/i }),
    ).toHaveAttribute(
      'href',
      '/moonrise-org/moonrise-studio/automation/workflows/workflow-1',
    );
  });

  it('keeps table save controls from bubbling keyboard selection to the row', () => {
    render(<AdsResearchPageClient />);

    fireEvent.click(screen.getByRole('button', { name: 'Table view' }));
    fireEvent.keyDown(
      screen.getByRole('button', { name: 'Save Google lead gen winner' }),
      { key: 'Enter' },
    );

    expect(
      screen.queryByRole('heading', { name: 'Ad detail' }),
    ).not.toBeInTheDocument();
  });

  it('opens a typed prefilled brief and a non-publishing launch plan for selected connected ads', async () => {
    render(<AdsResearchPageClient />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Platform: Google + YouTube' }),
    );
    expect(
      screen.getByRole('group', { name: 'Google channel' }),
    ).toBeInTheDocument();
    expect(screen.getByPlaceholderText('MCC / manager ID')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', {
        name: /^Select Google lead gen winner for research context$/i,
      }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: /remix for my brand/i }),
    );

    expect(openRemixMock).toHaveBeenCalledWith({
      adAccountId: 'acct-google-1',
      adId: 'source-google-1',
      channel: 'search',
      credentialId: 'cred-google',
      kind: 'connected_ad',
      loginCustomerId: 'mcc-111',
      platform: 'google',
    });
    expect(generateAdPackMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /build launch plan/i }));

    expect(await screen.findByText('Launch Plan Ready')).toBeInTheDocument();
    expect(
      screen.getByText('No external ad objects were created'),
    ).toBeInTheDocument();
    expect(screen.getByText('Launch campaign')).toBeInTheDocument();
    expect(
      screen.getByText('Review creative before publishing.'),
    ).toBeInTheDocument();
    expect(prepareCampaignForReviewMock).toHaveBeenCalledWith(
      expect.objectContaining({
        campaignName: 'Moonrise Studio Google Campaign',
        createWorkflow: true,
        dailyBudget: 50,
      }),
    );
    expect(
      screen.getByRole('link', { name: /open linked workflow/i }),
    ).toHaveAttribute(
      'href',
      '/moonrise-org/moonrise-studio/automation/workflows/workflow-launch',
    );
  });

  it('opens a public ad remix from its performance record id', () => {
    render(<AdsResearchPageClient />);

    fireEvent.click(
      screen.getByRole('button', {
        name: /^Select Meta hook story for research context$/i,
      }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: /remix for my brand/i }),
    );

    expect(openRemixMock).toHaveBeenCalledWith({
      adPerformanceId: 'public-1',
      kind: 'public_ad',
    });
  });

  it('saves from a card and remixes a saved match by durable snapshot id', () => {
    const { rerender } = render(<AdsResearchPageClient />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Save Meta hook story' }),
    );
    expect(saveSavedAdsMock).toHaveBeenCalledWith([
      expect.objectContaining({
        adId: 'public-1',
        brandId: 'brand-1',
        source: 'public',
      }),
    ]);

    savedAdsState.savedAds = [
      {
        brandId: 'brand-1',
        capturedAt: '2026-08-30T10:00:00.000Z',
        channel: 'all',
        createdAt: '2026-08-30T10:00:00.000Z',
        explanation: 'Saved evidence',
        id: 'saved-1',
        imageUrls: ['https://files.example/copied.jpg'],
        isDeleted: false,
        metrics: {},
        organizationId: 'org-1',
        patternSummary: [],
        platform: 'meta',
        source: 'public',
        sourceAdId: 'public-1',
        sourceRecordId: 'public-1',
        title: 'Meta hook story',
        updatedAt: '2026-08-30T10:00:00.000Z',
        usagePolicy: 'remix_allowed',
        userId: 'opaque-user',
        videoUrls: [],
      },
    ];
    rerender(<AdsResearchPageClient />);
    fireEvent.click(
      screen.getByRole('button', {
        name: /^Select Meta hook story for research context$/i,
      }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: /remix for my brand/i }),
    );

    expect(openRemixMock).toHaveBeenCalledWith({
      kind: 'saved_ad',
      savedAdId: 'saved-1',
    });
  });

  it('keeps live detail open after unsaving a matched snapshot', async () => {
    savedAdsState.savedAds = [
      {
        brandId: 'brand-1',
        capturedAt: '2026-08-30T10:00:00.000Z',
        channel: 'all',
        createdAt: '2026-08-30T10:00:00.000Z',
        explanation: 'Saved evidence',
        id: 'saved-1',
        imageUrls: [],
        isDeleted: false,
        metrics: {},
        organizationId: 'org-1',
        patternSummary: [],
        platform: 'meta',
        source: 'public',
        sourceAdId: 'public-1',
        title: 'Meta hook story',
        updatedAt: '2026-08-30T10:00:00.000Z',
        usagePolicy: 'remix_allowed',
        userId: 'opaque-user',
        videoUrls: [],
      },
    ];
    render(<AdsResearchPageClient />);
    fireEvent.click(
      screen.getByRole('button', {
        name: /^Select Meta hook story for research context$/i,
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Unsave' }));

    expect(unsaveSavedAdsMock).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'saved-1' }),
    ]);
    expect(
      screen.getByRole('heading', { name: 'Ad detail' }),
    ).toBeInTheDocument();
  });

  it('catches a rejected save mutation inside the detail surface', async () => {
    saveSavedAdsMock.mockRejectedValueOnce(new Error('save failed'));
    render(<AdsResearchPageClient />);
    fireEvent.click(
      screen.getByRole('button', {
        name: /^Select Meta hook story for research context$/i,
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('save failed')).toBeInTheDocument();
  });

  it('does not submit an empty save for a stale saved identifier', () => {
    useQueryStates[0].data = {
      ...resultsState,
      publicAds: [{ ...publicAd, savedAdId: 'stale-saved-id' }],
    };
    render(<AdsResearchPageClient />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Unsave Meta hook story' }),
    );

    expect(saveSavedAdsMock).not.toHaveBeenCalled();
    expect(unsaveSavedAdsMock).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        'This saved snapshot is no longer available. Refresh and try again.',
      ),
    ).toBeInTheDocument();
  });

  it('clears an unsaved note draft when the selected snapshot changes', () => {
    const firstDetail: AdsResearchDetail = {
      channel: AdsChannel.ALL,
      creative: {},
      explanation: 'Saved evidence',
      id: 'source-1',
      metrics: {},
      platform: AdsPlatform.META,
      savedAdId: 'saved-1',
      source: 'public',
      sourceId: 'source-1',
      title: 'Saved A',
      usagePolicy: 'remix_allowed',
    };
    const sharedProps = {
      actionError: null,
      adPackResult: null,
      brandLabel: 'Moonrise',
      busyAction: null,
      detailLoading: false,
      href: (path: string) => path,
      launchPrepResult: null,
      onOpenRemix: vi.fn(),
      onRunAction: vi.fn(),
      onToggleSaved: vi.fn(),
      onUpdateSavedNote: updateSavedNotesMock,
      savedMutating: false,
      workflowResult: null,
    };
    const { rerender } = render(
      <DetailSidebar
        {...sharedProps}
        detail={firstDetail}
        selectedAd={{
          id: 'source-1',
          platform: AdsPlatform.META,
          savedAdId: 'saved-1',
          source: 'public',
        }}
      />,
    );

    fireEvent.change(screen.getByLabelText('Brand note'), {
      target: { value: 'Draft for A' },
    });
    expect(screen.getByLabelText('Brand note')).toHaveValue('Draft for A');

    rerender(
      <DetailSidebar
        {...sharedProps}
        detail={{
          ...firstDetail,
          id: 'source-2',
          savedAdId: 'saved-2',
          sourceId: 'source-2',
          title: 'Saved B',
        }}
        selectedAd={{
          id: 'source-2',
          platform: AdsPlatform.META as const,
          savedAdId: 'saved-2',
          source: 'public',
        }}
      />,
    );

    expect(screen.getByLabelText('Brand note')).toHaveValue('');
  });

  it('hides the launch plan action where no ad account can be chosen', () => {
    const props = {
      actionError: null,
      adPackResult: null,
      brandLabel: 'Moonrise',
      busyAction: null,
      detail: {
        channel: AdsChannel.ALL,
        creative: {},
        explanation: 'Live evidence',
        id: 'source-1',
        metrics: {},
        platform: AdsPlatform.META as const,
        source: 'public' as const,
        sourceId: 'source-1',
        title: 'Live ad',
        usagePolicy: 'remix_allowed' as const,
      },
      detailLoading: false,
      href: (path: string) => path,
      launchPrepResult: null,
      onOpenRemix: vi.fn(),
      onRunAction: vi.fn(),
      onToggleSaved: vi.fn(),
      onUpdateSavedNote: updateSavedNotesMock,
      savedMutating: false,
      selectedAd: {
        id: 'source-1',
        platform: AdsPlatform.META as const,
        source: 'public' as const,
      },
      workflowResult: null,
    };
    const { rerender } = render(<DetailSidebar {...props} />);
    expect(
      screen.getByRole('button', { name: 'Build launch plan' }),
    ).toBeInTheDocument();

    rerender(<DetailSidebar {...props} isLaunchPlanAvailable={false} />);
    expect(
      screen.queryByRole('button', { name: 'Build launch plan' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the note being typed when the saved note is read again', () => {
    const detail: AdsResearchDetail = {
      channel: AdsChannel.ALL,
      creative: {},
      explanation: 'Saved evidence',
      id: 'source-1',
      metrics: {},
      platform: AdsPlatform.META as const,
      savedAdId: 'saved-1',
      savedNote: 'Old note',
      source: 'public',
      sourceId: 'source-1',
      title: 'Saved A',
      usagePolicy: 'remix_allowed',
    };
    const props = {
      actionError: null,
      adPackResult: null,
      brandLabel: 'Moonrise',
      busyAction: null,
      detailLoading: false,
      href: (path: string) => path,
      launchPrepResult: null,
      onOpenRemix: vi.fn(),
      onRunAction: vi.fn(),
      onToggleSaved: vi.fn(),
      onUpdateSavedNote: updateSavedNotesMock,
      savedMutating: false,
      selectedAd: {
        id: 'source-1',
        platform: AdsPlatform.META as const,
        savedAdId: 'saved-1',
        source: 'public' as const,
      },
      workflowResult: null,
    };
    const { rerender } = render(<DetailSidebar {...props} detail={detail} />);

    expect(screen.getByLabelText('Brand note')).toHaveValue('Old note');
    fireEvent.change(screen.getByLabelText('Brand note'), {
      target: { value: 'Old note, plus what I am typing' },
    });

    rerender(
      <DetailSidebar
        {...props}
        detail={{ ...detail, savedNote: 'Old note' }}
      />,
    );
    rerender(
      <DetailSidebar
        {...props}
        detail={{ ...detail, savedNote: 'Note from another tab' }}
      />,
    );

    expect(screen.getByLabelText('Brand note')).toHaveValue(
      'Old note, plus what I am typing',
    );
  });

  it('inherits selected account scope when a connected result omits it', () => {
    expect(
      buildSaveAdInput(
        {
          ...connectedAd,
          adAccountId: undefined,
          credentialId: undefined,
          loginCustomerId: undefined,
        },
        {
          adAccountId: 'acct-filtered',
          brandId: 'brand-1',
          credentialId: 'cred-filtered',
          loginCustomerId: 'mcc-filtered',
        },
      ),
    ).toEqual({
      adAccountId: 'acct-filtered',
      adId: 'source-google-1',
      brandId: 'brand-1',
      channel: 'search',
      credentialId: 'cred-filtered',
      loginCustomerId: 'mcc-filtered',
      platform: 'google',
      source: 'my_accounts',
    });
  });

  it('does not join a saved snapshot to a different research ad', () => {
    savedAdsState.savedAds = [
      {
        brandId: 'brand-1',
        capturedAt: '2026-08-30T10:00:00.000Z',
        channel: 'all',
        createdAt: '2026-08-30T10:00:00.000Z',
        explanation: 'Different saved ad',
        id: 'saved-other',
        imageUrls: [],
        isDeleted: false,
        metrics: {},
        organizationId: 'org-1',
        patternSummary: [],
        platform: 'meta',
        source: 'public',
        sourceAdId: 'public-other',
        title: 'Different saved ad',
        updatedAt: '2026-08-30T10:00:00.000Z',
        usagePolicy: 'remix_allowed',
        userId: 'opaque-user',
        videoUrls: [],
      },
    ];

    render(<AdsResearchPageClient />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Save Meta hook story' }),
    );

    expect(saveSavedAdsMock).toHaveBeenCalledWith([
      expect.objectContaining({ adId: 'public-1' }),
    ]);
    expect(unsaveSavedAdsMock).not.toHaveBeenCalled();
  });

  it('shows an unavailable error when the remix provider is missing', () => {
    remixAvailability.isAvailable = false;
    render(<AdsResearchPageClient />);

    fireEvent.click(
      screen.getByRole('button', {
        name: /^Select Meta hook story for research context$/i,
      }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: /remix for my brand/i }),
    );

    expect(openRemixMock).not.toHaveBeenCalled();
    expect(
      screen.getByText('The on-brand remix workflow is unavailable here.'),
    ).toBeVisible();
  });

  it('shows empty, loading, error, and action failure states', async () => {
    // Credentials present, list empty → filter empty (not setup CTA).
    useQueryStates[0].data = {
      ...resultsState,
      connectedAds: [],
      publicAds: [],
      summary: {
        ...resultsState.summary,
        connectedCount: 0,
        publicCount: 0,
      },
    };
    useQueryStates[0].error = new Error('research unavailable');
    useQueryStates[1].error = new Error('accounts unavailable');
    useQueryStates[2].error = new Error('detail unavailable');
    useQueryStates[2].isLoading = true;

    const { rerender } = render(<AdsResearchPageClient />);

    expect(screen.getAllByRole('alert')[0]).toHaveTextContent(
      'detail unavailable',
    );
    expect(screen.getByText('Couldn’t load ads research')).toBeInTheDocument();
    expect(
      screen.queryByText('Connect Meta, Google/YouTube, TikTok, or X Ads'),
    ).not.toBeInTheDocument();

    useQueryCallIndex = 0;
    useQueryStates[0].isLoading = true;
    rerender(<AdsResearchPageClient />);
    expect(
      screen.queryByText('Couldn’t load ads research'),
    ).not.toBeInTheDocument();

    useQueryCallIndex = 0;
    useQueryStates[0].data = resultsState;
    useQueryStates[0].error = null;
    useQueryStates[0].isLoading = false;
    useQueryStates[1].error = null;
    useQueryStates[2].data = null;
    useQueryStates[2].error = null;
    useQueryStates[2].isLoading = true;
    createRemixWorkflowMock.mockRejectedValueOnce(new Error('workflow failed'));
    rerender(<AdsResearchPageClient />);

    fireEvent.click(
      screen.getByRole('button', {
        name: /^Select Google lead gen winner for research context$/i,
      }),
    );
    expect(screen.getByText('Loading ad detail…')).toBeInTheDocument();

    useQueryCallIndex = 0;
    useQueryStates[2].data = detailResult;
    useQueryStates[2].isLoading = false;
    rerender(<AdsResearchPageClient />);
    fireEvent.click(screen.getByRole('button', { name: /create workflow/i }));

    expect(await screen.findByText('workflow failed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /close detail/i }));
    expect(screen.queryByRole('heading', { name: 'Ad detail' })).toBeNull();
  });

  it('shows an unavailable detail state after a selected ad disappears', () => {
    useQueryStates[2].data = null;
    useQueryStates[2].isLoading = false;
    render(<AdsResearchPageClient />);

    fireEvent.click(
      screen.getByRole('button', {
        name: /^Select Meta hook story for research context$/i,
      }),
    );

    expect(
      screen.getByText('This ad is no longer available.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Loading ad detail…')).not.toBeInTheDocument();
  });

  it('keeps competitor research available without credentials or ads', () => {
    useBrandMock.mockReturnValue({
      brandId: 'brand-1',
      isBrandScopeResolved: true,
      isReady: true,
      selectedBrand: { credentials: [], label: 'Moonrise Studio' },
    });
    useQueryStates[0].data = {
      ...resultsState,
      connectedAds: [],
      publicAds: [],
      summary: { ...resultsState.summary, connectedCount: 0, publicCount: 0 },
    };

    render(<AdsResearchPageClient />);

    expect(screen.getByPlaceholderText('Search ads')).toBeInTheDocument();
    expect(screen.getByTestId('container-refresh')).toContainElement(
      screen.getByRole('button', { name: 'Refresh' }),
    );
    expect(
      screen.getByRole('button', { name: 'Platform: Meta' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Competitors' }),
    ).toBeInTheDocument();
    // The watchlist is a modal the operator opens, not a panel in the page.
    expect(screen.queryByText('Watched competitors')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Manage ad connections' }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Competitors' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Watched competitors');
    expect(
      screen.getByRole('button', { name: 'Watch competitor' }),
    ).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByText('Watched competitors')).not.toBeInTheDocument();
    fireEvent.click(
      within(getSourceSelect()).getByRole('button', { name: 'Source: Public' }),
    );
    expect(
      screen.queryByRole('link', { name: 'Manage ad connections' }),
    ).not.toBeInTheDocument();
  });

  it('shows zero owned ads for a connected account without requesting reconnection', () => {
    useQueryStates[0].data = {
      ...resultsState,
      connectedAds: [],
      publicAds: [],
      summary: { ...resultsState.summary, connectedCount: 0, publicCount: 0 },
    };

    render(<AdsResearchPageClient />);
    fireEvent.click(
      within(getSourceSelect()).getByRole('button', {
        name: 'Source: My Accounts',
      }),
    );

    expect(
      within(getSourceSelect()).getByRole('button', {
        name: 'Source: My Accounts',
      }),
    ).toHaveAttribute('data-count', '0');
    expect(screen.getByText('No owned ads available')).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Manage ad connections' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Watched competitors')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Competitors' }),
    ).toBeInTheDocument();
  });

  it('offers connection only for owned ads and excludes disconnected or deleted credentials', () => {
    useBrandMock.mockReturnValue({
      brandId: 'brand-1',
      isBrandScopeResolved: true,
      isReady: true,
      selectedBrand: {
        credentials: [
          {
            externalHandle: 'Disconnected Meta',
            id: 'cred-disconnected',
            isConnected: false,
            platform: 'facebook',
          },
          {
            externalHandle: 'Deleted Google',
            id: 'cred-deleted',
            isConnected: true,
            isDeleted: true,
            platform: 'google_ads',
          },
        ],
        label: 'Moonrise Studio',
      },
    });
    useQueryStates[0].data = {
      ...resultsState,
      connectedAds: [],
      publicAds: [],
      summary: { ...resultsState.summary, connectedCount: 0, publicCount: 0 },
    };

    render(<AdsResearchPageClient />);
    expect(screen.queryByText('Disconnected Meta')).not.toBeInTheDocument();
    expect(screen.queryByText('Deleted Google')).not.toBeInTheDocument();
    fireEvent.click(
      within(getSourceSelect()).getByRole('button', {
        name: 'Source: My Accounts',
      }),
    );

    expect(
      screen.getByRole('link', { name: 'Manage ad connections' }),
    ).toHaveAttribute('href', '?settings=brand%2Faccounts');
    expect(
      screen.getByRole('button', { name: 'Competitors' }),
    ).toBeInTheDocument();
  });

  it.each([
    {
      credentialsLoading: true,
      credentialsError: null,
      isReady: true,
      isBrandScopeResolved: true,
    },
    {
      credentialsLoading: false,
      credentialsError: null,
      isReady: false,
      isBrandScopeResolved: false,
    },
    {
      credentialsLoading: false,
      credentialsError: new Error('Connections unavailable'),
      isBrandScopeResolved: true,
      isReady: true,
    },
  ])(
    'does not mistake unresolved connections for a disconnected account: %o',
    (state) => {
      useBrandMock.mockReturnValue({
        brandId: 'brand-1',
        ...state,
        selectedBrand: { credentials: [], label: 'Moonrise Studio' },
      });
      render(<AdsResearchPageClient />);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      fireEvent.click(
        within(getSourceSelect()).getByRole('button', {
          name: 'Source: My Accounts',
        }),
      );
      expect(
        screen.queryByRole('link', { name: 'Manage ad connections' }),
      ).not.toBeInTheDocument();
      if (state.credentialsError) {
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Connections unavailable',
        );
      }
    },
  );

  it('clears account filters when a selected credential is disconnected', () => {
    const { result, rerender } = renderHook(() => useAdsResearchPageClient());
    act(() => result.current.setCredentialId('cred-google'));
    act(() => {
      result.current.setAdAccountId('acct-google-1');
      result.current.setLoginCustomerId('mcc-111');
    });
    expect(result.current.credentialId).toBe('cred-google');

    useBrandMock.mockReturnValue({
      brandId: 'brand-1',
      isBrandScopeResolved: true,
      isReady: true,
      selectedBrand: {
        credentials: [
          { id: 'cred-google', isConnected: false, platform: 'google' },
        ],
        label: 'Moonrise Studio',
      },
    });
    rerender();

    expect(result.current.credentialId).toBe('');
    expect(result.current.adAccountId).toBe('');
    expect(result.current.loginCustomerId).toBe('');
  });

  it('keeps public ads visible without prompting for an owned account', () => {
    useBrandMock.mockReturnValue({
      brandId: 'brand-1',
      isBrandScopeResolved: true,
      isReady: true,
      selectedBrand: { credentials: [], label: 'Moonrise Studio' },
    });
    useQueryStates[0].data = {
      ...resultsState,
      connectedAds: [],
      summary: { ...resultsState.summary, connectedCount: 0 },
    };

    render(<AdsResearchPageClient />);

    expect(screen.getByText('Meta hook story')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search ads')).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Manage ad connections' }),
    ).not.toBeInTheDocument();
  });

  it('ranks archive creatives by how long they have been running', () => {
    render(<AdsResearchPageClient />);

    const readTitles = () =>
      screen
        .getAllByRole('button', { name: /for research context$/ })
        .map((tile) =>
          tile
            .getAttribute('aria-label')
            ?.replace(/^(Selected|Select) /, '')
            .replace(/ for research context$/, ''),
        );

    // Default sort is performance score, where the connected ad (99) beats
    // the archive row (96) because archives publish no score at all.
    expect(readTitles()).toEqual(['Google lead gen winner', 'Meta hook story']);
    expect(screen.getAllByText(/120d live/).length).toBeGreaterThan(0);

    fireEvent.click(
      screen.getByRole('button', { name: 'Sort: Longest running' }),
    );

    expect(readTitles()).toEqual(['Meta hook story', 'Google lead gen winner']);
  });

  it('shows the ads as media tiles on the shared masonry wall', () => {
    render(<AdsResearchPageClient />);

    const wall = screen.getByTestId('ads-wall');
    expect(
      wall.querySelector('[data-masonry-layout="ordered"]'),
    ).not.toBeNull();
    expect(
      wall.querySelectorAll('[data-testid^="ads-tile-"]').length,
    ).toBeGreaterThan(1);
    // The old standalone forms are gone: one search field and the Filters menu.
    expect(screen.getAllByPlaceholderText(/search/i)).toHaveLength(1);
    expect(screen.queryByPlaceholderText('Niche / industry…')).toBeNull();
    expect(
      screen.queryByRole('heading', { name: 'Browse saved competitor ads' }),
    ).toBeNull();
  });

  it('adds the saved-ads format and country to the Filters menu while the archive is searched', () => {
    discoveryHook.state.provider = 'meta';
    render(<AdsResearchPageClient />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Format: Videos only' }),
    );
    expect(discoveryHook.state.setFormat).toHaveBeenCalledWith('video');
    expect(
      screen.getByRole('button', { name: 'Country: France' }),
    ).toBeInTheDocument();
  });

  it('offers every niche from the corpus, not only the niches on the loaded ads', () => {
    useQueryStates[3].data = ['Fitness', 'Legal', 'Marketing', 'SaaS'];

    render(<AdsResearchPageClient />);

    expect(
      screen.getByRole('button', { name: 'Niche: Fitness' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Niche: Legal' }),
    ).toBeInTheDocument();
  });

  it('keeps a niche path open when the first result set is empty', () => {
    useQueryStates[0].data = {
      ...resultsState,
      connectedAds: [],
      publicAds: [],
      summary: { ...resultsState.summary, connectedCount: 0, publicCount: 0 },
    };
    useQueryStates[3].data = ['Fitness', 'Legal'];

    render(<AdsResearchPageClient />);

    expect(
      screen.getByRole('button', { name: 'Niche: All niches' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Niche: Legal' }),
    ).toBeInTheDocument();
  });

  it('puts saved competitor creatives on the same wall as the page ads', () => {
    Object.assign(discoveryHook.state, {
      isActive: true,
      sampleCount: 1,
      status: 'ready',
      tiles: [
        {
          advertiser: {
            id: 'advertiser-1',
            name: 'Dune Skin',
            platforms: ['meta'],
          },
          key: 'discovery-advertiser-1-sample-1',
          sample: {
            freshness: 'saved',
            headline: 'Glow all day',
            id: 'sample-1',
            imageUrls: [],
            mediaUrls: [],
            videoUrls: [],
          },
        },
      ],
    });
    render(<AdsResearchPageClient />);

    expect(
      screen.getByTestId('ads-discovery-tile-sample-1'),
    ).toBeInTheDocument();
    expect(
      screen
        .getByTestId('ads-wall')
        .contains(screen.getByTestId('ads-discovery-tile-sample-1')),
    ).toBe(true);
    expect(
      screen.getByText(/1 creatives in this bounded saved sample/),
    ).toBeInTheDocument();
  });

  it('does not call a search empty while the competitor search is still loading', () => {
    const emptyText = 'Choose a competitor to research';
    useQueryStates[0].data = {
      ...resultsState,
      connectedAds: [],
      publicAds: [],
      summary: { ...resultsState.summary, connectedCount: 0, publicCount: 0 },
    };
    Object.assign(discoveryHook.state, { isActive: true, status: 'loading' });
    const { rerender } = render(<AdsResearchPageClient />);

    expect(screen.queryByText(emptyText)).not.toBeInTheDocument();

    useQueryCallIndex = 0;
    Object.assign(discoveryHook.state, { status: 'empty' });
    rerender(<AdsResearchPageClient />);

    expect(screen.getByText(emptyText)).toBeInTheDocument();
  });

  it('refreshes the competitor search together with the ads', () => {
    Object.assign(discoveryHook.state, { isActive: true, status: 'failed' });
    render(<AdsResearchPageClient />);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(discoveryHook.state.refetch).toHaveBeenCalledTimes(1);
  });

  it('opens the competitor watchlist from the Ads toolbar (#3537)', () => {
    render(<AdsResearchPageClient />);

    expect(screen.queryByText('Watched competitors')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Competitors' }));

    expect(screen.getByText('Watched competitors')).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText('Advertiser handle or page name'),
    ).toBeInTheDocument();
  });

  it('sends a brand with no competitors to the agent to find them', () => {
    useQueryStates[0].data = {
      ...resultsState,
      connectedAds: [],
      publicAds: [],
      summary: { ...resultsState.summary, connectedCount: 0, publicCount: 0 },
    };

    render(<AdsResearchPageClient />);

    const findLink = screen.getByRole('link', {
      name: 'Find competitors with the agent',
    });
    const target = new URL(
      findLink.getAttribute('href') ?? '',
      'https://app.test',
    );
    expect(target.pathname).toBe('/moonrise-org/moonrise-studio/agent/new');
    expect(target.searchParams.get('agentMode')).toBe('manual');
    expect(target.searchParams.get('prompt')).toMatch(
      /Search the web .*save_brand_voice_profile/,
    );
    expect(
      screen.queryByText(/Opening this page uses none/),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add one yourself' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Watched competitors');
  });

  it('offers saved competitors instead of the agent once the brand has some', () => {
    useQueryStates[0].data = {
      ...resultsState,
      connectedAds: [],
      publicAds: [],
      summary: { ...resultsState.summary, connectedCount: 0, publicCount: 0 },
    };
    watchlistHook.suggestions = ['Gymshark'];

    render(<AdsResearchPageClient />);

    expect(
      screen.queryByRole('link', { name: 'Find competitors with the agent' }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('ads-first-visit')).toBeInTheDocument();
  });

  it('keeps the manual competitor picker when the agent is unavailable', () => {
    agentApp.isAvailable = false;
    useQueryStates[0].data = {
      ...resultsState,
      connectedAds: [],
      publicAds: [],
      summary: { ...resultsState.summary, connectedCount: 0, publicCount: 0 },
    };

    render(<AdsResearchPageClient />);

    expect(
      screen.queryByRole('link', { name: 'Find competitors with the agent' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Choose competitors' }),
    ).toBeInTheDocument();
  });

  it('offers the brand competitors on the first visit so the scan is spent on one', () => {
    watchlistHook.scanStatus = { remaining: 1 };
    watchlistHook.suggestions = ['Gymshark', 'Alo Yoga'];

    render(<AdsResearchPageClient />);

    const firstVisit = screen.getByTestId('ads-first-visit');
    expect(
      within(firstVisit).getByRole('button', { name: /Gymshark/ }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('scan-badge')).toHaveTextContent('1');
    // One scan cannot cover two competitors, so there is no "Watch all".
    expect(
      within(firstVisit).queryByRole('button', { name: 'Watch all' }),
    ).not.toBeInTheDocument();
  });

  it('shows the limit instead of the first-visit offer when no scans are left', () => {
    watchlistHook.scanStatus = { remaining: 0 };
    watchlistHook.suggestions = ['Gymshark'];

    render(<AdsResearchPageClient />);

    expect(screen.getByTestId('scan-limit')).toBeInTheDocument();
    expect(screen.queryByTestId('ads-first-visit')).not.toBeInTheDocument();
  });

  it('asks to review watched competitors whose coverage failed', () => {
    useQueryStates[0].data = {
      ...resultsState,
      connectedAds: [],
      publicAds: [],
      summary: { ...resultsState.summary, connectedCount: 0, publicCount: 0 },
    };
    watchlistHook.advertisers = [
      {
        advertiserHandle: 'argil.ai',
        advertiserName: 'argil.ai',
        freshnessState: 'unavailable',
        id: 'adv-argil',
        lastIngestionErrorCode: 'paid_creative_source_unavailable',
        lastIngestionStatus: 'error',
        platform: 'meta',
      },
    ];

    render(<AdsResearchPageClient />);

    const coverage = screen.getByRole('region', {
      name: 'Competitor coverage',
    });
    expect(coverage).toHaveTextContent(
      'The archive could not be reached on the last poll. Try again shortly.',
    );
    expect(coverage).not.toHaveTextContent('paid_creative_source_unavailable');
    expect(
      screen.getByText(
        'The last scan of these competitors failed. Review them to see why and rescan; a rescan uses one scan.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Choose competitors' }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Review competitors' }));

    expect(screen.getByText('Watched competitors')).toBeInTheDocument();
  });

  it('keeps the watchlist error clear of the results under it', () => {
    watchlistHook.loadError = 'Request failed';

    render(<AdsResearchPageClient />);

    // jsdom lays nothing out, so the gap is read from the spacing class.
    expect(
      screen.getByText(/^Couldn’t load competitors/).closest('[role="alert"]'),
    ).toHaveClass('mb-4');
  });

  it('keeps the first-visit offer for a watchlist that is still empty only', () => {
    watchlistHook.scanStatus = { remaining: 5 };
    watchlistHook.suggestions = ['Gymshark'];
    watchlistHook.advertisers = [{ id: 'adv-1' }];

    render(<AdsResearchPageClient />);

    expect(screen.queryByTestId('ads-first-visit')).not.toBeInTheDocument();
  });
});
