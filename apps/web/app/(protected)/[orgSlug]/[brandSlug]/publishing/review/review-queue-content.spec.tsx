import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReviewQueueContent from './review-queue-content';
import { useReviewQueueContent } from './useReviewQueueContent';

const mocks = vi.hoisted(() => ({
  approvals: {
    decidingItemId: null,
    error: null,
    highlightedItemId: null,
    isBulkDeciding: false,
    isHighlightedItemMissing: false,
    isLoading: false,
    items: [],
    onDecide: vi.fn(),
    onAnswer: vi.fn(),
    onDecideMany: vi.fn(),
    onSourceFilterChange: vi.fn(),
    refresh: vi.fn(),
    sourceFilters: [],
  },
  getTurboRunsService: vi.fn(),
  loggerError: vi.fn(),
  notificationError: vi.fn(),
  notificationSuccess: vi.fn(),
  notificationWarning: vi.fn(),
  notificationsService: {
    info: vi.fn(),
  },
  openConfirm: vi.fn(),
  replace: vi.fn(),
  setFiltersNode: vi.fn(),
  setLeadingNode: vi.fn(),
  setQueryData: vi.fn(),
  setRefresh: vi.fn(),
  startRewrite: vi.fn(),
  useTurboRewriteJob: vi.fn(),
  useQuery: vi.fn(),
}));
const searchParamsState = new URLSearchParams();
const APPROVALS_PATH = '/acme/main/publishing/approvals';
const pathnameState = { current: APPROVALS_PATH };

type ConfirmConfig = {
  confirmLabel?: string;
  isError?: boolean;
  label?: string;
  message?: string;
  onConfirm: () => void | Promise<void>;
};

vi.mock('@/hooks/data/billing/use-topbar-balances/use-topbar-balances', () => ({
  useTopbarBalances: () => ({ genfeedBalance: 1000 }),
}));
vi.mock('./usePublishApprovalHistory', () => {
  const history = { error: null, items: [], refresh: async () => undefined };
  return { usePublishApprovalHistory: () => history };
});

vi.mock('./useReviewInboxApprovals', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useReviewInboxApprovals')>()),
  useReviewInboxApprovals: () => mocks.approvals,
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isCollectionFetchReady: () => true,
  useCollectionScope: () => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
    pageScope: 'brand',
  }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getTurboRunsService,
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { queryKey: unknown[] }) => mocks.useQuery(options),
  useQueryClient: () => ({
    setQueryData: mocks.setQueryData,
  }),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({ openConfirm: mocks.openConfirm }),
  }),
);

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: mocks.notificationError,
      info: mocks.notificationsService.info,
      success: mocks.notificationSuccess,
      warning: mocks.notificationWarning,
    }),
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: {
    error: mocks.loggerError,
  },
}));

vi.mock('./useTurboRewriteJob', () => ({
  useTurboRewriteJob: (params: unknown) => {
    mocks.useTurboRewriteJob(params);
    return {
      isRewriteStarting: false,
      rewriteProgress: null,
      rewritingIds: new Set<string>(),
      startRewrite: mocks.startRewrite,
    };
  },
}));

vi.mock('./components/ReviewGrid', () => ({
  default: ({
    isActioning,
    items,
    onBulkApprove,
    onBulkReject,
    onBulkRewrite,
    onSelectItem,
    onToggleSelect,
    selectedIds,
  }: {
    isActioning: boolean;
    items: Array<{ id: string }>;
    onBulkApprove: () => void;
    onBulkReject: () => void;
    onBulkRewrite: () => void;
    onSelectItem: (itemId: string) => void;
    onToggleSelect: (itemId: string) => void;
    selectedIds: Set<string>;
  }) => (
    <div>
      <div>Review Grid</div>
      <div>Actioning: {String(isActioning)}</div>
      <div>Selected count: {selectedIds.size}</div>
      {items.length === 0 ? <div>No items in this view</div> : null}
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onSelectItem(item.id)}
        >
          Select {item.id}
        </button>
      ))}
      {items.map((item) => (
        <button
          key={`toggle-${item.id}`}
          type="button"
          onClick={() => onToggleSelect(item.id)}
        >
          Toggle {item.id}
        </button>
      ))}
      <button type="button" onClick={() => onBulkApprove()}>
        Bulk Approve
      </button>
      <button type="button" onClick={() => onBulkReject()}>
        Bulk Reject
      </button>
      <button type="button" onClick={() => onBulkRewrite()}>
        Rewrite Turbo run
      </button>
    </div>
  ),
}));

