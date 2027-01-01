import { PostsLayoutContext } from '@contexts/posts/posts-layout-context';
import {
  BreadcrumbLeafProvider,
  useBreadcrumbLeaf,
} from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@genfeedai/contexts/ui/context-sidebar-context';
import {
  ReviewDecision,
  TurboRunItemStatus,
  TurboRunStatus,
} from '@genfeedai/contracts';
import type {
  IReviewInboxItem,
  ITurboRunItem,
  ITurboRunSummary,
} from '@genfeedai/contracts/interfaces';
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, useMemo, useState, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';

const fixture = vi.hoisted(() => ({
  brands: [] as Record<string, unknown>[],
  confirm: vi.fn(),
  draftContext: vi.fn(),
  inbox: {
    answerQuestion: vi.fn(),
    decide: vi.fn(),
    decideMany: vi.fn(),
    getApprovalHistory: vi.fn(),
    getPendingItems: vi.fn(),
  },
  notify: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
  posts: { findOne: vi.fn() },
  scope: {} as Record<string, unknown>,
  startRewrite: vi.fn(),
  turbo: {
    assignItem: vi.fn(),
    cancelTurboRun: vi.fn(),
    getTurboRun: vi.fn(),
    getTurboRuns: vi.fn(),
    itemAction: vi.fn(),
    unassignItem: vi.fn(),
  },
}));

function subscribeToAddress(listener: () => void) {
  window.addEventListener('popstate', listener);
  window.addEventListener('test:address', listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener('test:address', listener);
  };
}

// The App Router follows native pushState and replaceState calls.
vi.mock('next/navigation', () => ({
  usePathname: () =>
    useSyncExternalStore(subscribeToAddress, () => window.location.pathname),
  useSearchParams: () => {
    const search = useSyncExternalStore(
      subscribeToAddress,
      () => window.location.search,
    );
    return useMemo(() => new URLSearchParams(search), [search]);
  },
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  const translators = new Map<
    string,
    ReturnType<typeof translateFromCatalog>
  >();
  return {
    useTranslations: (namespace: string) => {
      const known = translators.get(namespace);
      if (known) return known;
      const created = translateFromCatalog(namespace);
      translators.set(namespace, created);
      return created;
    },
  };
});
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getService,
}));
const getService = async () => ({
  ...fixture.inbox,
  ...fixture.posts,
  ...fixture.turbo,
});
vi.mock(
  '@hooks/navigation/use-collection-scope/use-collection-scope',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@hooks/navigation/use-collection-scope/use-collection-scope')
    >()),
    useCollectionScope: () => fixture.scope,
  }),
);
vi.mock(
  '@helpers/formatting/timezone/timezone.helper',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@helpers/formatting/timezone/timezone.helper')
    >()),
    getBrowserTimezone: () => 'UTC',
  }),
);
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/main${path}` }),
}));
vi.mock('@hooks/navigation/use-settings-href/use-settings-href', () => ({
  useSettingsModalHref: () => (page: string) => `?settings=${page}`,
}));
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: 'brand-1', brands: fixture.brands }),
}));
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm: fixture.confirm }) }),
);
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => fixture.notify },
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));
vi.mock('@genfeedai/agent', () => ({
  useAgentDraftContext: fixture.draftContext,
}));
vi.mock('@/hooks/data/billing/use-topbar-balances/use-topbar-balances', () => ({
  useTopbarBalances: () => ({ genfeedBalance: 1000 }),
}));
vi.mock('@/hooks/data/billing/use-usage-cost-text/use-usage-cost-text', () => ({
  useUsageCostText: () => () => null,
}));
vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useIsAppAvailable: () => true,
}));
vi.mock('@/components/brand-rules/BrandRuleProposals', () => ({
  default: () => null,
}));
vi.mock('@/features/posts/detail/PostDetailPanel', () => ({
  default: ({ postId }: { postId: string | null }) =>
    postId ? <div>Scheduling {postId}</div> : null,
}));
vi.mock('@/features/posts/detail/components/PostDetailThreadPreview', () => ({
  default: ({
    preview,
    replies,
  }: {
    preview: {
      credential: { externalHandle?: string; externalName?: string };
      presentation?: string;
      release: { baseContent: string };
      target: { platform: string };
    };
    replies: { caption: string; id: string }[];
  }) => (
    <div
      data-preview={`${preview.target.platform} ${preview.credential.externalHandle ?? preview.credential.externalName}`}
      data-presentation={preview.presentation}
      data-testid="post-preview"
    >
      {preview.release.baseContent}
      {replies.map((reply) => (
        <p key={reply.id}>{reply.caption}</p>
      ))}
    </div>
  ),
}));
vi.mock('@/components/previews/TargetPreview', () => ({
  default: ({ release }: { release: { media: { url: string }[] } }) => (
    <div data-testid="post-media">{release.media[0]?.url}</div>
  ),
}));
vi.mock('@ui/display/video-player/VideoPlayer', () => ({
  default: ({ src }: { src: string }) => <div>Video {src}</div>,
}));
vi.mock('./components/ReviewAssignmentPanel', () => ({
  default: ({
    item,
    onAssign,
  }: {
    item: { id: string };
    onAssign: (itemId: string, assigneeId: string) => void;
  }) => (
    <button onClick={() => onAssign(item.id, 'user-2')} type="button">
      Assign
    </button>
  ),
}));
vi.mock('./useTurboRewriteJob', () => ({
  useTurboRewriteJob: ({ turboRunId }: { turboRunId: string | null }) => ({
    isRewriteStarting: false,
    rewriteProgress: null,
    rewritingIds: new Set<string>(),
    startRewrite: (itemIds: string[]) =>
      fixture.startRewrite(turboRunId, itemIds),
  }),
}));

import ReviewQueueContent from './review-queue-content';
import { UNDO_WINDOW_MS } from './useHeldDecision';

const BASE = '/acme/main/publishing/approvals';

function draft(id: string, overrides: Partial<ITurboRunItem> = {}) {
  return {
    caption: `Caption of ${id}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    format: 'image',
    id,
    platform: 'twitter',
    scheduledDate: '2027-01-04T09:00:00.000Z',
    status: TurboRunItemStatus.COMPLETED,
    turboRunId: '',
    ...overrides,
  } as ITurboRunItem;
}

function run(id: string, items: ITurboRunItem[]): ITurboRunSummary {
  return {
    brandId: 'brand-1',
    id,
    items,
    status: TurboRunStatus.COMPLETED,
    totalCount: items.length,
  } as ITurboRunSummary;
}

