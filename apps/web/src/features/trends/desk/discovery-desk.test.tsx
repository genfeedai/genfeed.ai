import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { DiscoveryDeskItem } from '@/features/trends/props/discovery-desk.props';
import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  brandSlug: 'brand-1',
  notifyError: vi.fn(),
  notifyInfo: vi.fn(),
  openRemix: vi.fn().mockResolvedValue(undefined),
  scanNiche: vi.fn().mockResolvedValue(undefined),
  scanStatus: undefined as { remaining: number | null } | undefined,
  paramState: {} as Record<string, string>,
  setParamState: vi.fn((key: string, value: string) => {
    mocks.paramState[key] = value;
  }),
  useAdsResearchWatchlist: vi.fn(),
  useDiscoveryDeskItems: vi.fn(),
}));

function buildItem(
  overrides: Partial<DiscoveryDeskItem> = {},
): DiscoveryDeskItem {
  const key = overrides.key ?? 'trend:default';
  return {
    authorHandle: 'builderx',
    contentType: 'post',
    engagement: 100,
    id: key,
    key,
    kind: 'trend',
    matchedTrends: ['#AIAgents'],
    metrics: { likes: 100 },
    platform: 'twitter',
    raw: {
      item: {
        id: key,
        platform: 'twitter',
        text: 'AI agents keep shipping',
        title: 'AI agents keep shipping',
        trendTopic: '#AIAgents',
        trendViralityScore: 80,
      },
      kind: 'trend',
    },
    remixSelector: {
      kind: 'trend_reference',
      sourceReferenceId: `ref-${key}`,
      trendId: `trend-${key}`,
    },
    source: 'trends',
    text: 'AI agents keep shipping',
    title: 'AI agents keep shipping',
    trendTopic: '#AIAgents',
    velocity: 10,
    virality: 80,
    ...overrides,
  } as DiscoveryDeskItem;
}

const ITEM_ONE = buildItem({ key: 'trend:one', title: 'First signal' });
const ITEM_TWO = buildItem({ key: 'trend:two', title: 'Second signal' });

vi.mock('@genfeedai/hooks/navigation/use-settings-href', () => ({
  useSettingsHref: () => (path: string) => path.slice(path.indexOf('?')),
  useSettingsModalHref: () => (pageId: string) =>
    `?settings=${encodeURIComponent(pageId)}`,
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
  }),
  useBrandId: () => 'brand-1',
}));

vi.mock('@hooks/navigation/use-org-url', async () => {
  const { createBrandAppRoute, createOrganizationAppRoute } = await import(
    '@genfeedai/contracts/constants'
  );
  const orgHref = (path: string) => createOrganizationAppRoute('org-1', path);

  return {
    useOrgUrl: () => ({
      activeHref: (path: string) =>
        mocks.brandSlug
          ? createBrandAppRoute('org-1', mocks.brandSlug, path)
          : orgHref(path),
      brandSlug: mocks.brandSlug,
      href: (path: string) =>
        mocks.brandSlug
          ? createBrandAppRoute('org-1', mocks.brandSlug, path)
          : orgHref(path),
      orgHref,
    }),
  };
});