// Single-item decision actions (approve / request changes / reject) moved to
// the agent Context rail via ReviewWorkspaceSurfaceAdapter — ReviewGrid is a
// table-only queue now (see ReviewQueueView.tsx).
vi.mock('./components/ReviewWorkspaceSurfaceAdapter', () => ({
  default: ({
    activeItem,
    onApprove,
    onAssign,
    onReject,
    onRequestChanges,
    onUnassign,
  }: {
    activeItem: { id: string } | null;
    isActioning: boolean;
    isSelected: boolean;
    onApprove: (itemId: string) => void;
    onAssign: (itemId: string, assigneeId: string) => void;
    onReject: (itemId: string, feedback?: string) => void;
    onRequestChanges: (itemId: string, feedback?: string) => void;
    onToggleSelect: (itemId: string) => void;
    onUnassign: (itemId: string) => void;
  }) => (
    <div>
      <button
        type="button"
        onClick={() => activeItem && onApprove(activeItem.id)}
      >
        Approve Active Item
      </button>
      <button
        type="button"
        onClick={() =>
          activeItem && onRequestChanges(activeItem.id, 'Needs revision')
        }
      >
        Request Changes Active Item
      </button>
      <button
        type="button"
        onClick={() => activeItem && onReject(activeItem.id, 'Reject reason')}
      >
        Reject Active Item
      </button>
      <button
        type="button"
        onClick={() => activeItem && onAssign(activeItem.id, 'user-1')}
      >
        Assign Active Item
      </button>
      <button
        type="button"
        onClick={() => activeItem && onUnassign(activeItem.id)}
      >
        Unassign Active Item
      </button>
    </div>
  ),
}));

vi.mock('./components/ReviewFilterMenu', () => ({
  default: ({
    activeFilters,
    activeTurboRunId,
    filterCounts,
    onFilterChange,
    onTurboRunChange,
  }: {
    activeFilters: string[];
    activeTurboRunId: string | null;
    filterCounts: Record<string, number>;
    onFilterChange: (filters: string[]) => void;
    onTurboRunChange: (turboRunId: string) => void;
  }) => (
    <div>
      <div>Source filters</div>
      <div>Active filters: {activeFilters.join(',') || 'all'}</div>
      <div>Ready count: {filterCounts.ready}</div>
      <div>Selected Turbo run: {activeTurboRunId}</div>
      <button type="button" onClick={() => onFilterChange([])}>
        Show All
      </button>
      <button
        type="button"
        onClick={() => onFilterChange(['ready', 'approved'])}
      >
        Select Ready And Approved
      </button>
      <button type="button" onClick={() => onTurboRunChange('batch-2')}>
        Select Turbo run 2
      </button>
    </div>
  ),
}));

vi.mock('./components/review-grid.helpers', () => ({
  areReviewFiltersEqual: (left: string[], right: string[]) =>
    left.length === right.length &&
    left.every((value, index) => value === right[index]),
  getReviewFilterCounts: (items: Array<{ id: string; status?: string }>) => ({
    all: items.length,
    approved: items.filter((item) => item.status === 'approved').length,
    changes_requested: items.filter(
      (item) => item.status === 'changes_requested',
    ).length,
    failed: items.filter((item) => item.status === 'FAILED').length,
    pending: items.filter((item) => item.status === 'PENDING').length,
    ready: items.filter((item) => item.status === 'COMPLETED').length,
    skipped: items.filter((item) => item.status === 'SKIPPED').length,
  }),
  getVisibleReviewItems: (
    items: Array<{ id: string; status?: string }>,
    filters: string[],
  ) =>
    !filters || filters.length === 0
      ? items
      : items.filter((item) => item.status === 'COMPLETED'),
  getNextActiveItemId: (
    items: Array<{ id: string }>,
    currentItemId: string | null,
  ) => {
    if (items.length === 0) {
      return null;
    }

    if (!currentItemId) {
      return items[0]?.id ?? null;
    }

    const currentIndex = items.findIndex((item) => item.id === currentItemId);

    if (currentIndex === -1) {
      return items[0]?.id ?? null;
    }

    return items[currentIndex + 1]?.id ?? items[currentIndex - 1]?.id ?? null;
  },
  searchReviewItems: (items: Array<{ caption?: string }>, search: string) =>
    search.trim()
      ? items.filter((item) => item.caption?.includes(search.trim()))
      : items,
  parseReviewFilters: (value: string | null) => {
    if (value == null || value === '') {
      return null;
    }
    if (value === 'all') {
      return [];
    }
    return value.split(',').filter(Boolean);
  },
  serializeReviewFilters: (filters: string[]) =>
    filters.length === 0 ? 'all' : filters.join(','),
}));

vi.mock('./components/review-state', () => ({
  isReadyToReview: (item: { status?: string }) => item.status === 'COMPLETED',
}));

vi.mock('@ui/loading/default/Loading', () => ({
  default: () => <div>Loading…</div>,
}));

