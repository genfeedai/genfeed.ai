import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { viewMenuTrigger } from '@app-tests/view-menu.helpers';
import {
  CredentialPlatform,
  PageScope,
  ReleaseStatus,
} from '@genfeedai/contracts';
import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReleasePostsList from './release-posts-list';

function release(overrides: Partial<IReleaseGroup> = {}): IReleaseGroup {
  return {
    id: 'release-1',
    scheduledAt: '2026-08-02T09:00:00.000Z',
    status: ReleaseStatus.SCHEDULED,
    targets: [
      {
        executionState: 'scheduled',
        id: 'target-1',
        platform: CredentialPlatform.INSTAGRAM,
      },
    ],
    timezone: 'UTC',
    title: 'Campaign release',
    ...overrides,
  } as IReleaseGroup;
}

const releases = [
  release(),
  release({ id: 'release-2', title: 'Second release' }),
];

let searchParams = new URLSearchParams('');
const replaceMock = vi.fn();
const refetchMock = vi.fn();
const setViewToggleNode = vi.fn();
const setLeadingNode = vi.fn();
const setFiltersNode = vi.fn();
const setRefresh = vi.fn();
const queryOptions: Array<{ enabled?: boolean }> = [];
let queryError: Error | null = null;
let queryReleases = releases;