vi.mock('@genfeedai/contexts/ui/sidebar-navigation-context', () => ({
  useSidebarNavigation: () => ({ hasCanonicalBreadcrumb: true }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/org-1/brand-1/discovery/feed',
  useRouter: () => ({
    back: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@/features/research/work-surface/ResearchWorkSurfaceProvider', () => ({
  useOptionalResearchWorkSurface: () => null,
  useResearchQueryState: () => ['', vi.fn()],
  useResearchSearchParamState: ({
    defaultValue,
    key,
  }: {
    defaultValue: string;
    key: string;
  }) => [
    mocks.paramState[key] ?? defaultValue,
    (value: string) => mocks.setParamState(key, value),
  ],
  useRestoreResearchFinding: vi.fn(),
}));

vi.mock('@/features/research/remix/DiscoveryRemixProvider', () => ({
  useOptionalDiscoveryRemix: () => ({ openRemix: mocks.openRemix }),
}));

vi.mock('@/features/trends/desk/use-discovery-desk-items', () => ({
  useDiscoveryDeskItems: () => mocks.useDiscoveryDeskItems(),
}));

// The scan hook and components read the query client and the real intl
// formatter; they are covered by `use-niche-scan.test.tsx` and
// `research-scans.test.tsx`. The Desk only has to place them.
vi.mock('@/features/trends/desk/use-niche-scan', () => ({
  useNicheScan: () => ({
    isScanning: false,
    scan: mocks.scanNiche,
    status: mocks.scanStatus,
  }),
}));

vi.mock('@/features/research/scans/ResearchScanBadge', () => ({
  default: ({ status }: { status?: { remaining: number | null } }) =>
    status ? <span data-testid="scan-badge">{status.remaining}</span> : null,
}));

vi.mock('@/features/research/scans/ResearchScanButton', () => ({
  default: ({ onScan }: { onScan: () => void }) => (
    <button onClick={onScan} type="button">
      scan-niche
    </button>
  ),
}));

vi.mock('@/features/research/scans/ResearchScanLimitAlert', () => ({
  default: ({ status }: { status?: { remaining: number | null } }) =>
    status?.remaining === 0 ? <div data-testid="scan-limit" /> : null,
}));

vi.mock('@/features/trends/desk/desk-empty-states', () => ({
  DeskEmptyState: ({
    onClearSearch,
    onFollowCreators,
    publishingHref,
    sourceHealthHref,
  }: {
    onClearSearch: () => void;
    onFollowCreators: () => void;
    publishingHref: string;
    sourceHealthHref: string;
  }) => (
    <div
      data-testid="desk-empty-state"
      data-publishing-href={publishingHref}
      data-source-health-href={sourceHealthHref}
    >
      <button onClick={onFollowCreators} type="button">
        follow-creators
      </button>
      <button onClick={onClearSearch} type="button">
        clear-filters
      </button>
    </div>
  ),
  DiscoveryReadinessCards: () => (
    <div data-testid="discovery-readiness-cards" />
  ),
}));

vi.mock('@contexts/ui/context-sidebar-context', () => ({
  ContextSidebarPanel: ({
    children,
    selection,
  }: {
    children?: ReactNode;
    selection: unknown;
  }) =>
    selection ? <div data-testid="context-sidebar">{children}</div> : null,
}));

vi.mock('@/features/research/ads/AdsResearchDetailSidebar', () => ({
  DetailSidebar: () => <div data-testid="ads-detail-sidebar" />,
}));

vi.mock('@/features/research/ads/useAdsResearchWatchlist', () => ({
  useAdsResearchWatchlist: () => mocks.useAdsResearchWatchlist(),
}));

vi.mock('@/features/trends/desk/use-desk-ad-detail', () => ({
  useDeskAdDetail: () => ({
    actionError: null,
    adPackResult: null,
    annotateSavedAd: <T,>(ad: T) => ad,
    brandLabel: 'Brand',
    busyAction: null,
    closeDetail: vi.fn(),
    detail: null,
    detailLoading: false,
    openRemix: vi.fn(),
    runAdAction: vi.fn(),
    savedMutating: false,
    selectAd: vi.fn(),
    selectedAd: null,
    selectedAdOrigin: 'automatic',
    selectedKey: '',
    toggleSaved: vi.fn(),
    updateSavedNote: vi.fn(),
    workflowResult: null,
  }),
}));

vi.mock('@/features/trends/desk/desk-filter-rail', () => ({
  default: ({
    onOriginChange,
    onSourceChange,
    origin,
    source,
  }: {
    onOriginChange?: (value: 'all' | 'organic' | 'paid') => void;
    onSourceChange: (value: string) => void;
    origin?: string;
    source: string;
  }) => (
    <div
      data-origin={origin}
      data-source={source}
      data-testid="desk-filter-rail"
    >
      {(['all', 'organic', 'paid'] as const).map((value) => (
        <button
          key={`origin-${value}`}
          onClick={() => onOriginChange?.(value)}
          type="button"
        >
          {`origin ${value}`}
        </button>
      ))}
      {['all', 'trends', 'imported', 'ads'].map((value) => (
        <button key={value} onClick={() => onSourceChange(value)} type="button">
          {`source ${value}`}
        </button>
      ))}
    </div>
  ),
}));

vi.mock('@/features/trends/desk/desk-sources-menu', () => ({
  default: () => <div data-testid="desk-sources-menu" />,
}));

vi.mock('@/features/trends/following/FollowSourceModal', () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="follow-source-modal" /> : null,
}));

interface MockViewProps {
  items: DiscoveryDeskItem[];
  onCursor: (key: string) => void;
  onToggleSelect: (key: string) => void;
}

vi.mock('@/features/trends/desk/desk-table-view', () => ({
  default: ({ items, onCursor, onToggleSelect }: MockViewProps) => (
    <div data-testid="desk-table-view">
      {items.map((item) => (
        <div key={item.key}>
          <button onClick={() => onCursor(item.key)} type="button">
            {item.title}
          </button>
          <button
            aria-label={`select-${item.key}`}
            onClick={() => onToggleSelect(item.key)}
            type="button"
          >
            select
          </button>
        </div>
      ))}
    </div>
  ),
}));

vi.mock('@/features/trends/desk/desk-light-table-view', () => ({
  default: ({ items }: MockViewProps) => (
    <div data-testid="desk-light-table-view">
      {items.map((item) => (
        <span key={item.key}>{item.title}</span>
      ))}
    </div>
  ),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: mocks.notifyError,
      info: mocks.notifyInfo,
    }),
  },
}));