function request(overrides: Partial<IReviewInboxItem> = {}) {
  return {
    actionDetails: null,
    actionSummary: 'Publish post',
    actionTitle: 'Publish post',
    batchCount: null,
    brandLabel: 'Main',
    brandLogoUrl: null,
    estimatedCredits: null,
    id: 'mcp_approval:apr-1',
    isResolvable: true,
    kind: 'mcp_approval',
    preview: { caption: 'Hello from the client', mediaUrl: null },
    question: null,
    reasons: [],
    requestedAt: '2026-10-01T00:00:00.000Z',
    requestedByLabel: 'Dana',
    source: 'mcp_client',
    sourceLabel: 'publish_post',
    ...overrides,
  } as IReviewInboxItem;
}

/** The batches the server holds; `itemAction` decides on them. */
let serverRuns: ITurboRunSummary[] = [];

function PublishingLayout({ children }: { children: ReactNode }) {
  const [leading, setLeadingNode] = useState<ReactNode>(null);
  const [filters, setFiltersNode] = useState<ReactNode>(null);
  const [views, setViewToggleNode] = useState<ReactNode>(null);
  const value = useMemo(
    () => ({
      setFiltersNode,
      setIsRefreshing: () => undefined,
      setLeadingNode,
      setOverflowNode: () => undefined,
      setRefresh: () => undefined,
      setScheduleActionsNode: () => undefined,
      setViewToggleNode,
    }),
    [],
  );
  return (
    <PostsLayoutContext.Provider value={value}>
      {leading}
      {filters}
      {views}
      {children}
    </PostsLayoutContext.Provider>
  );
}

/** What the shell shows as the page's title. */
function PageTitle() {
  return <div data-testid="page-title" title={useBreadcrumbLeaf()?.label} />;
}

function openPage(path = '') {
  window.history.replaceState(null, '', `${BASE}${path}`);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ContextSidebarProvider>
        <BreadcrumbLeafProvider>
          <PageTitle />
          <PublishingLayout>
            <ReviewQueueContent />
          </PublishingLayout>
        </BreadcrumbLeafProvider>
        <ContextSidebarOutlet testId="details" />
      </ContextSidebarProvider>
    </QueryClientProvider>,
  );
}

function account(platform: string, overrides: Record<string, unknown> = {}) {
  return {
    externalHandle: `${platform}-handle`,
    id: `account-${platform}`,
    isConnected: true,
    platform,
    ...overrides,
  };
}

const address = () => window.location.pathname + window.location.search;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const tap = (name: string | RegExp) => userEvent.click(button(name));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Lets the time to undo run out, so the decision is sent. */
const letUndoEnd = () => pass(UNDO_WINDOW_MS);
const actions = () => fixture.turbo.itemAction.mock.calls;