HTMLElement.prototype.scrollIntoView = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => '/genfeed-ai/paperclip/publishing/posts',
  useRouter: () => ({
    push: vi.fn(),
    replace: replaceMock,
  }),
  useSearchParams: () => searchParams,
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
  }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/genfeed-ai/paperclip${path}`,
    orgHref: (path: string) => `/genfeed-ai/~${path}`,
    activeHref: (path: string) => `/genfeed-ai/brand${path}`,
  }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));

vi.mock('@contexts/posts/posts-layout-context', () => ({
  usePostsLayout: () => ({
    setFiltersNode,
    setRefresh,
    setViewToggleNode,
    setLeadingNode,
  }),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: vi.fn(),
      success: vi.fn(),
    }),
  },
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { enabled?: boolean; queryKey: string[] }) => {
    // The campaign's posts, which only complete the board's releases.
    if (options.queryKey[1] === 'campaign') {
      return { data: [], error: null, refetch: vi.fn() };
    }
    queryOptions.push(options);
    return {
      data: {
        pagination: {
          page: 1,
          pageSize: 12,
          total: queryReleases.length,
          totalPages: 1,
        },
        releases: queryReleases,
      },
      error: queryError,
      isLoading: false,
      refetch: refetchMock,
    };
  },
  useQueryClient: () => ({
    invalidateQueries: vi.fn(),
    setQueryData: vi.fn(),
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useFormatter: () => ({ dateTime: (date: Date) => date.toISOString() }),
    useLocale: () => 'en',
    useTranslations: (namespace: string) =>
      namespace === 'ui.listTotals'
        ? translateFromCatalog(namespace)
        : (key: string) => (key === 'loadError' ? `${namespace}.${key}` : key),
  };
});

vi.mock('./captured-posts-list', () => ({
  __esModule: true,
  default: (props: { platform?: string; search: string; sort: string }) => (
    <div
      data-platform={props.platform}
      data-search={props.search}
      data-sort={props.sort}
      data-testid="captured-list"
    />
  ),
}));

vi.mock('@/features/posts/rail/release-rail-accounts', () => ({
  __esModule: true,
  default: () => <div>Accounts</div>,
}));

vi.mock('@/features/posts/rail/release-rail-actions', () => ({
  default: () => null,
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ credentials: [] }),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm: vi.fn() }) }),
);

vi.mock(
  '@/features/posts/hooks/use-confirm-post-removal/use-confirm-post-removal',
  () => ({ useConfirmPostRemoval: () => vi.fn() }),
);

vi.mock('@/features/posts/release/release-detail-drawer', () => ({
  default: ({ release: selected }: { release: IReleaseGroup | null }) => (
    <div data-testid="drawer">{selected ? selected.id : 'closed'}</div>
  ),
}));

describe('ReleasePostsList selection from the release URL param', () => {
  beforeEach(() => {
    searchParams = new URLSearchParams('');
    replaceMock.mockClear();
    refetchMock.mockClear();
    setLeadingNode.mockClear();
    queryError = null;
    queryReleases = releases;
    queryOptions.length = 0;
    setFiltersNode.mockClear();
    setRefresh.mockClear();
  });

  it('keeps the release list and its query for all sources', () => {
    render(
      <ReleasePostsList
        scope={PageScope.PUBLISHING}
        search=""
        sort="createdAt: -1"
      />,
    );

    expect(screen.getByText('Campaign release')).toBeInTheDocument();
    expect(screen.queryByTestId('captured-list')).not.toBeInTheDocument();
    expect(queryOptions.at(-1)?.enabled).toBe(true);
    expect(setRefresh).toHaveBeenCalled();
  });

  it('counts a single post in the singular', () => {
    queryReleases = releases.slice(0, 1);
    render(
      <ReleasePostsList
        scope={PageScope.PUBLISHING}
        search=""
        sort="createdAt: -1"
      />,
    );

    expect(screen.getByText('1 post')).toBeInTheDocument();
  });

  it('links the release name to its primary target post and leaves a targetless release unlinked', () => {
    queryReleases = [
      release(),
      release({ id: 'release-2', targets: [], title: 'Second release' }),
    ];

    render(
      <ReleasePostsList
        scope={PageScope.PUBLISHING}
        search=""
        sort="createdAt: -1"
      />,
    );

    expect(
      screen.getByRole('link', { name: 'Open Campaign release' }),
    ).toHaveAttribute(
      'href',
      '/genfeed-ai/paperclip/publishing/posts/target-1',
    );
    expect(
      screen.queryByRole('link', { name: 'Open Second release' }),
    ).not.toBeInTheDocument();
  });

  it('swaps the releases for read-only captured posts under the Extension source', () => {
    searchParams = new URLSearchParams(
      'source=extension&account=a&platform=twitter',
    );

    render(
      <ReleasePostsList
        platform="twitter"
        scope={PageScope.PUBLISHING}
        search="launch"
        sort="scheduledDate: 1"
      />,
    );

    const captured = screen.getByTestId('captured-list');
    expect(captured).toHaveAttribute('data-platform', 'twitter');
    expect(captured).toHaveAttribute('data-search', 'launch');
    expect(screen.queryByText('Campaign release')).not.toBeInTheDocument();
    expect(screen.queryByText('Accounts')).not.toBeInTheDocument();
    expect(screen.queryByTestId('drawer')).not.toBeInTheDocument();
    // The release query never runs for the captured list, and the captured
    // list (not the releases) owns the refresh action.
    expect(queryOptions.at(-1)?.enabled).toBe(false);
    expect(setRefresh).not.toHaveBeenCalled();
  });

  it('puts the source in the URL, resetting page and release, and drops it for all sources', () => {
    searchParams = new URLSearchParams(
      'page=3&release=release-2&sort=createdAt%3A+1',
    );

    render(
      <ReleasePostsList
        scope={PageScope.PUBLISHING}
        search=""
        sort="createdAt: 1"
      />,
    );

    const toolbar = setLeadingNode.mock.calls.at(-1)?.[0].props.children;
    expect(toolbar.props.sourceValue).toBeUndefined();
    toolbar.props.onSourceChange('extension');
    expect(replaceMock).toHaveBeenLastCalledWith(
      '/genfeed-ai/paperclip/publishing/posts?sort=createdAt%3A+1&source=extension',
      { scroll: false },
    );

    searchParams = new URLSearchParams('source=extension&page=2');
    replaceMock.mockClear();
    render(
      <ReleasePostsList
        scope={PageScope.PUBLISHING}
        search=""
        sort="createdAt: -1"
      />,
    );
    const extensionToolbar =
      setLeadingNode.mock.calls.at(-1)?.[0].props.children;
    expect(extensionToolbar.props.sourceValue).toBe('extension');
    expect(
      extensionToolbar.props.sortOptions.map(
        (option: { value: string }) => option.value,
      ),
    ).toEqual(['createdAt: -1', 'createdAt: 1']);
    extensionToolbar.props.onSourceChange(undefined);
    expect(replaceMock).toHaveBeenLastCalledWith(
      '/genfeed-ai/paperclip/publishing/posts',
      { scroll: false },
    );
  });

  it('offers only the Posts display modes, never the sidebar pages', async () => {
    searchParams = new URLSearchParams('');
    render(
      <ReleasePostsList
        scope={PageScope.PUBLISHING}
        search=""
        sort="createdAt: -1"
      />,
    );
    const toggle = setViewToggleNode.mock.calls.at(-1)?.[0];
    render(toggle);
    expect(viewMenuTrigger('list')).toBeInTheDocument();
    await userEvent.click(viewMenuTrigger());
    expect(
      (await screen.findAllByRole('menuitemradio')).map(
        (item) => item.textContent,
      ),
    ).toEqual(['list', 'board', 'grid']);
  });

  it.each([false, true])(
    'shows one board error and retries with cached releases: %s',
    async (hasCachedReleases) => {
      searchParams = new URLSearchParams('view=board');
      queryError = new Error('Request failed');
      queryReleases = hasCachedReleases ? releases : [];

      render(
        <ReleasePostsList
          scope={PageScope.PUBLISHING}
          search=""
          sort="createdAt: -1"
        />,
      );

      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByRole('alert')).toHaveTextContent(
        'pages.posts.board.loadError',
      );
      if (hasCachedReleases) {
        expect(screen.getByText('Campaign release')).toBeInTheDocument();
      } else {
        expect(screen.queryByText('Campaign release')).not.toBeInTheDocument();
      }
      await act(async () => {
        screen.getByRole('button', { name: 'Try again' }).click();
      });
      expect(refetchMock).toHaveBeenCalledOnce();
    },
  );

  it.each(['list', 'grid'])(
    'keeps empty-load errors retryable in %s view',
    async (view) => {
      searchParams = new URLSearchParams(`view=${view}`);
      queryError = new Error('Request failed');
      queryReleases = [];

      render(
        <ReleasePostsList
          scope={PageScope.PUBLISHING}
          search=""
          sort="createdAt: -1"
        />,
      );

      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByRole('alert')).toHaveTextContent(
        'pages.posts.list.loadError',
      );
      await act(async () => {
        screen.getByRole('button', { name: 'Try again' }).click();
      });
      expect(refetchMock).toHaveBeenCalledOnce();
    },
  );

  it('renders no release selected when the URL carries no release param', () => {
    render(
      <ReleasePostsList
        scope={PageScope.PUBLISHING}
        search=""
        sort="createdAt: -1"
      />,
    );

    expect(screen.getByTestId('drawer')).toHaveTextContent('closed');
  });

  it('derives the selected release from the release search param', () => {
    searchParams = new URLSearchParams('release=release-2');

    render(
      <ReleasePostsList
        scope={PageScope.PUBLISHING}
        search=""
        sort="createdAt: -1"
      />,
    );

    expect(screen.getByTestId('drawer')).toHaveTextContent('release-2');
  });

  it('sets the release param when a row is activated', () => {
    render(
      <ReleasePostsList
        scope={PageScope.PUBLISHING}
        search=""
        sort="createdAt: -1"
      />,
    );

    screen.getByText('Second release').closest('tr')?.click();

    expect(replaceMock).toHaveBeenCalledWith(
      expect.stringContaining('release=release-2'),
      expect.objectContaining({ scroll: false }),
    );
  });
});

describe('ReleasePostsList', () => {
  const source = readFileSync(
    join(import.meta.dirname, 'release-posts-list.tsx'),
    'utf8',
  );

  it('reads only the canonical release list service', () => {
    expect(source).toContain('ReleaseGroupsService');
    expect(source).toContain('findAllPage');
    expect(source).not.toContain('PostsService');
    expect(source).not.toContain('findBrandPostsPage');
  });

  it('renders the rail row component instead of inline per-target JSX', () => {
    expect(source).toContain('ReleaseRailActions');
    expect(source).toContain('browserTimezone={browserTimezone}');
    expect(source).not.toContain('target.executionState');
    expect(source).not.toContain('buildSourcePostVariationsHref');
  });

  it('keeps route-level status tabs out of the filters toolbar', () => {
    expect(source).not.toContain('ReleaseRailSegments');
    expect(source).not.toContain('deriveRailSegment');
    expect(source).not.toContain('applyRailSegment');
    expect(source).not.toContain('viewNode=');
  });

  it('wires account chips filtering by credentialIds', () => {
    expect(source).toContain('ReleaseRailAccounts');
    expect(source).toContain('credentialIds');
    expect(source).toContain('handleAccountToggle');
    expect(source).toContain('PUBLISHING_POSTS_QUERY_KEYS.ACCOUNT');
  });

  it('wires keyboard navigation across the rail rows', () => {
    expect(source).toContain('useRailKeys');
    expect(source).toContain('registerItem');
    expect(source).toContain('activeIndex');
    expect(source).toContain('onOpen');
    expect(source).toContain('onRefresh');
  });

  it('streams without required initial data and keeps loading inside the data region', () => {
    expect(source).toContain('initialPagination?: ReleaseListPagination');
    expect(source).toContain('initialReleases?: IReleaseGroup[]');
    expect(source).toContain('isLoading && data.releases.length === 0');
  });

  it('resolves user-visible copy through the host pages catalog', () => {
    expect(source).toContain("useTranslations('pages.posts.list')");
    expect(source).toContain("useTranslations('pages.posts.list.rail')");
    expect(source).not.toContain('const POSTS_LOAD_ERROR');
    expect(source).not.toContain('function viewCopy');
  });

  it('round trips the view mode through the URL, defaulting unknown values to list', () => {
    expect(source).toContain('parsePublishingPostsViewMode');
    expect(source).toContain(
      'searchParams?.get(PUBLISHING_POSTS_QUERY_KEYS.VIEW)',
    );
    expect(source).toContain('PUBLISHING_POSTS_QUERY_KEYS.VIEW');
    expect(source).toContain("nextMode === 'list'");
  });

  it('persists the chosen view per brand and offers list, board, and grid', () => {
    expect(source).toContain('usePublishingPostsViewPreference');
    expect(source).toContain('storeView(nextMode)');
    expect(source).toContain('getStoredView()');
    expect(source).toContain('ViewType.LIST');
    expect(source).toContain('ViewType.KANBAN');
    expect(source).toContain('ViewType.GRID');
  });

  it('renders the account grid only in grid view mode', () => {
    expect(source).toContain(
      "import AccountGrid from '@/features/posts/grid/account-grid'",
    );
    expect(source).toContain("viewMode === 'grid'");
    expect(source).toContain('<AccountGrid');
    expect(source).toContain('onSelectRelease={selectRelease}');
    expect(source).toContain('selectedCredentialIds={credentialIds ?? []}');
  });
});