import DiscoveryDesk from './discovery-desk';

function selectSource(value: string) {
  fireEvent.click(screen.getByRole('button', { name: `source ${value}` }));
}

describe('DiscoveryDesk', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.scanNiche.mockResolvedValue(undefined);
    mocks.scanStatus = undefined;
    mocks.paramState = {};
    mocks.useAdsResearchWatchlist.mockReturnValue({
      addAdvertiser: vi.fn().mockResolvedValue(true),
      advertisers: [],
      isAdding: false,
      isLoading: false,
      pollAdvertiser: vi.fn().mockResolvedValue(undefined),
      readiness: [],
      removeAdvertiser: vi.fn().mockResolvedValue(undefined),
      scanStatus: undefined,
      suggestions: [],
    });
    mocks.brandSlug = 'brand-1';
    mocks.openRemix.mockResolvedValue(undefined);

    mocks.useDiscoveryDeskItems.mockReturnValue({
      error: null,
      isLoading: false,
      isRefreshing: false,
      items: [ITEM_ONE, ITEM_TWO],
      refresh: vi.fn().mockResolvedValue(undefined),
      sources: [],
      summary: {
        connectedPlatforms: ['twitter'],
        lockedPlatforms: [],
        totalItems: 2,
        totalTrends: 2,
      },
    });
  });

  it('renders setup actions alongside readiness when no observed posts exist', () => {
    mocks.useDiscoveryDeskItems.mockReturnValue({
      ...mocks.useDiscoveryDeskItems(),
      items: [],
    });
    render(<DiscoveryDesk />);
    expect(screen.getByTestId('desk-empty-state')).toHaveAttribute(
      'data-source-health-href',
      '/org-1/brand-1/discovery/trends?source=trends',
    );
    expect(
      screen.getByRole('link', { name: 'Browse market trends' }),
    ).toHaveAttribute(
      'href',
      '/org-1/brand-1/discovery/trends?source=trends&relevance=market',
    );
    expect(screen.getByTestId('discovery-readiness-cards')).toBeInTheDocument();
  });

  it.each([
    ['acme-studio', '?settings=brand%2Faccounts'],
    ['north-star', '?settings=brand%2Faccounts'],
  ])(
    'points the connection setup action at the active brand %s',
    (brandSlug, expectedHref) => {
      mocks.brandSlug = brandSlug;
      mocks.useDiscoveryDeskItems.mockReturnValue({
        ...mocks.useDiscoveryDeskItems(),
        items: [],
      });
      render(<DiscoveryDesk />);
      expect(screen.getByTestId('desk-empty-state')).toHaveAttribute(
        'data-publishing-href',
        expectedHref,
      );
    },
  );

  it('offers brand selection for organization connection setup', () => {
    mocks.brandSlug = '';
    mocks.useDiscoveryDeskItems.mockReturnValue({
      ...mocks.useDiscoveryDeskItems(),
      items: [],
    });
    render(<DiscoveryDesk />);
    expect(screen.getByTestId('desk-empty-state')).toHaveAttribute(
      'data-publishing-href',
      expect.stringContaining('settings=organization%2Fbrands'),
    );
  });

  it('puts search on the left of the module topbar', () => {
    render(<DiscoveryDesk />);

    const search = screen.getByPlaceholderText('Search signals');
    expect(
      search.closest('[data-testid="section-topbar-leading"]'),
    ).not.toBeNull();
    expect(screen.getByTestId('section-topbar-actions').contains(search)).toBe(
      false,
    );
  });

  it('counts the signals in the page, not in the search row', () => {
    render(<DiscoveryDesk />);

    const count = screen.getByText(/^\d+ signals$/);
    expect(screen.getByTestId('section-topbar-leading')).not.toContainElement(
      count,
    );
  });

  it('filters visible rows from the Source filter and records the URL source', () => {
    const trendsItem = buildItem({
      key: 'trend:public',
      source: 'trends',
      title: 'Workflow demo clip',
    });
    const followingItem = buildItem({
      key: 'post:followed',
      source: 'following',
      title: 'Creator collab teaser',
    });
    mocks.useDiscoveryDeskItems.mockReturnValue({
      ...mocks.useDiscoveryDeskItems(),
      items: [trendsItem, followingItem],
    });

    render(<DiscoveryDesk />);

    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.getByText('Workflow demo clip')).toBeInTheDocument();
    expect(screen.getByText('Creator collab teaser')).toBeInTheDocument();

    selectSource('trends');

    expect(mocks.setParamState).toHaveBeenCalledWith('source', 'trends');
    expect(screen.getByText('Workflow demo clip')).toBeInTheDocument();
    expect(screen.queryByText('Creator collab teaser')).not.toBeInTheDocument();

    selectSource('imported');

    expect(mocks.setParamState).toHaveBeenCalledWith('source', 'imported');
    expect(screen.getByTestId('desk-empty-state')).toBeInTheDocument();
    expect(screen.queryByText('Workflow demo clip')).not.toBeInTheDocument();

    selectSource('all');

    expect(mocks.setParamState).toHaveBeenCalledWith('source', 'all');
    expect(screen.getByText('Workflow demo clip')).toBeInTheDocument();
    expect(screen.getByText('Creator collab teaser')).toBeInTheDocument();
  });

  it('keeps the active source after the URL source is restored', () => {
    mocks.paramState.source = 'trends';
    const trendsItem = buildItem({
      key: 'trend:public',
      source: 'trends',
      title: 'Workflow demo clip',
    });
    const followingItem = buildItem({
      key: 'post:followed',
      source: 'following',
      title: 'Creator collab teaser',
    });
    mocks.useDiscoveryDeskItems.mockReturnValue({
      ...mocks.useDiscoveryDeskItems(),
      items: [trendsItem, followingItem],
    });

    render(<DiscoveryDesk />);

    expect(screen.getByText('Workflow demo clip')).toBeInTheDocument();
    expect(screen.queryByText('Creator collab teaser')).not.toBeInTheDocument();
    expect(screen.getByTestId('desk-filter-rail')).toHaveAttribute(
      'data-source',
      'trends',
    );
  });

  it('keeps search on the left of the topbar when filtered to following', () => {
    mocks.paramState.source = 'following';

    render(<DiscoveryDesk />);

    const search = screen.getByPlaceholderText('Search signals');
    expect(
      search.closest('[data-testid="section-topbar-leading"]'),
    ).not.toBeNull();
  });

  it('renders the table view when explicitly requested', () => {
    mocks.paramState.view = 'table';
    render(<DiscoveryDesk />);

    expect(screen.getByTestId('desk-table-view')).toBeInTheDocument();
    expect(
      screen.queryByTestId('desk-light-table-view'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('First signal')).toBeInTheDocument();
    expect(screen.getByText('Second signal')).toBeInTheDocument();
    expect(screen.queryByText('Source health')).not.toBeInTheDocument();
  });

  it('renders the grid view by default', () => {
    render(<DiscoveryDesk />);

    expect(screen.getByTestId('desk-light-table-view')).toBeInTheDocument();
    expect(screen.queryByTestId('desk-table-view')).not.toBeInTheDocument();
  });

  it('mirrors the light-table grid with skeleton cards while it loads', () => {
    mocks.paramState.view = 'grid';
    mocks.useDiscoveryDeskItems.mockReturnValue({
      ...mocks.useDiscoveryDeskItems(),
      isLoading: true,
      items: [],
    });

    render(<DiscoveryDesk />);

    const skeleton = screen.getByTestId('desk-light-table-skeleton');
    expect(skeleton).toHaveClass('@container');
    expect(skeleton.querySelectorAll('[role="status"]').length).toBeGreaterThan(
      0,
    );
    expect(
      screen.queryByTestId('desk-light-table-view'),
    ).not.toBeInTheDocument();
  });

  it('keeps the text loading state for the table view', () => {
    mocks.paramState.view = 'table';
    mocks.useDiscoveryDeskItems.mockReturnValue({
      ...mocks.useDiscoveryDeskItems(),
      isLoading: true,
      items: [],
    });

    render(<DiscoveryDesk />);

    expect(
      screen.queryByTestId('desk-light-table-skeleton'),
    ).not.toBeInTheDocument();
  });

  it('shows followed creators in the one feed when the source is following', () => {
    const trendsItem = buildItem({
      key: 'trend:public',
      source: 'trends',
      title: 'Public trend signal',
    });
    const followingItem = buildItem({
      key: 'trend:followed',
      source: 'following',
      title: 'Followed creator signal',
    });
    mocks.useDiscoveryDeskItems.mockReturnValue({
      ...mocks.useDiscoveryDeskItems(),
      items: [trendsItem, followingItem],
    });
    mocks.paramState.source = 'following';

    render(<DiscoveryDesk />);

    expect(screen.getByText('Followed creator signal')).toBeInTheDocument();
    expect(screen.queryByText('Public trend signal')).not.toBeInTheDocument();
  });

  it('opens the follow dialog from the empty state', () => {
    mocks.useDiscoveryDeskItems.mockReturnValue({
      ...mocks.useDiscoveryDeskItems(),
      items: [],
      sources: [],
    });

    render(<DiscoveryDesk />);

    expect(screen.queryByTestId('follow-source-modal')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'follow-creators' }));

    expect(screen.getByTestId('follow-source-modal')).toBeInTheDocument();
  });

  it('shows the selection bar after selecting a row and batch-remixes sequentially', async () => {
    mocks.paramState.view = 'table';
    render(<DiscoveryDesk />);

    fireEvent.click(screen.getByLabelText('select-trend:one'));
    fireEvent.click(screen.getByLabelText('select-trend:two'));

    expect(screen.getByText('2 selected')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remix 2' }));

    await vi.waitFor(() => {
      expect(mocks.openRemix).toHaveBeenCalledTimes(2);
    });

    expect(mocks.openRemix).toHaveBeenNthCalledWith(1, ITEM_ONE.remixSelector);
    expect(mocks.openRemix).toHaveBeenNthCalledWith(2, ITEM_TWO.remixSelector);
  });

  it('supports J/K to move the cursor, X to select, and R to remix via keyboard', async () => {
    render(<DiscoveryDesk />);

    fireEvent.keyDown(window, { key: 'j' });
    fireEvent.keyDown(window, { key: 'x' });

    expect(screen.getByText('1 selected')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'r' });

    await vi.waitFor(() => {
      expect(mocks.openRemix).toHaveBeenCalledTimes(1);
    });
    expect(mocks.openRemix).toHaveBeenCalledWith(ITEM_ONE.remixSelector);
  });

  it('scans the niche from the header and shows how many scans are left', () => {
    mocks.scanStatus = { remaining: 4 };

    render(<DiscoveryDesk />);

    expect(screen.getByTestId('scan-badge')).toHaveTextContent('4');

    fireEvent.click(screen.getByRole('button', { name: 'scan-niche' }));

    expect(mocks.scanNiche).toHaveBeenCalledTimes(1);
  });

  it('shows the limit alert once the trends scans are used up', () => {
    mocks.scanStatus = { remaining: 0 };

    render(<DiscoveryDesk />);

    expect(screen.getByTestId('scan-limit')).toBeInTheDocument();
  });

  it('names each failed source by handle in one warning alert', () => {
    mocks.useDiscoveryDeskItems.mockReturnValue({
      ...mocks.useDiscoveryDeskItems(),
      sources: [
        { handle: '@nasa', lastSyncStatus: 'failed', platform: 'tiktok' },
        { handle: 'spacex', lastSyncStatus: 'failed', platform: 'instagram' },
        { handle: 'esa', lastSyncStatus: 'ok', platform: 'twitter' },
      ],
    });
    render(<DiscoveryDesk />);
    expect(
      screen.getByText('2 followed sources couldn’t sync'),
    ).toBeInTheDocument();
    expect(screen.getByText(/^@nasa, @spacex\./)).toBeInTheDocument();
  });

  it('mixes paid competitor ads with organic posts and filters them via Organic / Paid', () => {
    const organicItem = buildItem({
      key: 'trend:organic',
      source: 'trends',
      title: 'Organic creator trend',
    });
    const paidItem = buildItem({
      authorName: 'Acme Running',
      key: 'ad:public:1',
      kind: 'ad',
      platform: 'meta',
      raw: {
        ad: {
          channel: 'all',
          explanation: 'Meta Ad Library creative',
          id: '1',
          metrics: {},
          platform: 'meta',
          source: 'public',
          sourceId: 'meta-1',
          title: 'Competitor spring ad',
          usagePolicy: 'remix_allowed',
        },
        kind: 'ad',
      } as never,
      source: 'ads',
      title: 'Competitor spring ad',
    });
    mocks.useDiscoveryDeskItems.mockReturnValue({
      ...mocks.useDiscoveryDeskItems(),
      items: [organicItem, paidItem],
    });

    render(<DiscoveryDesk />);

    expect(screen.getByText('Organic creator trend')).toBeInTheDocument();
    expect(screen.getByText('Competitor spring ad')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'origin paid' }));
    expect(mocks.setParamState).toHaveBeenCalledWith('origin', 'paid');
    expect(screen.getByText('Competitor spring ad')).toBeInTheDocument();
    expect(screen.queryByText('Organic creator trend')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'origin organic' }));
    expect(mocks.setParamState).toHaveBeenCalledWith('origin', 'organic');
    expect(screen.getByText('Organic creator trend')).toBeInTheDocument();
    expect(screen.queryByText('Competitor spring ad')).not.toBeInTheDocument();
  });

  it('brings posts back when filters are cleared after Proven hid them all', () => {
    mocks.paramState.proven = 'proven';
    mocks.useDiscoveryDeskItems.mockReturnValue({
      ...mocks.useDiscoveryDeskItems(),
      items: [
        buildItem({
          key: 'trend:organic',
          source: 'trends',
          title: 'Organic creator trend',
        }),
      ],
    });

    render(<DiscoveryDesk />);
    expect(screen.queryByText('Organic creator trend')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'clear-filters' }));

    expect(screen.getByText('Organic creator trend')).toBeInTheDocument();
  });

  it('keeps observed findings visible when another query fails', () => {
    mocks.useDiscoveryDeskItems.mockReturnValue({
      ...mocks.useDiscoveryDeskItems(),
      error: new Error('one source failed'),
    });
    render(<DiscoveryDesk />);
    expect(screen.queryByTestId('desk-empty-state')).not.toBeInTheDocument();
    expect(screen.getByTestId('desk-light-table-view')).toBeInTheDocument();
  });

  it('offers suggested competitors on Paid view without auto-scanning when none are watched (#11560)', () => {
    const added: string[] = [];
    const polled: string[] = [];
    mocks.paramState = { origin: 'paid' };
    mocks.useAdsResearchWatchlist.mockReturnValue({
      addAdvertiser: async (input: { advertiserHandle: string }) => {
        added.push(input.advertiserHandle);
        return true;
      },
      advertisers: [],
      isAdding: false,
      isLoading: false,
      pollAdvertiser: async (id: string) => {
        polled.push(id);
      },
      readiness: [],
      removeAdvertiser: async () => undefined,
      scanStatus: {
        hasPlan: false,
        library: 'ads',
        limit: { maxScans: 1, windowMs: 604_800_000 },
        nextAvailableAt: null,
        remaining: 1,
        used: 0,
      },
      suggestions: ['Argil', 'Arcads'],
    });

    render(<DiscoveryDesk />);

    expect(screen.getByTestId('ads-first-visit')).toBeInTheDocument();
    expect(added).toEqual([]);
    expect(polled).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Watch Argil' }));
    expect(added).toEqual(['Argil']);
    expect(polled).toEqual([]);
  });
});