vi.mock('@contexts/posts/posts-layout-context', () => ({
  usePostsLayout: () => ({
    setOverflowNode: vi.fn(),
    setFiltersNode: mocks.setFiltersNode,
    setIsRefreshing: vi.fn(),
    setLeadingNode: mocks.setLeadingNode,
    setRefresh: mocks.setRefresh,
    setScheduleActionsNode: vi.fn(),
    setViewToggleNode: vi.fn(),
  }),
}));

vi.mock('@/features/posts/detail/PostDetailPanel', () => ({
  default: ({ postId }: { postId: string | null }) => (
    <div data-testid="post-detail-overlay">{postId ?? 'closed'}</div>
  ),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) =>
      namespace.startsWith('pages.publishing.review')
        ? translateFromCatalog(namespace)
        : (key: string) => key,
  };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/main${path}` }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => pathnameState.current,
  useRouter: () => ({
    replace: mocks.replace,
  }),
  useSearchParams: () => ({
    get: (key: string) => searchParamsState.get(key),
    toString: () => searchParamsState.toString(),
  }),
}));

describe('ReviewQueueContent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParamsState.delete('run');
    searchParamsState.delete('filter');
    searchParamsState.delete('item');
    pathnameState.current = APPROVALS_PATH;
    mocks.approvals.items = [];
    mocks.approvals.sourceFilters = [];
    mocks.approvals.error = null;
    mocks.approvals.isLoading = false;
  });

  function mockReviewQueries({
    activeTurboRun = {
      id: 'batch-1',
      items: [
        {
          createdAt: '2026-01-01T00:00:00.000Z',
          format: 'video',
          id: 'item-1',
          postId: 'post-123',
          status: 'COMPLETED',
        },
        {
          createdAt: '2026-01-01T00:05:00.000Z',
          format: 'image',
          id: 'item-2',
          scheduledDate: '2026-01-02T00:00:00.000Z',
          status: 'COMPLETED',
        },
        {
          createdAt: '2026-01-01T00:10:00.000Z',
          format: 'post',
          id: 'item-3',
          status: 'PENDING',
        },
      ],
      status: 'COMPLETED',
      totalCount: 3,
    },
    activeTurboRunError = null,
    turboRunList = [
      {
        id: 'batch-1',
        status: 'COMPLETED',
        totalCount: 3,
      },
      {
        id: 'batch-2',
        status: 'running',
        totalCount: 2,
      },
    ],
    turboRunsError = null,
    isTurboRunLoading = false,
    isTurboRunsLoading = false,
    refetch = vi.fn().mockResolvedValue(undefined),
  }: {
    activeTurboRun?: unknown;
    activeTurboRunError?: Error | null;
    turboRunList?: unknown;
    turboRunsError?: Error | null;
    isTurboRunLoading?: boolean;
    isTurboRunsLoading?: boolean;
    refetch?: ReturnType<typeof vi.fn>;
  } = {}) {
    mocks.useQuery.mockImplementation((options: { queryKey: unknown[] }) => {
      if (options.queryKey[0] === 'review-batches') {
        return {
          data: turboRunList,
          error: turboRunsError,
          isFetching: isTurboRunsLoading,
          isLoading: isTurboRunsLoading,
          refetch: refetch,
        };
      }

      return {
        data: activeTurboRun,
        error: activeTurboRunError,
        isFetching: isTurboRunLoading,
        isLoading: isTurboRunLoading,
        refetch,
      };
    });

    return { refetch };
  }

  function latestConfirm(): ConfirmConfig {
    const config = mocks.openConfirm.mock.calls.at(-1)?.[0] as
      | ConfirmConfig
      | undefined;
    expect(config).toBeDefined();
    return config as ConfirmConfig;
  }

  function latestFiltersNode(): ReactNode {
    const node = mocks.setFiltersNode.mock.calls
      .filter(([candidate]) => candidate !== null)
      .at(-1)?.[0] as ReactNode;
    expect(node).toBeDefined();
    return node;
  }

  function latestLeadingNode(): ReactNode {
    const node = mocks.setLeadingNode.mock.calls
      .filter(([candidate]) => candidate !== null)
      .at(-1)?.[0] as ReactNode;
    expect(node).toBeDefined();
    return node;
  }

  it('shows an error state when the batch payload is invalid', () => {
    mocks.getTurboRunsService.mockResolvedValue({
      itemAction: vi.fn(),
    });
    mocks.useQuery.mockImplementation((options: { queryKey: unknown[] }) => {
      if (options.queryKey[0] === 'review-batches') {
        return {
          data: { items: [] },
          error: null,
          isFetching: false,
          isLoading: false,
          refetch: vi.fn(),
        };
      }

      return {
        data: null,
        error: null,
        isFetching: false,
        isLoading: false,
        refetch: vi.fn(),
      };
    });

    render(<ReviewQueueContent />);

    expect(
      screen.getByText('Unable to load the review queue'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Review Grid')).not.toBeInTheDocument();
  });

  it('shows the subscription denial instead of generic batch API advice', () => {
    mockReviewQueries({
      turboRunsError: Object.assign(new Error('Request rejected'), {
        errors: [
          {
            status: '403',
            title: 'Active subscription required',
            detail:
              'An active subscription is required to use this feature. Please subscribe to a plan.',
          },
        ],
      }),
    });
    render(<ReviewQueueContent />);
    expect(
      screen.getByText(
        'An active subscription is required to use this feature. Please subscribe to a plan.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        'The review batches response was invalid or failed to load. Refresh the page and check the batches API.',
      ),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Review Grid')).not.toBeInTheDocument();
  });

  it('redirects approved manual-review drafts to the post detail page', async () => {
    const itemAction = vi.fn().mockResolvedValue({});
    const refetch = vi.fn().mockResolvedValue(undefined);

    mocks.getTurboRunsService.mockResolvedValue({
      itemAction,
    });
    mocks.useQuery.mockImplementation((options: { queryKey: unknown[] }) => {
      if (options.queryKey[0] === 'review-batches') {
        return {
          data: [
            {
              id: 'batch-1',
              status: 'COMPLETED',
              totalCount: 1,
            },
          ],
          error: null,
          isLoading: false,
        };
      }

      return {
        data: {
          id: 'batch-1',
          items: [
            {
              createdAt: new Date().toISOString(),
              format: 'video',
              id: 'item-1',
              postId: 'post-123',
              status: 'COMPLETED',
            },
          ],
          status: 'COMPLETED',
          totalCount: 1,
        },
        error: null,
        isLoading: false,
        refetch,
      };
    });

    render(<ReviewQueueContent />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Approve Active Item' }),
    );

    await waitFor(() => {
      expect(itemAction).toHaveBeenCalledWith('batch-1', {
        action: 'approve',
        itemIds: ['item-1'],
      });
      expect(screen.getByTestId('post-detail-overlay')).toHaveTextContent(
        'post-123',
      );
      expect(mocks.replace).toHaveBeenCalledWith(
        `${APPROVALS_PATH}/batch-1/item-1`,
        { scroll: false },
      );
    });
  });

  it('assigns and unassigns the active inspector item without changing filters', async () => {
    const assignItem = vi.fn().mockResolvedValue({
      id: 'batch-1',
      items: [
        {
          assignee: { displayName: 'Jane Doe', handle: 'jane', id: 'user-1' },
          assigneeId: 'user-1',
          createdAt: new Date().toISOString(),
          format: 'video',
          id: 'item-1',
          status: 'COMPLETED',
        },
      ],
    });
    const unassignItem = vi.fn().mockResolvedValue({
      id: 'batch-1',
      items: [
        {
          createdAt: new Date().toISOString(),
          format: 'video',
          id: 'item-1',
          status: 'COMPLETED',
        },
      ],
    });

    mocks.getTurboRunsService.mockResolvedValue({
      assignItem,
      itemAction: vi.fn(),
      unassignItem,
    });
    mockReviewQueries({
      activeTurboRun: {
        id: 'batch-1',
        items: [
          {
            createdAt: new Date().toISOString(),
            format: 'video',
            id: 'item-1',
            status: 'COMPLETED',
          },
        ],
        status: 'COMPLETED',
        totalCount: 1,
      },
    });

    render(<ReviewQueueContent />);

    fireEvent.click(screen.getByRole('button', { name: 'Assign Active Item' }));
    await waitFor(() => {
      expect(assignItem).toHaveBeenCalledWith('batch-1', 'item-1', 'user-1');
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Unassign Active Item' }),
    );
    await waitFor(() => {
      expect(unassignItem).toHaveBeenCalledWith('batch-1', 'item-1');
    });
  });

  it('opens straight into the queue without a title or description block', () => {
    // #5502: approvals open straight into the queue at /publishing/approvals.
    pathnameState.current = `${APPROVALS_PATH}/batch-1/item-1`;
    mockReviewQueries();

    render(<ReviewQueueContent />);

    expect(
      screen.queryByTestId('approval-queue-framing'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Approval queue')).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        'Drafts from generated batches that are waiting for a human decision.',
      ),
    ).not.toBeInTheDocument();
  });

  it('loads review batches, syncs the active item, and handles batch/filter changes', async () => {
    const itemAction = vi.fn().mockResolvedValue({});
    mocks.getTurboRunsService.mockResolvedValue({ itemAction });
    mockReviewQueries();

    render(<ReviewQueueContent />);

    expect(await screen.findByText('Review Grid')).toBeInTheDocument();
    // Search + batch picker + status filters live in the publish layout subbar
    // (leadingNode), not the page body — render what was portaled to assert on it.
    expect(screen.queryByText('Review Stats Header')).not.toBeInTheDocument();
    render(latestLeadingNode());
    expect(screen.getByText('Ready count: 2')).toBeInTheDocument();

    await waitFor(() => {
      expect(mocks.replace).toHaveBeenCalledWith(
        `${APPROVALS_PATH}/batch-1/item-1`,
        { scroll: false },
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Select item-2' }));
    expect(mocks.replace).toHaveBeenCalledWith(
      `${APPROVALS_PATH}/batch-1/item-2`,
      { scroll: false },
    );

    fireEvent.click(screen.getByRole('button', { name: 'Show All' }));
    // Show All clears the filter (serializes to "all"). getNextActiveItemId
    // keeps the current active item when it remains visible, and item-2 is
    // visible under "all", so the active item does not move.
    expect(mocks.replace).toHaveBeenCalledWith(
      `${APPROVALS_PATH}/batch-1/item-2?filter=all`,
      { scroll: false },
    );
  });

  it('registers the shell refresh handler once, not on every re-render', async () => {
    const user = userEvent.setup();
    mocks.getTurboRunsService.mockResolvedValue({ itemAction: vi.fn() });
    mockReviewQueries();

    render(<ReviewQueueContent />);
    expect(
      await screen.findByRole('button', { name: 'Select item-1' }),
    ).toBeInTheDocument();
    const registrations = mocks.setRefresh.mock.calls.length;
    expect(registrations).toBeGreaterThan(0);

    // Searching re-renders the page; a new refresh identity per render would
    // unregister and re-register the shell handler each time.
    const { container: subbar } = render(latestLeadingNode());
    await user.type(
      within(subbar).getByRole('textbox', { name: 'Search the review queue' }),
      'abc{Enter}',
    );

    expect(mocks.setRefresh).toHaveBeenCalledTimes(registrations);
  });

  it('narrows the drafts to the searched text and explains a search with no match', async () => {
    const user = userEvent.setup();
    mocks.getTurboRunsService.mockResolvedValue({ itemAction: vi.fn() });
    mockReviewQueries({
      activeTurboRun: {
        id: 'batch-1',
        items: [
          {
            caption: 'Spring launch teaser',
            format: 'video',
            id: 'item-1',
            status: 'COMPLETED',
          },
          {
            caption: 'Weekly recap',
            format: 'image',
            id: 'item-2',
            status: 'COMPLETED',
          },
        ],
        status: 'COMPLETED',
        totalCount: 2,
      },
    });

    render(<ReviewQueueContent />);
    expect(
      await screen.findByRole('button', { name: 'Select item-2' }),
    ).toBeInTheDocument();

    const { container: subbar } = render(latestLeadingNode());
    await user.type(
      within(subbar).getByRole('textbox', { name: 'Search the review queue' }),
      'Spring{Enter}',
    );

    expect(
      await screen.findByRole('button', { name: 'Select item-1' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Select item-2' }),
    ).not.toBeInTheDocument();

    // The field stays after a miss, so the search can be changed or cleared.
    const { container: refreshedSubbar } = render(latestLeadingNode());
    await user.clear(
      within(refreshedSubbar).getByRole('textbox', {
        name: 'Search the review queue',
      }),
    );
    await user.type(
      within(refreshedSubbar).getByRole('textbox', {
        name: 'Search the review queue',
      }),
      'nothing like this{Enter}',
    );

    expect(
      await screen.findByText('Nothing in the queue matches your search'),
    ).toBeInTheDocument();
  });

  it('leaves drafts hidden by the search out of a bulk action', async () => {
    const user = userEvent.setup();
    const itemAction = vi.fn().mockResolvedValue({});
    mocks.getTurboRunsService.mockResolvedValue({ itemAction });
    mockReviewQueries({
      activeTurboRun: {
        id: 'batch-1',
        items: [
          {
            caption: 'Spring launch teaser',
            format: 'video',
            id: 'item-1',
            status: 'COMPLETED',
          },
          {
            caption: 'Weekly recap',
            format: 'image',
            id: 'item-2',
            status: 'COMPLETED',
          },
        ],
        status: 'COMPLETED',
        totalCount: 2,
      },
    });

    render(<ReviewQueueContent />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Toggle item-2' }),
    );
    expect(screen.getByText('Selected count: 1')).toBeInTheDocument();

    const { container: subbar } = render(latestLeadingNode());
    await user.type(
      within(subbar).getByRole('textbox', { name: 'Search the review queue' }),
      'Spring{Enter}',
    );
    expect(await screen.findByText('Selected count: 0')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Toggle item-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bulk Approve' }));
    await waitFor(() => {
      expect(itemAction).toHaveBeenCalledWith('batch-1', {
        action: 'approve',
        itemIds: ['item-1'],
      });
    });
  });

  it('explains automatic ready-filter broadening once across rerenders and refetches', async () => {
    const { refetch } = mockReviewQueries({
      activeTurboRun: {
        id: 'batch-1',
        items: [
          {
            createdAt: '2026-01-01T00:00:00.000Z',
            format: 'post',
            id: 'item-1',
            status: 'PENDING',
          },
        ],
        status: 'COMPLETED',
        totalCount: 1,
      },
    });

    const { result, rerender } = renderHook(() => useReviewQueueContent());

    await waitFor(() => {
      expect(result.current.activeFilters).toEqual([]);
    });
    expect(mocks.notificationsService.info).toHaveBeenCalledOnce();
    expect(mocks.notificationsService.info).toHaveBeenCalledWith(
      'No items are ready, so all statuses are shown.',
    );

    rerender();
    await act(async () => {
      await result.current.refreshQueue();
    });

    expect(refetch).toHaveBeenCalled();
    expect(mocks.notificationsService.info).toHaveBeenCalledOnce();
  });

  it('does not notify when the operator manually shows all statuses', () => {
    mockReviewQueries();

    const { result } = renderHook(() => useReviewQueueContent());

    act(() => {
      result.current.handleFilterChange([]);
    });

    expect(result.current.activeFilters).toEqual([]);
    expect(mocks.notificationsService.info).not.toHaveBeenCalled();
  });

  it('explains a later distinct ready-to-all automatic broaden edge', async () => {
    mockReviewQueries({
      activeTurboRun: {
        id: 'batch-1',
        items: [
          {
            createdAt: '2026-01-01T00:00:00.000Z',
            format: 'post',
            id: 'item-1',
            status: 'PENDING',
          },
        ],
        status: 'COMPLETED',
        totalCount: 1,
      },
    });

    const { result } = renderHook(() => useReviewQueueContent());

    await waitFor(() => {
      expect(result.current.activeFilters).toEqual([]);
    });
    expect(mocks.notificationsService.info).toHaveBeenCalledOnce();

    act(() => {
      result.current.handleFilterChange(['ready']);
    });

    await waitFor(() => {
      expect(mocks.notificationsService.info).toHaveBeenCalledTimes(2);
    });
    expect(result.current.activeFilters).toEqual([]);
  });

  it('handles bulk approve, bulk reject, request changes, and reject actions', async () => {
    const itemAction = vi.fn().mockResolvedValue({});
    const { refetch } = mockReviewQueries();
    mocks.getTurboRunsService.mockResolvedValue({ itemAction });

    render(<ReviewQueueContent />);
    expect(await screen.findByText('Review Grid')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Toggle item-1' }));
    expect(screen.getByText('Selected count: 1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Bulk Approve' }));
    await waitFor(() => {
      expect(itemAction).toHaveBeenCalledWith('batch-1', {
        action: 'approve',
        itemIds: ['item-1'],
      });
      expect(refetch).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Toggle item-2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bulk Reject' }));
    await waitFor(() => {
      expect(itemAction).toHaveBeenCalledWith('batch-1', {
        action: 'reject',
        itemIds: ['item-2'],
      });
    });

    // Pin active selection before single-item actions (bulk may advance it).
    fireEvent.click(screen.getByRole('button', { name: 'Select item-1' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Request Changes Active Item' }),
    );
    await waitFor(() => {
      expect(itemAction).toHaveBeenCalledWith('batch-1', {
        action: 'request_changes',
        feedback: 'Needs revision',
        itemIds: ['item-1'],
      });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Select item-2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reject Active Item' }));
    await waitFor(() => {
      expect(itemAction).toHaveBeenCalledWith('batch-1', {
        action: 'reject',
        feedback: 'Reject reason',
        itemIds: ['item-2'],
      });
    });
  });

  async function clickDiscardTurboRunFromActionRail(
    user: ReturnType<typeof userEvent.setup>,
  ) {
    // Discard batch lives in the publish layout action rail (filtersNode),
    // not the page body — render the portaled node before clicking.
    await screen.findByText('Review Grid');
    render(latestFiltersNode());
    await user.click(
      await screen.findByRole('button', { name: 'Discard batch' }),
    );
  }

  it('requires confirmation before discarding a review batch', async () => {
    const user = userEvent.setup();
    const cancelTurboRun = vi.fn();
    const itemAction = vi.fn();
    mockReviewQueries();
    mocks.getTurboRunsService.mockResolvedValue({ cancelTurboRun, itemAction });

    render(<ReviewQueueContent />);
    await clickDiscardTurboRunFromActionRail(user);

    expect(itemAction).not.toHaveBeenCalled();
    expect(cancelTurboRun).not.toHaveBeenCalled();
    expect(mocks.openConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmLabel: 'Discard batch',
        isError: true,
        label: 'Discard review batch',
      }),
    );
  });

  it('surfaces a retryable partial failure when cancellation fails after rejection', async () => {
    const user = userEvent.setup();
    const rejectedTurboRun = {
      id: 'batch-1',
      items: [
        { id: 'item-1', status: 'SKIPPED' },
        { id: 'item-2', status: 'SKIPPED' },
        { id: 'item-3', status: 'PENDING' },
      ],
      status: 'COMPLETED',
      totalCount: 3,
    };
    const itemAction = vi.fn().mockResolvedValue(rejectedTurboRun);
    const cancelTurboRun = vi
      .fn()
      .mockRejectedValue(new Error('cancel failed'));
    const { refetch } = mockReviewQueries();
    mocks.getTurboRunsService.mockResolvedValue({ cancelTurboRun, itemAction });

    render(<ReviewQueueContent />);
    await clickDiscardTurboRunFromActionRail(user);
    await act(async () => latestConfirm().onConfirm());

    expect(itemAction).toHaveBeenCalledWith('batch-1', {
      action: 'reject',
      feedback: 'Review batch discarded.',
      itemIds: ['item-1', 'item-2'],
    });
    expect(cancelTurboRun).toHaveBeenCalledWith('batch-1');
    expect(
      itemAction.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    ).toBeLessThan(
      cancelTurboRun.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
    expect(mocks.notificationWarning).toHaveBeenCalledWith(
      'Ready drafts were discarded, but unfinished items could not be cancelled. Retry Discard batch to finish.',
    );
    expect(refetch).toHaveBeenCalled();
    expect(mocks.loggerError).toHaveBeenCalledWith(
      'Discard batch cancellation failed after review items were rejected',
      expect.any(Error),
    );
  });

  it('renders the canonical empty state after a review batch is discarded', async () => {
    const user = userEvent.setup();
    const cancelledTurboRun = {
      id: 'batch-1',
      items: [
        { id: 'item-1', status: 'SKIPPED' },
        { id: 'item-2', status: 'SKIPPED' },
        { id: 'item-3', status: 'SKIPPED' },
      ],
      status: 'CANCELLED',
      totalCount: 3,
    };
    const itemAction = vi.fn().mockResolvedValue(cancelledTurboRun);
    const cancelTurboRun = vi.fn().mockResolvedValue(cancelledTurboRun);
    mockReviewQueries();
    mocks.getTurboRunsService.mockResolvedValue({ cancelTurboRun, itemAction });

    const { rerender } = render(<ReviewQueueContent />);
    await clickDiscardTurboRunFromActionRail(user);
    await act(async () => latestConfirm().onConfirm());

    mocks.useQuery.mockReset();
    mockReviewQueries({
      activeTurboRun: cancelledTurboRun,
      turboRunList: [cancelledTurboRun],
    });
    rerender(<ReviewQueueContent />);

    expect(screen.getByText('No items in this view')).toBeVisible();
    // The action rail is cleared once nothing is reviewable, so Discard batch
    // no longer shows (earlier calls hold the stale button).
    expect(mocks.setFiltersNode.mock.calls.at(-1)?.[0]).toBeNull();
    expect(mocks.notificationSuccess).toHaveBeenCalledWith(
      'Review batch discarded',
    );
  });

  it('queues a background rewrite of the selection and keeps the page usable', async () => {
    mockReviewQueries();
    mocks.startRewrite.mockResolvedValue(true);
    mocks.getTurboRunsService.mockResolvedValue({ itemAction: vi.fn() });
    render(<ReviewQueueContent />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Toggle item-1' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Toggle item-2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rewrite Turbo run' }));

    await waitFor(() =>
      expect(mocks.startRewrite).toHaveBeenCalledWith(['item-1', 'item-2']),
    );
    await waitFor(() =>
      expect(screen.getByText('Selected count: 0')).toBeInTheDocument(),
    );
    expect(screen.getByText('Actioning: false')).toBeInTheDocument();
    expect(mocks.useTurboRewriteJob).toHaveBeenLastCalledWith(
      expect.objectContaining({ turboRunId: 'batch-1' }),
    );
  });

  it('keeps the selection when the rewrite could not be queued', async () => {
    mockReviewQueries();
    mocks.startRewrite.mockResolvedValue(false);
    mocks.getTurboRunsService.mockResolvedValue({ itemAction: vi.fn() });
    render(<ReviewQueueContent />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Toggle item-1' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rewrite Turbo run' }));

    await waitFor(() => expect(mocks.startRewrite).toHaveBeenCalledOnce());
    expect(screen.getByText('Selected count: 1')).toBeInTheDocument();
  });

  it('renders loading, empty, selected-batch error, and unresolved detail states', () => {
    mocks.getTurboRunsService.mockResolvedValue({ itemAction: vi.fn() });

    mockReviewQueries({ isTurboRunsLoading: true });
    const { rerender } = render(<ReviewQueueContent />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();

    mocks.useQuery.mockReset();
    mockReviewQueries({ turboRunList: [] });
    rerender(<ReviewQueueContent />);
    expect(screen.getByText('No review work waiting')).toBeInTheDocument();

    mocks.useQuery.mockReset();
    mockReviewQueries({ activeTurboRunError: new Error('batch failed') });
    rerender(<ReviewQueueContent />);
    expect(
      screen.getByText('Unable to load the selected batch'),
    ).toBeInTheDocument();

    mocks.useQuery.mockReset();
    mockReviewQueries({ activeTurboRun: null });
    rerender(<ReviewQueueContent />);
    expect(
      screen.getByText('No batch details are available'),
    ).toBeInTheDocument();
  });

  it('logs action failures without crashing the review queue', async () => {
    const itemAction = vi.fn().mockRejectedValue(new Error('action failed'));
    mockReviewQueries();
    mocks.getTurboRunsService.mockResolvedValue({ itemAction });

    render(<ReviewQueueContent />);
    expect(await screen.findByText('Review Grid')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Toggle item-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bulk Approve' }));

    await waitFor(() => {
      expect(mocks.loggerError).toHaveBeenCalledWith(
        'Bulk approve failed',
        expect.any(Error),
      );
    });
  });

  describe('workflow and MCP approvals (#7340)', () => {
    const gate = {
      actionDetails: null,
      actionSummary: 'Continue Weekly posts with the output waiting',
      actionTitle: 'Continue Weekly posts with the output waiting',
      approvalId: null,
      batchCount: null,
      question: null,
      brandId: 'brand-1',
      brandLabel: 'Acme',
      brandLogoUrl: null,
      estimatedCredits: null,
      executionId: 'exec-1',
      expiresAt: null,
      id: 'workflow_review_gate:exec-1:gate-1',
      isResolvable: true,
      kind: 'workflow_review_gate',
      nodeId: 'gate-1',
      preview: { caption: null, mediaUrl: null },
      reasons: [],
      requestedAt: '2026-10-01T00:00:00.000Z',
      requestedByLabel: null,
      source: 'workflow',
      sourceLabel: 'Weekly posts',
      status: 'pending',
      toolName: null,
      workflowId: 'wf-1',
    };

    it('shows pending approvals even when no Turbo run is waiting', () => {
      mocks.approvals.items = [gate] as never;
      mockReviewQueries({ turboRunList: [] });

      render(<ReviewQueueContent />);

      expect(screen.getByTestId('review-inbox-approvals')).toBeInTheDocument();
      expect(
        screen.getByText('Continue Weekly posts with the output waiting'),
      ).toBeInTheDocument();
      expect(
        screen.queryByText('No review work waiting'),
      ).not.toBeInTheDocument();
    });

    it('shows an empty state when the source filter matches nothing', () => {
      mocks.approvals.sourceFilters = ['mcp_client'] as never;
      mockReviewQueries();

      render(<ReviewQueueContent />);

      expect(
        screen.getByText('Nothing from these sources'),
      ).toBeInTheDocument();
      expect(screen.queryByText('Review Grid')).not.toBeInTheDocument();
    });

    it('waits for approvals before calling an empty queue empty', () => {
      mocks.approvals.isLoading = true;
      mockReviewQueries({ turboRunList: [] });

      render(<ReviewQueueContent />);

      expect(screen.getByText('Loading…')).toBeInTheDocument();
      expect(
        screen.queryByText('No review work waiting'),
      ).not.toBeInTheDocument();
    });

    it('surfaces an approvals load failure instead of an empty queue', () => {
      mocks.approvals.error = new Error('inbox down') as never;
      mockReviewQueries({ turboRunList: [] });

      render(<ReviewQueueContent />);

      expect(
        screen.getByText('Unable to load workflow and MCP approvals'),
      ).toBeInTheDocument();
      expect(
        screen.queryByText('No review work waiting'),
      ).not.toBeInTheDocument();
    });

    it('hides the agent drafts when the source filter leaves agents out', () => {
      mocks.approvals.items = [gate] as never;
      mocks.approvals.sourceFilters = ['workflow'] as never;
      mockReviewQueries();

      render(<ReviewQueueContent />);

      expect(screen.getByTestId('review-inbox-approvals')).toBeInTheDocument();
      expect(screen.queryByText('Review Grid')).not.toBeInTheDocument();
    });
  });
});