describe('Approvals page', () => {
  const nativePush = window.history.pushState;
  const nativeReplace = window.history.replaceState;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime('2027-01-02T10:00:00.000Z');
    for (const [name, native] of [
      ['pushState', nativePush],
      ['replaceState', nativeReplace],
    ] as const) {
      window.history[name] = (...args) => {
        native.apply(window.history, args);
        window.dispatchEvent(new Event('test:address'));
      };
    }
    fixture.brands = [
      {
        credentials: [account('twitter'), account('linkedin')],
        id: 'brand-1',
      },
    ];
    fixture.scope = {
      brandId: 'brand-1',
      isReady: true,
      organizationId: 'org-1',
      pageScope: 'brand',
    };
    serverRuns = [
      run('run-a', [draft('a1'), draft('a2')]),
      run('run-b', [draft('b1')]),
    ];
    fixture.inbox.getPendingItems.mockResolvedValue([]);
    fixture.inbox.getApprovalHistory.mockResolvedValue([]);
    fixture.posts.findOne.mockRejectedValue(new Error('no post'));
    fixture.startRewrite.mockResolvedValue(true);
    fixture.turbo.getTurboRuns.mockImplementation(async () => serverRuns);
    fixture.turbo.getTurboRun.mockImplementation(async (id: string) => {
      const found = serverRuns.find((candidate) => candidate.id === id);
      if (!found) throw new Error('not found');
      return found;
    });
    fixture.turbo.itemAction.mockImplementation(
      async (
        id: string,
        { action, itemIds }: { action: string; itemIds: string[] },
      ) => {
        const decision = {
          approve: ReviewDecision.APPROVED,
          reject: ReviewDecision.REJECTED,
          request_changes: ReviewDecision.REQUEST_CHANGES,
        }[action];
        serverRuns = serverRuns.map((candidate) =>
          candidate.id === id
            ? {
                ...candidate,
                items: candidate.items.map((item) =>
                  itemIds.includes(item.id)
                    ? { ...item, reviewDecision: decision }
                    : item,
                ),
              }
            : candidate,
        );
        return serverRuns.find((candidate) => candidate.id === id);
      },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    window.history.pushState = nativePush;
    window.history.replaceState = nativeReplace;
  });

  describe('one by one', () => {
    it('opens the first waiting piece in full, out of every batch', async () => {
      openPage();

      expect(await screen.findByText('Caption of a1')).toBeVisible();
      expect(screen.queryByText('Caption of a2')).toBeNull();
      expect(screen.getByText('1 of 3')).toBeVisible();
      expect(fixture.turbo.getTurboRuns).toHaveBeenCalledWith({
        brandId: 'brand-1',
        limit: 100,
        needsReview: true,
      });
      expect(address()).toBe(BASE);
      // The agent beside the page talks about the same piece.
      expect(fixture.draftContext).toHaveBeenLastCalledWith(
        expect.objectContaining({ body: 'Caption of a1', isEnabled: true }),
      );
    });

    it('walks through the batches with Next and Previous', async () => {
      openPage('/run-a/a2');
      await screen.findByText('Caption of a2');

      await tap('Next');
      expect(await screen.findByText('Caption of b1')).toBeVisible();
      expect(address()).toBe(`${BASE}/run-b/b1`);
      expect(button('Next')).toBeDisabled();

      await tap('Previous');
      expect(await screen.findByText('Caption of a2')).toBeVisible();
    });

    it('shows an article to read, whole, under its own title', async () => {
      const ending = 'The very last line of the article.';
      serverRuns = [
        run('run-a', [
          draft('a1', {
            caption: `<p>${'Long body. '.repeat(80)}</p><h2>Part two</h2><p>${ending}</p>`,
            format: 'article',
            platform: 'website',
            postId: 'post-1',
          }),
        ]),
      ];
      fixture.posts.findOne.mockResolvedValue({
        children: [],
        description: serverRuns[0]?.items[0]?.caption,
        id: 'post-1',
        label: 'How to post every day',
        platform: 'website',
      });
      openPage();

      expect(
        await screen.findByRole('heading', { name: 'How to post every day' }),
      ).toBeVisible();
      expect(screen.getByRole('heading', { name: 'Part two' })).toBeVisible();
      expect(screen.getByText(ending)).toBeVisible();
      expect(screen.queryByTestId('post-preview')).toBeNull();
    });

    it('shows a post with its whole thread as it stands now', async () => {
      serverRuns = [run('run-a', [draft('a1', { postId: 'post-1' })])];
      fixture.posts.findOne.mockResolvedValue({
        children: [
          { description: 'Third', id: 'c2', order: 2 },
          { description: 'Second', id: 'c1', order: 1 },
        ],
        description: '<p>Edited since</p>',
        id: 'post-1',
        platform: 'twitter',
      });
      openPage();

      await waitFor(() =>
        expect(screen.getByTestId('post-preview')).toHaveTextContent(
          'Edited sinceSecondThird',
        ),
      );
    });

    it('refuses with one tap on a reason and moves to the next piece', async () => {
      openPage();
      await screen.findByText('Caption of a1');

      await tap('Refuse');
      expect(fixture.turbo.itemAction).not.toHaveBeenCalled();
      await tap('Not my voice');
      await letUndoEnd();

      expect(fixture.turbo.itemAction).toHaveBeenCalledWith('run-a', {
        action: 'reject',
        feedback: undefined,
        itemIds: ['a1'],
        rejectionReason: 'off_voice',
      });
      expect(await screen.findByText('Caption of a2')).toBeVisible();
      expect(screen.getByText('1 of 2')).toBeVisible();
      // The next piece starts at the decision, not at "Why?".
      expect(button('Refuse')).toBeVisible();
      expect(address()).toBe(`${BASE}/run-a/a2`);
    });

    it('asks for words when no reason fits', async () => {
      openPage();
      await screen.findByText('Caption of a1');

      await tap('Refuse');
      await tap('Something else');
      expect(button('Refuse')).toBeDisabled();
      await userEvent.type(
        screen.getByRole('textbox', { name: 'What is wrong with it?' }),
        'Too long',
      );
      await tap('Refuse');
      await letUndoEnd();

      expect(fixture.turbo.itemAction).toHaveBeenCalledWith('run-a', {
        action: 'reject',
        feedback: 'Too long',
        itemIds: ['a1'],
        rejectionReason: 'other',
      });
    });

    it('sends a piece back with what should change', async () => {
      openPage();
      await screen.findByText('Caption of a1');

      await tap('Request changes');
      await userEvent.type(
        screen.getByRole('textbox', { name: 'What should change?' }),
        'Shorter hook',
      );
      await tap('Send');
      await letUndoEnd();

      expect(fixture.turbo.itemAction).toHaveBeenCalledWith('run-a', {
        action: 'request_changes',
        feedback: 'Shorter hook',
        itemIds: ['a1'],
      });
      expect(await screen.findByText('Caption of a2')).toBeVisible();
    });

    it('approves a dated article without a stop, and asks for a missing date', async () => {
      serverRuns = [
        run('run-a', [
          draft('a1', { format: 'article', postId: 'post-1' }),
          draft('a2', {
            format: 'article',
            postId: 'post-2',
            scheduledDate: undefined,
          }),
        ]),
      ];
      openPage();
      await screen.findByText('Caption of a1');

      await tap('Approve');
      expect(await screen.findByText('Caption of a2')).toBeVisible();
      await letUndoEnd();
      expect(screen.queryByText(/^Scheduling/)).toBeNull();

      await tap('Approve');
      expect(await screen.findByText('Scheduling post-2')).toBeVisible();
      expect(screen.getByText('You are all caught up')).toBeVisible();
    });

    it('puts a piece back and offers to open it when its decision is not saved', async () => {
      fixture.turbo.itemAction.mockRejectedValue(new Error('offline'));
      openPage();
      await screen.findByText('Caption of a1');

      await tap('Approve');
      expect(await screen.findByText('1 of 2')).toBeVisible();
      await letUndoEnd();

      expect(await screen.findByText('2 of 3')).toBeVisible();
      const [, options] = fixture.notify.error.mock.calls[0];
      expect(options.actionLabel).toBe('Open it');
      act(() => options.onAction());
      expect(await screen.findByText('Caption of a1')).toBeVisible();
      expect(button(/^Approve/)).toBeEnabled();
    });

    it('keeps the open piece when newer work arrives above it', async () => {
      openPage();
      await screen.findByText('Caption of a1');

      serverRuns = [run('run-new', [draft('new')]), ...serverRuns];
      act(() => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });

      expect(await screen.findByText('2 of 4')).toBeVisible();
      expect(screen.getByText('Caption of a1')).toBeVisible();
      focusManager.setFocused(undefined);
    });

    it('assigns the open draft from its details', async () => {
      fixture.turbo.assignItem.mockImplementation(async () => serverRuns[0]);
      openPage();
      await screen.findByText('Caption of a1');

      await userEvent.click(
        within(screen.getByTestId('details')).getByRole('button', {
          name: 'Assign',
        }),
      );

      expect(fixture.turbo.assignItem).toHaveBeenCalledWith(
        'run-a',
        'a1',
        'user-2',
      );
    });
  });

  describe('undo', () => {
    it('never tells the server about an approval that was undone', async () => {
      openPage();
      await screen.findByText('Caption of a1');

      await tap('Approve');
      expect(await screen.findByText('Caption of a2')).toBeVisible();
      expect(screen.getByText('Approved.')).toBeVisible();
      await pass(UNDO_WINDOW_MS - 1_000);
      await tap('Undo');

      expect(await screen.findByText('Caption of a1')).toBeVisible();
      expect(screen.getByText('1 of 3')).toBeVisible();
      await pass(UNDO_WINDOW_MS * 10);
      expect(actions()).toEqual([]);
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    });

    it('never calls the piece just decided missing while the address catches up', async () => {
      openPage('/run-a/a1');
      await screen.findByText('Caption of a1');
      // The router applies a new address a moment after the page has moved on.
      const applyAddress = window.history.replaceState;
      let catchUp = () => undefined as void;
      window.history.replaceState = (...args) => {
        catchUp = () => applyAddress.apply(window.history, args);
      };

      await tap('Approve');

      expect(await screen.findByText('Caption of a2')).toBeVisible();
      expect(address()).toBe(`${BASE}/run-a/a1`);
      expect(screen.queryByText(/already resolved/)).toBeNull();
      act(() => catchUp());
      expect(address()).toBe(`${BASE}/run-a/a2`);
      expect(screen.getByText('Caption of a2')).toBeVisible();
    });

    it('stays undone when the page is left right after', async () => {
      const page = openPage();
      await screen.findByText('Caption of a1');
      await tap('Approve');
      await tap('Undo');

      page.unmount();
      await pass(UNDO_WINDOW_MS);

      expect(actions()).toEqual([]);
    });

    it('sends one approval, for one piece, on a double press', async () => {
      openPage();
      await screen.findByText('Caption of a1');

      await userEvent.dblClick(button('Approve'));
      await userEvent.click(button('Approve'));
      expect(screen.getByText('1 of 2')).toBeVisible();
      await letUndoEnd();
      await letUndoEnd();

      expect(actions()).toEqual([
        ['run-a', { action: 'approve', itemIds: ['a1'] }],
      ]);
      expect(screen.getByText('Caption of a2')).toBeVisible();
    });

    it('sends the waiting decision once the next one is taken, and undoes only the last', async () => {
      openPage();
      await screen.findByText('Caption of a1');
      await tap('Approve');
      await pass(1_000);
      await tap('Approve');

      expect(actions()).toEqual([
        ['run-a', { action: 'approve', itemIds: ['a1'] }],
      ]);
      await tap('Undo');
      await letUndoEnd();
      expect(await screen.findByText('Caption of a2')).toBeVisible();
      expect(actions()).toHaveLength(1);
    });

    it.each([
      [
        'the page is left',
        (page: ReturnType<typeof openPage>) => page.unmount(),
      ],
      [
        'a phone hides the page',
        () => {
          vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(
            'hidden',
          );
          document.dispatchEvent(new Event('visibilitychange'));
        },
      ],
    ])('sends a waiting approval once when %s', async (_name, leave) => {
      const page = openPage();
      await screen.findByText('Caption of a1');
      await tap('Approve');

      await act(async () => leave(page));
      vi.restoreAllMocks();
      await letUndoEnd();

      expect(actions()).toEqual([
        ['run-a', { action: 'approve', itemIds: ['a1'] }],
      ]);
    });

    it('takes back a refused request before it is decided', async () => {
      fixture.inbox.getPendingItems.mockResolvedValue([request()]);
      openPage();
      await screen.findByRole('heading', { name: 'Publish post' });

      await tap('Refuse');
      await tap('Undo');
      await letUndoEnd();

      expect(
        screen.getByRole('heading', { name: 'Publish post' }),
      ).toBeVisible();
      expect(fixture.inbox.decide).not.toHaveBeenCalled();
    });
  });

  describe('late pieces', () => {
    const LATE = '2026-12-30T09:15:00.000Z';
    const NEW_DATE = 'Approve for Jan 3, 09:15 AM';

    beforeEach(() => {
      serverRuns = [
        run('run-a', [draft('a1', { scheduledDate: LATE }), draft('a2')]),
      ];
    });

    it('marks a late piece and approves it only with a new date', async () => {
      openPage();
      await screen.findByText('Caption of a1');
      expect(screen.getByText('Late')).toBeVisible();

      await userEvent.dblClick(button('Choose a time'));
      await userEvent.click(button(NEW_DATE));
      expect(
        screen.getByText(/Its time has passed. When should it go out/),
      ).toBeVisible();
      await letUndoEnd();
      expect(actions()).toEqual([]);

      await tap(NEW_DATE);
      expect(await screen.findByText('Caption of a2')).toBeVisible();
      expect(screen.queryByText('Late')).toBeNull();
      await letUndoEnd();
      expect(actions()).toEqual([
        [
          'run-a',
          {
            action: 'approve',
            itemIds: ['a1'],
            // The same hour, the next time it comes round.
            scheduledDate: '2027-01-03T09:15:00.000Z',
          },
        ],
      ]);
    });

    it('notices a piece that came due while it was being read', async () => {
      serverRuns = [
        run('run-a', [draft('a1', { scheduledDate: '2027-01-02T10:05:00Z' })]),
      ];
      openPage();
      await screen.findByText('Caption of a1');
      expect(screen.queryByText('Late')).toBeNull();
      vi.setSystemTime('2027-01-02T10:06:00.000Z');

      await tap('Approve');

      expect(screen.getByText(/Its time has passed/)).toBeVisible();
    });

    it('goes by the date the post was moved to', async () => {
      serverRuns = [
        run('run-a', [draft('a1', { postId: 'post-1', scheduledDate: LATE })]),
      ];
      fixture.posts.findOne.mockResolvedValue({
        children: [],
        description: 'Moved',
        id: 'post-1',
        platform: 'twitter',
        scheduledDate: '2027-01-09T09:00:00.000Z',
      });
      openPage();
      await waitFor(() =>
        expect(screen.getByTestId('post-preview')).toHaveTextContent('Moved'),
      );
      expect(screen.queryByText('Late')).toBeNull();

      await tap('Approve for Jan 9, 09:00 AM');
      await letUndoEnd();

      expect(actions()).toEqual([
        [
          'run-a',
          {
            action: 'approve',
            credentialIds: ['account-twitter'],
            itemIds: ['a1'],
            scheduledDate: '2027-01-09T09:00:00.000Z',
          },
        ],
      ]);
    });

    it('leaves late pieces selected when a selection is approved', async () => {
      openPage('?view=all');
      await screen.findByText('Caption of a1');
      for (const name of ['a1', 'a2']) {
        await userEvent.click(
          screen.getByRole('checkbox', { name: `Select Caption of ${name}` }),
        );
      }

      await tap('Approve');
      await letUndoEnd();

      expect(actions()).toEqual([
        ['run-a', { action: 'approve', itemIds: ['a2'] }],
      ]);
      expect(fixture.notify.warning).toHaveBeenCalledWith(
        '1 piece needs an account or a time. Open it to choose.',
      );
      expect(
        screen.getByRole('checkbox', { name: 'Select Caption of a1' }),
      ).toBeChecked();
    });
  });

  describe('accounts and time', () => {
    const TIME = '2027-01-04T09:00:00.000Z';
    const APPROVE = 'Approve for Jan 4, 09:00 AM';
    const pick = (name: string) =>
      userEvent.click(
        within(screen.getByRole('group', { name: 'Accounts' })).getByRole(
          'button',
          { name },
        ),
      );
    const X = '@twitter-handle, X';
    const LINKEDIN = '@linkedin-handle, LinkedIn';
    const previews = () =>
      screen
        .getAllByTestId('post-preview')
        .map((preview) => preview.getAttribute('data-preview'));
    const details = () => within(screen.getByTestId('details'));
    const show = (...items: ITurboRunItem[]) => {
      serverRuns = [run('run-a', items)];
      return openPage();
    };

    it('holds back a draft without a network until an account is picked', async () => {
      show(draft('a1', { platform: undefined, postId: 'post-1' }));
      await screen.findByText('Caption of a1');

      expect(previews()).toEqual(['social No account yet']);
      expect(button('Choose an account')).toBeDisabled();
      await userEvent.keyboard('a');
      await letUndoEnd();
      expect(actions()).toEqual([]);

      await pick(LINKEDIN);

      expect(screen.getByText('Goes to LinkedIn')).toBeVisible();
      expect(previews()).toEqual(['linkedin linkedin-handle']);
      expect(details().getByText('@linkedin-handle')).toBeVisible();
      expect(button(APPROVE)).toBeEnabled();
    });

    it('schedules one post for each picked account and shows each', async () => {
      show(draft('a1', { postId: 'post-1' }));
      await screen.findByText('Caption of a1');
      // The brand's only X account needs no pick.
      expect(screen.getByText('Goes to X')).toBeVisible();

      await pick(LINKEDIN);
      expect(previews()).toEqual([
        'twitter twitter-handle',
        'linkedin linkedin-handle',
      ]);
      await tap(APPROVE);
      expect(screen.getByText('Approved for Jan 4, 09:00 AM.')).toBeVisible();
      await letUndoEnd();

      expect(actions()).toEqual([
        [
          'run-a',
          {
            action: 'approve',
            credentialIds: ['account-twitter', 'account-linkedin'],
            itemIds: ['a1'],
            scheduledDate: TIME,
          },
        ],
      ]);
    });

    it('keeps the picks after an undo and between pieces', async () => {
      show(
        draft('a1', { postId: 'post-1' }),
        draft('a2', { postId: 'post-2' }),
      );
      await screen.findByText('Caption of a1');
      await pick(LINKEDIN);
      await pick(X);
      await tap('Next');
      await screen.findByText('Caption of a2');
      expect(screen.getByText('Goes to X')).toBeVisible();

      await tap('Previous');
      expect(await screen.findByText('Goes to LinkedIn')).toBeVisible();
      await tap(APPROVE);
      await tap('Undo');
      expect(await screen.findByText('Goes to LinkedIn')).toBeVisible();
    });

    it('asks which account when the network has several', async () => {
      fixture.brands = [
        {
          credentials: [
            account('twitter'),
            account('twitter', { externalHandle: 'second', id: 'account-2' }),
          ],
          id: 'brand-1',
        },
      ];
      show(draft('a1', { postId: 'post-1' }));
      await screen.findByText('Caption of a1');
      expect(button('Choose an account')).toBeDisabled();

      await pick(X);
      await pick('@second, X');
      expect(
        screen.getByText('Goes to X @twitter-handle, X @second'),
      ).toBeVisible();
    });

    it('offers to connect the network a draft was written for', async () => {
      show(draft('a1', { platform: 'facebook', postId: 'post-1' }));
      await screen.findByText('Caption of a1');

      expect(
        screen.getByText('No Facebook account is connected yet'),
      ).toBeVisible();
      expect(
        screen.getByRole('link', { name: 'Connect Facebook' }),
      ).toHaveAttribute('href', '?settings=brand/accounts');
      expect(previews()).toEqual(['facebook No account yet']);
      expect(button('Choose an account')).toBeDisabled();
    });

    it('never offers an account that cannot take a post', async () => {
      fixture.brands = [
        {
          credentials: [
            account('twitter', { isConnected: false }),
            account('google_ads'),
            account('instagram', { needsAccountSelection: true }),
          ],
          id: 'brand-1',
        },
        { credentials: [account('linkedin')], id: 'brand-2' },
      ];
      show(
        draft('a1', { postCredentialId: 'account-twitter', postId: 'post-1' }),
      );
      await screen.findByText('Caption of a1');

      expect(screen.queryByRole('group', { name: 'Accounts' })).toBeNull();
      expect(screen.getByRole('link', { name: 'Connect X' })).toBeVisible();
    });

    it('approves the creative of an ad without an account or a time', async () => {
      show(
        draft('a1', {
          isAdDraft: true,
          platform: 'meta',
          postId: 'post-1',
          scheduledDate: undefined,
        }),
      );
      await screen.findByText('Caption of a1');
      expect(screen.queryByRole('group', { name: 'Accounts' })).toBeNull();

      await tap('Approve');
      await letUndoEnd();

      expect(actions()).toEqual([
        ['run-a', { action: 'approve', itemIds: ['a1'] }],
      ]);
    });

    it('asks when a draft without a time goes out', async () => {
      show(draft('a1', { postId: 'post-1', scheduledDate: undefined }));
      await screen.findByText('Caption of a1');

      await tap('Choose a time');

      expect(
        screen.getByText(/^When should it go out\?/, { selector: 'legend' }),
      ).toBeVisible();
      expect(button('Approve')).toBeDisabled();
      expect(actions()).toEqual([]);
    });

    it('puts the picture beside its text, date and decision, once for every account', async () => {
      show(draft('a1', { mediaUrl: 'https://cdn/a1.png', postId: 'post-1' }));
      await screen.findByText('Caption of a1');
      await pick(LINKEDIN);

      expect(screen.getByTestId('post-media')).toHaveTextContent(
        'https://cdn/a1.png',
      );
      expect(
        screen
          .getAllByTestId('post-preview')
          .map((preview) => preview.dataset.presentation),
      ).toEqual(['text', 'text']);
      expect(
        within(screen.getByTestId('review-decision-bar')).getByText('Goes out'),
      ).toBeVisible();
      expect(details().queryByText('Goes out')).toBeNull();
    });

    it('keeps the whole post in one card, and the date in the details, on a phone', async () => {
      vi.stubGlobal('matchMedia', (media: string) => ({
        addEventListener: () => undefined,
        matches: media === '(max-width: 767px)',
        media,
        removeEventListener: () => undefined,
      }));
      show(draft('a1', { mediaUrl: 'https://cdn/a1.png', postId: 'post-1' }));
      await screen.findByText('Caption of a1');

      expect(screen.queryByTestId('post-media')).toBeNull();
      expect(screen.getByTestId('post-preview')).not.toHaveAttribute(
        'data-presentation',
      );
      expect(
        within(screen.getByTestId('review-decision-bar')).queryByText(
          'Goes out',
        ),
      ).toBeNull();
      expect(details().getByText('Goes out')).toBeVisible();
      vi.unstubAllGlobals();
    });

    it('shows where a decided draft went, without a picker', async () => {
      serverRuns = [
        run('run-a', [
          draft('a1', {
            postCredentialId: 'account-linkedin',
            postId: 'post-1',
            postPlatform: 'linkedin',
            reviewDecision: ReviewDecision.APPROVED,
          }),
        ]),
      ];
      openPage('/run-a/a1');

      expect(await screen.findByText('Goes to LinkedIn')).toBeVisible();
      expect(screen.queryByRole('group', { name: 'Accounts' })).toBeNull();
    });

    it('approves a selection as each draft stands and leaves the rest', async () => {
      const ready = {
        postCredentialId: 'account-twitter',
        postPlatform: 'twitter',
        postScheduledDate: TIME,
      };
      serverRuns = [
        run('run-a', [
          draft('a1', { ...ready, postId: 'post-1' }),
          draft('a2', { ...ready, postId: 'post-2' }),
          draft('a3', { platform: 'linkedin', postId: 'post-3' }),
          draft('a4', { platform: undefined, postId: 'post-4' }),
        ]),
      ];
      openPage('?view=all');
      await screen.findByText('Caption of a1');
      await userEvent.click(
        screen.getByRole('checkbox', { name: 'Select Caption of a1' }),
      );
      await tap('Select all 4');

      await tap('Approve');
      await letUndoEnd();

      await waitFor(() =>
        expect(actions()).toEqual([
          ['run-a', { action: 'approve', itemIds: ['a1', 'a2'] }],
          [
            'run-a',
            {
              action: 'approve',
              credentialIds: ['account-linkedin'],
              itemIds: ['a3'],
              scheduledDate: TIME,
            },
          ],
        ]),
      );
      expect(fixture.notify.warning).toHaveBeenCalledWith(
        '1 piece needs an account or a time. Open it to choose.',
      );
      expect(
        screen.getByRole('checkbox', { name: 'Select Caption of a4' }),
      ).toBeChecked();
    });

    it('shows only what is recorded in the details', async () => {
      show(draft('a1', { postId: 'post-1' }));
      await screen.findByText('Caption of a1');

      expect(details().getByText('No decisions yet')).toBeVisible();
      for (const name of ['Publish approval', 'Publish outcome']) {
        expect(details().queryByRole('heading', { name })).toBeNull();
      }
      expect(details().queryByText(/Not recorded|policy/i)).toBeNull();
    });
  });

  describe('keys', () => {
    it('approves, refuses, moves and undoes', async () => {
      openPage();
      await screen.findByText('Caption of a1');

      await userEvent.keyboard('j');
      expect(await screen.findByText('Caption of a2')).toBeVisible();
      await userEvent.keyboard('k');
      expect(await screen.findByText('Caption of a1')).toBeVisible();

      await userEvent.keyboard('a');
      expect(await screen.findByText('Caption of a2')).toBeVisible();
      await userEvent.keyboard('u');
      expect(await screen.findByText('Caption of a1')).toBeVisible();

      await pass(1_000);
      await userEvent.keyboard('r');
      expect(screen.getByText('Why?')).toBeVisible();
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByText('Why?')).toBeNull();
      await userEvent.keyboard('r2');
      expect(await screen.findByText('Caption of a2')).toBeVisible();
      await letUndoEnd();

      expect(actions()).toEqual([
        [
          'run-a',
          { action: 'reject', itemIds: ['a1'], rejectionReason: 'weak_idea' },
        ],
      ]);
    });

    it('decides one piece however long the key is held', async () => {
      openPage();
      await screen.findByText('Caption of a1');

      await userEvent.keyboard('{a>40/}');
      await pass(1_000);
      fireEvent.keyDown(document.body, { key: 'a', repeat: true });
      await letUndoEnd();

      expect(actions()).toHaveLength(1);
      expect(screen.getByText('Caption of a2')).toBeVisible();
    });

    it('leaves typing and browser shortcuts alone', async () => {
      openPage();
      await screen.findByText('Caption of a1');

      await userEvent.keyboard('{Meta>}a{/Meta}{Control>}r{/Control}');
      expect(screen.queryByText('Why?')).toBeNull();
      await userEvent.type(
        screen.getByRole('textbox', { name: 'Search the review queue' }),
        'a1',
      );
      await letUndoEnd();

      expect(screen.getByText('Caption of a1')).toBeVisible();
      expect(actions()).toEqual([]);
    });
  });

  describe('address', () => {
    it('titles the page with the first line of the draft, without markup', async () => {
      serverRuns = [
        run('run-1', [
          draft('d1', { caption: '<p>First line.</p><p>Second line.</p>' }),
        ]),
      ];
      openPage('/run-1/d1');

      await waitFor(() =>
        expect(screen.getByTestId('page-title')).toHaveAttribute(
          'title',
          'First line.',
        ),
      );
    });

    it('opens a linked draft that is already decided, without a decision', async () => {
      serverRuns = [
        run('run-old', [
          draft('old', { reviewDecision: ReviewDecision.APPROVED }),
        ]),
      ];
      fixture.turbo.getTurboRuns.mockResolvedValue([
        run('run-b', [draft('b1')]),
      ]);
      openPage('/run-old/old');

      expect(await screen.findByText('Caption of old')).toBeVisible();
      expect(
        screen.getByText('This item has already been approved.'),
      ).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
      expect(address()).toBe(`${BASE}/run-old/old`);
    });

    it('says so when the linked piece is gone, and never rewrites the address', async () => {
      openPage('/run-a/deleted');

      expect(await screen.findByText('Caption of a1')).toBeVisible();
      expect(
        screen.getByText(/already resolved, or it is not visible/),
      ).toBeVisible();
      expect(screen.getByText('Caption of b1')).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
      expect(address()).toBe(`${BASE}/run-a/deleted`);
    });

    it('never offers another request in place of the one a link names', async () => {
      fixture.inbox.getPendingItems.mockResolvedValue([
        request({ id: 'mcp_approval:other', actionTitle: 'Other request' }),
      ]);
      openPage('?approval=mcp_approval%3Aelsewhere');

      expect(
        await screen.findByText(/already resolved, or it is not visible/),
      ).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Refuse' })).toBeNull();

      // The queue stays: the reviewer opens the other request on purpose.
      await userEvent.click(screen.getByText('Other request'));
      expect(
        await screen.findByRole('button', { name: 'Approve' }),
      ).toBeVisible();
      expect(address()).toBe(`${BASE}?approval=mcp_approval%3Aother`);
    });

    it.each([
      ['a batch', '/unknown'],
      ['a piece of a batch', '/unknown/unknown'],
    ])('says so when %s in the address does not exist', async (_name, path) => {
      fixture.turbo.getTurboRun.mockRejectedValue({
        errors: [
          { detail: 'Turbo run not found', status: '404', title: 'Not Found' },
        ],
      });
      openPage(path);

      expect(
        await screen.findByText(/already resolved, or it is not visible/),
      ).toBeVisible();
      expect(screen.queryByText('Unable to load the review queue')).toBeNull();
    });

    it('still reports a linked batch that could not be loaded', async () => {
      fixture.turbo.getTurboRun.mockRejectedValue(new Error('offline'));
      openPage('/unknown');

      expect(
        await screen.findByText('Unable to load the review queue'),
      ).toBeVisible();
    });

    it('limits an address that names only a batch to that batch', async () => {
      openPage('/run-b');

      expect(await screen.findByText('Caption of b1')).toBeVisible();
      expect(screen.getByText('1 of 1')).toBeVisible();
      expect(button('Discard batch')).toBeVisible();
    });

    it('opens the request an approval link names', async () => {
      fixture.inbox.getPendingItems.mockResolvedValue([
        request({ id: 'mcp_approval:other', actionTitle: 'Other request' }),
        request(),
      ]);
      openPage('?approval=mcp_approval%3Aapr-1');

      expect(
        await screen.findByRole('heading', { name: 'Publish post' }),
      ).toBeVisible();
      expect(screen.getByText('Hello from the client')).toBeVisible();
    });
  });

  describe('requests', () => {
    it('puts requests before drafts and moves on once one is decided', async () => {
      fixture.inbox.getPendingItems
        .mockResolvedValueOnce([request()])
        .mockResolvedValue([]);
      openPage();
      await screen.findByRole('heading', { name: 'Publish post' });

      await tap('Refuse');
      expect(await screen.findByText('Caption of a1')).toBeVisible();
      await letUndoEnd();

      expect(fixture.inbox.decide).toHaveBeenCalledWith({
        decision: 'reject',
        itemId: 'mcp_approval:apr-1',
      });
      expect(await screen.findByText('Caption of a1')).toBeVisible();
    });

    it('opens a scheduled week to read instead of approving it here', async () => {
      fixture.inbox.getPendingItems.mockResolvedValue([
        request({ batchCount: 7 }),
      ]);
      openPage();

      expect(
        await screen.findByRole('link', { name: 'Review 7' }),
      ).toHaveAttribute('href', '/acme/main/publishing/batches/apr-1');
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    });

    it('offers no decision to someone who may not take it', async () => {
      fixture.inbox.getPendingItems.mockResolvedValue([
        request({ isResolvable: false }),
      ]);
      openPage();

      expect(
        await screen.findByText('Only an admin can decide this'),
      ).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Refuse' })).toBeNull();
    });

    it('answers an agent question in place and moves on', async () => {
      fixture.inbox.getPendingItems
        .mockResolvedValueOnce([
          request({
            id: 'agent_input_request:t1:q1',
            kind: 'agent_input_request',
            preview: { caption: 'Which angle?', mediaUrl: null },
            question: {
              allowFreeText: false,
              isMultiSelect: false,
              maxSelections: null,
              options: [{ description: null, id: 'o1', label: 'Bold' }],
              prompt: 'Which angle?',
              requestId: 'q1',
              threadId: 't1',
            },
            source: 'agent',
          }),
        ])
        .mockResolvedValue([]);
      openPage();
      await screen.findByText('Which angle?');
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();

      await tap('Bold');

      expect(fixture.inbox.answerQuestion).toHaveBeenCalledWith({
        answer: 'Bold',
        optionIds: ['o1'],
        requestId: 'q1',
        threadId: 't1',
      });
      expect(await screen.findByText('Caption of a1')).toBeVisible();
    });
  });

  describe('all', () => {
    const select = (name: string) =>
      userEvent.click(
        screen.getByRole('checkbox', { name: `Select Caption of ${name}` }),
      );

    it('switches to cards, and Back returns to them from a piece', async () => {
      openPage();
      await screen.findByText('Caption of a1');
      await userEvent.click(screen.getByRole('radio', { name: 'All' }));

      expect(await screen.findAllByRole('checkbox')).toHaveLength(3);
      expect(address()).toBe(`${BASE}?view=all`);

      await tap('Caption of b1');
      await waitFor(() => expect(address()).toBe(`${BASE}/run-b/b1`));
      expect(await screen.findByTestId('post-preview')).toHaveTextContent(
        'Caption of b1',
      );

      act(() => window.history.back());
      expect(await screen.findAllByRole('checkbox')).toHaveLength(3);
    });

    it('decides drafts of several batches together', async () => {
      openPage('?view=all');
      await screen.findByText('Caption of a1');
      await select('a1');
      await select('b1');
      // One background job rewrites one batch.
      expect(screen.queryByRole('button', { name: /Rewrite/ })).toBeNull();

      await tap('Approve');
      await letUndoEnd();

      await waitFor(() =>
        expect(fixture.turbo.itemAction.mock.calls).toEqual([
          ['run-a', { action: 'approve', itemIds: ['a1'] }],
          ['run-b', { action: 'approve', itemIds: ['b1'] }],
        ]),
      );
      await waitFor(() =>
        expect(screen.getAllByRole('checkbox')).toHaveLength(1),
      );
    });

    it('leaves a card hidden by the search out of a bulk decision', async () => {
      openPage('?view=all');
      await screen.findByText('Caption of a1');
      await select('a1');
      await select('b1');
      await userEvent.type(
        screen.getByRole('textbox', { name: 'Search the review queue' }),
        'b1',
      );
      await waitFor(() =>
        expect(screen.queryByText('Caption of a1')).toBeNull(),
      );

      await tap('Refuse');
      await letUndoEnd();

      await waitFor(() =>
        expect(fixture.turbo.itemAction.mock.calls).toEqual([
          ['run-b', { action: 'reject', itemIds: ['b1'] }],
        ]),
      );
    });

    it('asks once more before a selection with a request runs', async () => {
      fixture.inbox.getPendingItems.mockResolvedValue([
        request(),
        request({ id: 'mcp_approval:locked', isResolvable: false }),
      ]);
      fixture.inbox.decideMany.mockResolvedValue({
        decided: ['mcp_approval:apr-1'],
        failed: [],
      });
      openPage('?view=all');
      await screen.findByText('Caption of a1');
      await select('a1');
      await tap('Select all 4');
      await tap('Approve');

      expect(fixture.inbox.decideMany).not.toHaveBeenCalled();
      const [{ label, onConfirm }] = fixture.confirm.mock.calls[0];
      expect(label).toBe('Approve 4 pieces?');
      await act(async () => onConfirm());
      await letUndoEnd();
      expect(fixture.inbox.decideMany).toHaveBeenCalledWith({
        decision: 'approve',
        itemIds: ['mcp_approval:apr-1'],
      });
    });

    it('rewrites a selection from one batch in the background', async () => {
      openPage('?view=all');
      await screen.findByText('Caption of a1');
      await select('a1');
      await select('a2');
      await tap(/Rewrite/);

      expect(fixture.startRewrite).toHaveBeenCalledWith('run-a', ['a1', 'a2']);
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: /Rewrite/ })).toBeNull(),
      );
    });

    it('shows the picture the post has now, also when it was added later', async () => {
      const postMedia = {
        ingredientId: 'picture-1',
        isVideo: false,
        url: 'https://cdn.example/now?signed',
      };
      serverRuns = [
        run('run-a', [
          draft('a1', { postMedia }),
          draft('a2', { mediaUrl: 'https://cdn.example/old.png', postMedia }),
        ]),
      ];
      const { container } = openPage('?view=all');

      expect(await screen.findByText('Caption of a1')).toBeVisible();
      expect(
        [...container.querySelectorAll('li img')].map((picture) =>
          picture.getAttribute('src'),
        ),
      ).toEqual([postMedia.url, postMedia.url]);
    });

    it('loads no clip in a card when its link has no file extension', async () => {
      serverRuns = [
        run('run-a', [
          draft('a1', {
            postMedia: {
              ingredientId: 'clip-1',
              isVideo: true,
              url: 'https://cdn.example/clip?signed',
            },
          }),
        ]),
      ];
      const { container } = openPage('?view=all');

      expect(await screen.findByText('Caption of a1')).toBeVisible();
      expect(container.querySelector('li img, li video')).toBeNull();
      expect(container.querySelector('li .aspect-video svg')).not.toBeNull();
    });

    it('loads no clip in a card', async () => {
      serverRuns = [
        run('run-a', [
          draft('a1', { mediaUrl: 'https://cdn.example/clip.mp4' }),
        ]),
      ];
      openPage('?view=all');

      expect(await screen.findByText('Caption of a1')).toBeVisible();
      expect(screen.queryByText(/^Video/)).toBeNull();
    });
  });

  describe('nothing to decide', () => {
    it('says the queue is done and offers the other statuses', async () => {
      serverRuns = [];
      openPage();
      expect(await screen.findByText('You are all caught up')).toBeVisible();

      serverRuns = [
        run('run-a', [
          draft('a1', { reviewDecision: ReviewDecision.APPROVED }),
        ]),
      ];
      await tap('Show every status');

      expect(await screen.findByText('Caption of a1')).toBeVisible();
      expect(address()).toBe(`${BASE}?filter=all`);
    });

    it('explains a search that matches nothing', async () => {
      openPage();
      await screen.findByText('Caption of a1');
      await userEvent.type(
        screen.getByRole('textbox', { name: 'Search the review queue' }),
        'zzz',
      );
      expect(
        await screen.findByText('Nothing in the queue matches your search'),
      ).toBeVisible();
    });

    it('never calls a queue that failed to load empty', async () => {
      fixture.turbo.getTurboRuns.mockRejectedValue(new Error('offline'));
      openPage();

      expect(
        await screen.findByText('Unable to load the review queue'),
      ).toBeVisible();
      expect(screen.queryByText('You are all caught up')).toBeNull();
    });

    it('still shows the drafts when the requests cannot be loaded', async () => {
      fixture.inbox.getPendingItems.mockRejectedValue(new Error('offline'));
      openPage();

      expect(await screen.findByText('Caption of a1')).toBeVisible();
      expect(screen.getByText('Unable to load the review queue')).toBeVisible();
    });
  });

  describe('discard batch', () => {
    async function confirmDiscard() {
      openPage('?batch=run-a');
      await screen.findByText('Caption of a1');
      await tap('Discard batch');
      expect(fixture.turbo.cancelTurboRun).not.toHaveBeenCalled();
      const [{ isError, onConfirm }] = fixture.confirm.mock.calls[0];
      expect(isError).toBe(true);
      await act(async () => onConfirm());
    }

    it('refuses what is ready, cancels the rest and shows the other batches', async () => {
      fixture.turbo.cancelTurboRun.mockImplementation(async () => ({
        ...serverRuns[0],
        status: TurboRunStatus.CANCELLED,
      }));
      await confirmDiscard();

      expect(fixture.turbo.itemAction).toHaveBeenCalledWith('run-a', {
        action: 'reject',
        feedback: 'Review batch discarded.',
        itemIds: ['a1', 'a2'],
      });
      expect(await screen.findByText('Caption of b1')).toBeVisible();
      expect(address()).toBe(BASE);
    });

    it('says what is left when the cancellation fails after the refusal', async () => {
      fixture.turbo.cancelTurboRun.mockRejectedValue(new Error('offline'));
      await confirmDiscard();

      expect(fixture.notify.warning).toHaveBeenCalledWith(
        expect.stringContaining('could not be cancelled'),
      );
      expect(button('Discard batch')).toBeEnabled();
    });
  });

  describe('scope', () => {
    it('waits for the brand before it asks for anything', async () => {
      fixture.scope = { ...fixture.scope, brandId: undefined };
      openPage();
      await act(async () => undefined);

      expect(fixture.turbo.getTurboRuns).not.toHaveBeenCalled();
      expect(screen.queryByText('You are all caught up')).toBeNull();
    });

    it('swaps to the new brand’s pieces on a brand switch', async () => {
      const view = openPage();
      await screen.findByText('Caption of a1');

      serverRuns = [run('run-z', [draft('z1')])];
      fixture.scope = { ...fixture.scope, brandId: 'brand-2' };
      view.rerender(
        <QueryClientProvider client={new QueryClient()}>
          <PublishingLayout>
            <ReviewQueueContent />
          </PublishingLayout>
        </QueryClientProvider>,
      );

      expect(await screen.findByText('Caption of z1')).toBeVisible();
      expect(within(document.body).queryByText('Caption of a1')).toBeNull();
    });
  });
});
