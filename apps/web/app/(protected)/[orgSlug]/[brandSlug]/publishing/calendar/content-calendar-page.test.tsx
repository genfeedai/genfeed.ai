import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { PostsLayoutContext } from '@contexts/posts/posts-layout-context';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import {
  ArticleStatus,
  CalendarSlotState,
  CredentialPlatform,
  ModalEnum,
  PostCategory,
  ReleaseStatus,
  ReleaseTargetSource,
  TargetExecutionState,
  TargetValidationState,
} from '@genfeedai/contracts';
import { PLATFORM_COLORS } from '@genfeedai/contracts/constants';
import type {
  ICalendarSlot,
  IChannelTarget,
  IReleaseGroup,
} from '@genfeedai/contracts/interfaces';
import { focusManager, type QueryClient } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { type ReactNode, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeQueryClient } from '@/components/providers/query-client';
import { usePostsLayoutSlots } from '@/features/posts/hooks/use-posts-layout-slots/use-posts-layout-slots';
import type {
  CalendarEventAccount,
  CalendarEventAction,
  CalendarEventBadge,
  CalendarEventChannel,
  CalendarEventDrop,
  CalendarToolbar,
  CalendarViewKey,
} from '@/props/components/calendar.props';
import { CALENDAR_SLOT_EVENT_COLOR } from './calendar-item-color.helper';
import ContentCalendarPage from './content-calendar-page';
import '@testing-library/jest-dom/vitest';

interface CalendarItemShape {
  article?: { tags?: Array<{ backgroundColor?: string }> };
  filledCount?: number;
  id: string;
  itemType: 'article' | 'day-aggregate' | 'release' | 'slot';
  missingCount?: number;
  missingIdentityKeys?: string[];
  release?: { firstTagColor?: string | null };
  scheduledDate?: string;
  status: string;
  title: string;
}

const { notifyErrorMock, openConfirmMock, openPostRepurposeModalMock } =
  vi.hoisted(() => ({
    notifyErrorMock: vi.fn(),
    openConfirmMock: vi.fn(),
    openPostRepurposeModalMock: vi.fn(),
  }));

const articleModal = vi.hoisted(() => ({
  open: vi.fn(),
  mount: vi.fn(),
  onCreated: undefined as ((ids: string | string[]) => void) | undefined,
}));
vi.mock('@helpers/ui/modal/modal.helper', () => ({
  openModal: (...args: unknown[]) => articleModal.open(...args),
}));
vi.mock('@/components/lazy/modal/LazyModal', () => ({
  LazyModalArticle: ({
    onCreated,
  }: {
    onCreated?: (ids: string | string[]) => void;
  }) => {
    articleModal.onCreated = onCreated;
    articleModal.mount();
    return null;
  },
}));

const findArticlesMock = vi.fn();
const findReleasesMock = vi.fn();
const updateReleaseMock = vi.fn();
const updateTargetMock = vi.fn();
const republishAtMock = vi.fn();
const pushMock = vi.fn();
const setDateRangeMock = vi.fn();
const calendarDateRange = {
  end: new Date('2026-03-16T00:00:00.000Z'),
  start: new Date('2026-03-10T00:00:00.000Z'),
};

const findNewslettersMock = vi.fn(async () => []);
const newslettersService = { findAllPages: findNewslettersMock };
const articlesService = { findAll: findArticlesMock };
const repurposeMock = vi.fn();
const postsService = { repurpose: repurposeMock };
const releaseGroupsService = {
  releaseSpacing: vi.fn().mockResolvedValue([]),
  findAllPages: findReleasesMock,
  republishAt: republishAtMock,
  update: updateReleaseMock,
  updateTarget: updateTargetMock,
};
const listSlotsMock = vi.fn(async (): Promise<ICalendarSlot[]> => []);
const listCadencesMock = vi.fn(async () => []);
const skipSlotMock = vi.fn();
const cancelSlotMock = vi.fn();
const writeSlotMock = vi.fn();
const generateSlotMock = vi.fn();
const generateBulkMock = vi.fn();
const postingCadencesService = {
  book: vi.fn(),
  cancel: cancelSlotMock,
  create: vi.fn(),
  delete: vi.fn(),
  generate: generateSlotMock,
  generateBulk: generateBulkMock,
  list: listCadencesMock,
  listSlots: listSlotsMock,
  skip: skipSlotMock,
  update: vi.fn(),
  write: writeSlotMock,
};

const calendarRenderProps: Array<{
  canOpenEvent?: (item: CalendarItemShape) => boolean;
  emptyState?: ReactNode;
  getEventAccounts: (item: CalendarItemShape) => CalendarEventAccount[];
  getEventActions: (item: CalendarItemShape) => CalendarEventAction[];
  getEventBadge: (item: CalendarItemShape) => CalendarEventBadge | null;
  getEventChannels: (item: CalendarItemShape) => CalendarEventChannel[];
  getEventColor: (item: CalendarItemShape) => string;
  isItemDraggable: (item: CalendarItemShape) => boolean;
  isLoading: boolean;
  items: CalendarItemShape[];
  onEventDrop: (change: CalendarEventDrop<CalendarItemShape>) => void;
  onEventOpen?: (item: CalendarItemShape) => void;
  onViewChange?: (view: CalendarViewKey) => void;
  preferredTimes: Array<{ hour: number; minute: number }>;
  renderEventPreview?: (item: CalendarItemShape) => ReactNode;
  timezone: string;
}> = [];

// The calendar page resolves the repurpose modal from the global-modals
// provider, which this suite renders outside of.
const isDesktopNavigationMock = vi.fn(() => true);
vi.mock(
  '@/hooks/ui/use-is-desktop-navigation/use-is-desktop-navigation',
  () => ({
    useIsDesktopNavigation: () => isDesktopNavigationMock(),
  }),
);

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({
      closeConfirm: vi.fn(),
      openConfirm: openConfirmMock,
    }),
    usePostRepurposeModal: () => ({
      openPostRepurposeModal: openPostRepurposeModalMock,
    }),
  }),
);

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: vi.fn(() => ({
    brandId: 'brand-123',
    credentials: [
      {
        id: 'credential-1',
        label: '@acme',
        platform: 'instagram',
        postingTimes: [
          { hour: 9, minute: 0 },
          { hour: 18, minute: 0 },
        ],
      },
    ],
    organizationId: 'org-123',
    selectedBrand: {
      agentConfig: { schedule: { timezone: 'Europe/Malta' } },
    },
  })),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@services/content/articles.service', () => ({
  ArticlesService: { getInstance: () => articlesService },
}));
vi.mock('@services/content/newsletters.service', () => ({
  NewslettersService: { getInstance: () => newslettersService },
}));
vi.mock('@services/content/posts.service', () => ({
  PostsService: { getInstance: () => postsService },
}));
vi.mock('@services/content/release-groups.service', () => ({
  ReleaseGroupsService: { getInstance: () => releaseGroupsService },
}));
vi.mock('@services/content/posting-cadences.service', () => ({
  PostingCadencesService: { getInstance: () => postingCadencesService },
}));

vi.mock(
  '@/hooks/utils/use-calendar-week-range/use-calendar-week-range',
  () => ({
    useCalendarWeekRange: vi.fn(() => [calendarDateRange, setDateRangeMock]),
  }),
);

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: vi.fn(() => ({
      error: notifyErrorMock,
      success: vi.fn(),
    })),
  },
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'acme-creator', orgSlug: 'acme-org' }),
  usePathname: () => '/acme-org/acme-creator/publishing/posts',
  useRouter: vi.fn(() => ({
    push: pushMock,
  })),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock(
  '@/features/posts/components/calendar/content-calendar/ContentCalendar',
  () => ({
    default: ({
      emptyState,
      getEventAccounts,
      getEventActions,
      getEventBadge,
      getEventChannels,
      canOpenEvent,
      getEventColor,
      isItemDraggable,
      isLoading,
      items,
      modal,
      onEventClick,
      onEventDrop,
      onEventOpen,
      renderEventPreview,
      onEventIntent,
      onToolbarChange,
      onViewChange,
      preferredTimes,
      timezone,
    }: {
      emptyState?: ReactNode;
      getEventAccounts?: (item: CalendarItemShape) => CalendarEventAccount[];
      getEventActions?: (item: CalendarItemShape) => CalendarEventAction[];
      getEventBadge: (item: CalendarItemShape) => CalendarEventBadge | null;
      getEventChannels: (item: CalendarItemShape) => CalendarEventChannel[];
      getEventColor: (item: CalendarItemShape) => string;
      isItemDraggable: (item: CalendarItemShape) => boolean;
      isLoading?: boolean;
      items: CalendarItemShape[];
      modal: ReactNode;
      canOpenEvent?: (item: CalendarItemShape) => boolean;
      onEventClick: (item: CalendarItemShape) => void;
      onEventDrop: (change: CalendarEventDrop<CalendarItemShape>) => void;
      onEventIntent?: (item: CalendarItemShape) => void;
      onEventOpen?: (item: CalendarItemShape) => void;
      renderEventPreview?: (item: CalendarItemShape) => ReactNode;
      onToolbarChange: (toolbar: CalendarToolbar) => void;
      onViewChange?: (view: CalendarViewKey) => void;
      preferredTimes?: Array<{ hour: number; minute: number }>;
      timezone?: string;
    }) => {
      calendarRenderProps.push({
        emptyState,
        getEventAccounts: getEventAccounts ?? (() => []),
        getEventActions: getEventActions ?? (() => []),
        getEventBadge,
        getEventChannels,
        canOpenEvent,
        getEventColor,
        isItemDraggable,
        isLoading: Boolean(isLoading),
        items,
        onEventDrop,
        onEventOpen,
        onViewChange,
        renderEventPreview,
        preferredTimes: preferredTimes ?? [],
        timezone: timezone ?? 'UTC',
      });
      useEffect(() => {
        onToolbarChange({
          navigation: <button type="button">Next period</button>,
          viewMenu: <button type="button">Month view</button>,
        });
      }, [onToolbarChange]);

      return (
        <div>
          {items.map((item) => (
            <div key={item.id}>
              <button
                type="button"
                onClick={() => onEventClick(item)}
                onPointerEnter={() => onEventIntent?.(item)}
              >
                {`open:${item.id}`}
              </button>
              {onEventOpen && canOpenEvent?.(item) ? (
                <button type="button" onClick={() => onEventOpen(item)}>
                  {`post:${item.id}`}
                </button>
              ) : null}
              {(getEventActions?.(item) ?? []).map((action) => (
                <button
                  key={`${item.id}:${action.id}`}
                  type="button"
                  onClick={action.onClick}
                >
                  {action.label}
                </button>
              ))}
            </div>
          ))}
          {modal}
        </div>
      );
    },
  }),
);

vi.mock('./release-calendar-filters', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('./release-calendar-filters')>();

  return {
    ...actual,
    default: ({
      filters,
      onChange,
    }: {
      filters: { status: string[] };
      onChange: (next: unknown) => void;
    }) => (
      <div>
        <button
          type="button"
          onClick={() =>
            onChange({ ...filters, status: [ReleaseStatus.SCHEDULED] })
          }
        >
          Filter scheduled
        </button>
      </div>
    ),
  };
});

vi.mock(
  '@/features/posts/release/release-detail-drawer',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@/features/posts/release/release-detail-drawer')
      >();

    return {
      ...actual,
      default: ({
        error,
        onRescheduleRelease,
        onRescheduleTarget,
        onRetryTarget,
        pendingAction,
        reconnectHref,
        release,
        seriesControls,
      }: {
        error: string | null;
        onRescheduleRelease: (scheduledDate: string) => void;
        onRescheduleTarget: (targetId: string, scheduledDate: string) => void;
        onRetryTarget: (targetId: string) => void;
        pendingAction: string | null;
        reconnectHref: string;
        release: { id: string } | null;
        seriesControls?: ReactNode;
      }) => (
        <div data-testid="release-drawer">
          <span data-testid="reconnect-href">{reconnectHref}</span>
          <span data-testid="drawer-release">{release?.id ?? 'closed'}</span>
          <span data-testid="drawer-pending">{pendingAction ?? 'idle'}</span>
          {seriesControls}
          {error ? <span data-testid="drawer-error">{error}</span> : null}
          <button
            type="button"
            onClick={() => onRescheduleRelease('2026-03-14T10:00:00.000Z')}
          >
            Reschedule post
          </button>
          <button
            type="button"
            onClick={() =>
              onRescheduleTarget('target-1', '2026-03-14T12:00:00.000Z')
            }
          >
            Reschedule target
          </button>
          <button type="button" onClick={() => onRetryTarget('target-1')}>
            Retry target
          </button>
        </div>
      ),
    };
  },
);

vi.mock('@ui/primitives/dialog', () => ({
  Dialog: ({ children, open }: { children: ReactNode; open: boolean }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogBody: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogDescription: ({ children }: { children: ReactNode }) => (
    <p>{children}</p>
  ),
  DialogFooter: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogHeader: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}));

vi.mock('@ui/primitives/alert', () => ({
  Alert: ({ children }: { children: ReactNode }) => (
    <div role="alert">{children}</div>
  ),
  AlertDescription: ({ children }: { children: ReactNode }) => (
    <p>{children}</p>
  ),
  AlertTitle: ({ children }: { children: ReactNode }) => (
    <strong>{children}</strong>
  ),
}));

vi.mock('./evergreen-series-controls', () => ({
  default: ({ groupId }: { groupId: string }) => (
    <div data-testid="evergreen-series-controls">{groupId}</div>
  ),
}));

function target(overrides: Partial<IChannelTarget> = {}): IChannelTarget {
  return {
    executionState: TargetExecutionState.SCHEDULED,
    id: 'target-1',
    platform: CredentialPlatform.INSTAGRAM,
    retryCount: 0,
    source: ReleaseTargetSource.MANUAL,
    timezone: 'UTC',
    validationIssues: [],
    validationState: TargetValidationState.VALID,
    ...overrides,
  } as IChannelTarget;
}

function release(overrides: Partial<IReleaseGroup> = {}): IReleaseGroup {
  return {
    id: 'release-1',
    scheduledAt: '2026-12-12T10:00:00.000Z',
    status: ReleaseStatus.SCHEDULED,
    targets: [target()],
    timezone: 'UTC',
    title: 'Campaign release',
    ...overrides,
  } as IReleaseGroup;
}

function latestCalendarProps() {
  const latest = calendarRenderProps.at(-1);
  if (!latest) {
    throw new Error('ContentCalendar has not rendered yet');
  }

  return latest;
}

/** A host sub bar: the page mounts its controls here, never above the grid. */
function SubbarHost({ children }: { children: ReactNode }) {
  const { contextValue, slots } = usePostsLayoutSlots();
  return (
    <PostsLayoutContext.Provider value={contextValue}>
      <div data-testid="subbar">
        <div data-testid="search-row">{slots.leadingNode}</div>
        {slots.filtersNode}
        {slots.viewToggleNode}
        {slots.scheduleActionsNode}
        {slots.overflowNode}
      </div>
      {children}
    </PostsLayoutContext.Provider>
  );
}

function renderCalendarPage(
  embedded = false,
  client: QueryClient = createTestQueryClient(),
  router: { prefetch: (href: string) => void } = { prefetch: vi.fn() },
  campaignId?: string,
) {
  return render(
    <AppRouterContext.Provider value={router as unknown as AppRouterInstance}>
      <ContextSidebarProvider>
        <SubbarHost>
          <ContentCalendarPage campaignId={campaignId} embedded={embedded} />
        </SubbarHost>
        <ContextSidebarOutlet />
      </ContextSidebarProvider>
    </AppRouterContext.Provider>,
    { wrapper: queryClientWrapper(client) },
  );
}

async function renderLoaded() {
  renderCalendarPage();

  await waitFor(() => {
    expect(findReleasesMock).toHaveBeenCalled();
    expect(calendarRenderProps.at(-1)?.items.length ?? 0).toBeGreaterThan(0);
  });
}

describe('ContentCalendarPage', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  beforeEach(() => {
    // The scheduled release must still be editable when the drag begins.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-13T12:00:00Z'));
    vi.clearAllMocks();
    calendarRenderProps.length = 0;
    findArticlesMock.mockResolvedValue([]);
    findReleasesMock.mockResolvedValue([release()]);
    listSlotsMock.mockResolvedValue([]);
    listCadencesMock.mockResolvedValue([]);
  });

  it('keeps the calendar available after loading an empty schedule', async () => {
    findReleasesMock.mockResolvedValue([]);

    renderCalendarPage();

    await waitFor(() => {
      expect(latestCalendarProps().isLoading).toBe(false);
    });
    expect(latestCalendarProps().items).toEqual([]);
    expect(latestCalendarProps().emptyState).toBeUndefined();
  });

  it('paints the cached schedule without a skeleton when the calendar is opened again', async () => {
    const client = createTestQueryClient();
    const first = renderCalendarPage(false, client);
    await screen.findByRole('button', { name: 'open:release-1' });
    first.unmount();

    findReleasesMock.mockReturnValue(new Promise(() => undefined));
    calendarRenderProps.length = 0;
    renderCalendarPage(false, client);

    expect(
      screen.getByRole('button', { name: 'open:release-1' }),
    ).toBeInTheDocument();
    expect(latestCalendarProps().isLoading).toBe(false);
  });

  it('refreshes changed post schedules when the calendar regains focus', async () => {
    focusManager.setFocused(false);
    const client = makeQueryClient();
    const view = renderCalendarPage(false, client);
    try {
      await screen.findByRole('button', { name: 'open:release-1' });
      const updatedTime = '2026-12-12T10:50:00.000Z';
      findReleasesMock.mockResolvedValue([
        release({ scheduledAt: updatedTime }),
      ]);

      await act(async () => focusManager.setFocused(true));

      await waitFor(() => {
        expect(
          latestCalendarProps().items.find((item) => item.id === 'release-1')
            ?.scheduledDate,
        ).toBe(updatedTime);
      });
    } finally {
      view.unmount();
      client.clear();
      focusManager.setFocused(undefined);
    }
  });

  it.each(['before drag', 'during drag'])(
    'keeps the saved schedule when a stale focus read starts %s',
    async (timing) => {
      focusManager.setFocused(false);
      const client = makeQueryClient();
      const view = renderCalendarPage(false, client);
      const staleRead = Promise.withResolvers<IReleaseGroup[]>();
      const patch = Promise.withResolvers<IReleaseGroup>();
      const savedTime = '2026-12-13T10:00:00.000Z';
      try {
        await screen.findByRole('button', { name: 'open:release-1' });
        findReleasesMock.mockReturnValueOnce(staleRead.promise);
        updateReleaseMock.mockReturnValueOnce(patch.promise);
        const startFocusRead = async () => {
          await act(async () => focusManager.setFocused(true));
          await waitFor(() =>
            expect(findReleasesMock).toHaveBeenCalledTimes(2),
          );
        };
        if (timing === 'before drag') await startFocusRead();

        act(() => {
          const { items, onEventDrop } = latestCalendarProps();
          onEventDrop({
            item: items[0],
            revert: vi.fn(),
            start: new Date(savedTime),
          });
        });
        await waitFor(() => expect(updateReleaseMock).toHaveBeenCalled());
        if (timing === 'during drag') await startFocusRead();

        await act(async () =>
          patch.resolve(release({ scheduledAt: savedTime })),
        );
        await act(async () => staleRead.resolve([release()]));

        await waitFor(() => {
          expect(client.isFetching()).toBe(0);
          const cachedReleases = client
            .getQueriesData<IReleaseGroup[]>({
              predicate: (query) => query.queryKey.includes('releases'),
            })
            .flatMap(([, data]) => data ?? []);
          expect(
            cachedReleases.find((item) => item.id === 'release-1')?.scheduledAt,
          ).toBe(savedTime);
          expect(
            latestCalendarProps().items.find((item) => item.id === 'release-1')
              ?.scheduledDate,
          ).toBe(savedTime);
        });
      } finally {
        view.unmount();
        client.clear();
        focusManager.setFocused(undefined);
      }
    },
  );

  it('queries the scheduler read model for the visible window only', async () => {
    await renderLoaded();

    expect(findArticlesMock).toHaveBeenCalledWith(
      {
        brandId: 'brand-123',
        endDate: '2026-03-16T00:00:00.000Z',
        startDate: '2026-03-10T00:00:00.000Z',
      },
      expect.any(AbortSignal),
    );
    expect(findReleasesMock).toHaveBeenCalledWith(
      {
        brandId: 'brand-123',
        endDate: '2026-03-16T00:00:00.000Z',
        startDate: '2026-03-10T00:00:00.000Z',
      },
      expect.any(AbortSignal),
    );
  });

  it('adds a chosen facet to the query and leaves unset facets out', async () => {
    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'Filter scheduled' }));

    await waitFor(() => {
      expect(findReleasesMock).toHaveBeenLastCalledWith(
        {
          brandId: 'brand-123',
          endDate: '2026-03-16T00:00:00.000Z',
          startDate: '2026-03-10T00:00:00.000Z',
          status: [ReleaseStatus.SCHEDULED],
        },
        expect.any(AbortSignal),
      );
    });
  });

  it('forwards credential posting times and brand timezone to day view', async () => {
    await renderLoaded();

    expect(latestCalendarProps().preferredTimes).toEqual([
      { hour: 9, minute: 0 },
      { hour: 18, minute: 0 },
    ]);
    expect(latestCalendarProps().timezone).toBe('Europe/Malta');
  });

  it("falls back to the viewer's timezone when the brand has none, never to UTC", async () => {
    const { useBrand } = await import(
      '@contexts/user/brand-context/brand-context'
    );
    const brand = vi.mocked(useBrand);
    const original = brand.getMockImplementation();
    expect(original).toBeDefined();
    brand.mockImplementation(
      () =>
        ({
          ...original?.(),
          selectedBrand: { agentConfig: { schedule: {} } },
        }) as never,
    );
    const resolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
    const spy = vi
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockImplementation(function (this: Intl.DateTimeFormat) {
        return { ...resolvedOptions.call(this), timeZone: 'Europe/Malta' };
      });

    try {
      await renderLoaded();

      expect(latestCalendarProps().timezone).toBe('Europe/Malta');
    } finally {
      spy.mockRestore();
      brand.mockImplementation(original as never);
    }
  });

  it('opens the release drawer instead of routing away', async () => {
    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'open:release-1' }));

    expect(screen.getByTestId('drawer-release')).toHaveTextContent('release-1');
    expect(screen.getByTestId('reconnect-href')).toHaveTextContent(
      '/acme-org/acme-creator/publishing/posts?settings=brand%2Faccounts',
    );
    // A one-off post has no series, so the drawer gets no series controls.
    expect(
      screen.queryByTestId('evergreen-series-controls'),
    ).not.toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('goes straight to the post detail page from a release slot', async () => {
    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'post:release-1' }));

    expect(pushMock).toHaveBeenCalledWith(
      '/acme-org/acme-creator/publishing/posts/target-1',
    );
    // The sidebar keeps its own selection: going to the post is a separate act.
    expect(screen.getByTestId('drawer-release')).toHaveTextContent('closed');
  });

  it('offers the post page and the hover preview for releases only', async () => {
    findArticlesMock.mockResolvedValue([
      {
        createdAt: '2026-12-11T10:00:00.000Z',
        id: 'article-9',
        label: 'Launch essay',
        status: 'draft',
      },
    ]);
    findReleasesMock.mockResolvedValue([release()]);

    await renderLoaded();

    const { canOpenEvent, items, renderEventPreview } = latestCalendarProps();
    const article = items.find((item) => item.id === 'article-9');
    const post = items.find((item) => item.id === 'release-1');

    expect(canOpenEvent?.(post as CalendarItemShape)).toBe(true);
    expect(canOpenEvent?.(article as CalendarItemShape)).toBe(false);
    expect(renderEventPreview?.(article as CalendarItemShape)).toBeNull();
    expect(renderEventPreview?.(post as CalendarItemShape)).not.toBeNull();
  });

  it('gives a recurring post its series controls inside the drawer', async () => {
    findReleasesMock.mockResolvedValue([
      release({
        recurrence: { frequency: 'weekly', interval: 1, weekdays: [] },
      } as unknown as Partial<IReleaseGroup>),
    ]);
    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'open:release-1' }));

    expect(screen.getByTestId('evergreen-series-controls')).toHaveTextContent(
      'release-1',
    );
  });

  it('mounts the standalone calendar article modal and preserves creation navigation', async () => {
    const user = userEvent.setup();
    await renderLoaded();
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'New article' }),
    );
    expect(articleModal.open).toHaveBeenCalledWith(ModalEnum.ARTICLE);
    expect(articleModal.mount).toHaveBeenCalled();
    articleModal.onCreated?.('article-created');
    expect(pushMock).toHaveBeenCalledWith(
      '/acme-org/acme-creator/publishing/posts/article-created',
    );
  });

  it('moves New cadence into the "..." menu on a phone', async () => {
    isDesktopNavigationMock.mockReturnValue(false);
    const user = userEvent.setup();
    await renderLoaded();

    expect(
      screen.queryByRole('button', { name: 'New cadence' }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'New cadence' }),
    );
    expect(
      within(await screen.findByRole('dialog')).getByRole('heading', {
        name: 'New cadence',
      }),
    ).toBeInTheDocument();
    isDesktopNavigationMock.mockReturnValue(true);
  });

  it('keeps New cadence as a button in a campaign on a phone', async () => {
    isDesktopNavigationMock.mockReturnValue(false);
    renderCalendarPage(false, undefined, undefined, 'campaign-1');

    expect(
      await screen.findByRole('button', { name: 'New cadence' }),
    ).toBeInTheDocument();
    isDesktopNavigationMock.mockReturnValue(true);
  });

  it('leaves the "..." menu to the campaign shell inside a campaign', async () => {
    renderCalendarPage(false, undefined, undefined, 'campaign-1');

    expect(
      await screen.findByRole('button', { name: 'New cadence' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'More actions' }),
    ).not.toBeInTheDocument();
  });

  it('uses the parent article modal for the embedded publishing calendar', async () => {
    const user = userEvent.setup();
    renderCalendarPage(true);
    expect(articleModal.mount).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'New article' }),
    );
    expect(articleModal.open).toHaveBeenCalledWith(ModalEnum.ARTICLE);
  });

  it('mounts the calendar controls in the sub bar, not above the grid', async () => {
    renderCalendarPage();

    const subbar = screen.getByTestId('subbar');
    expect(
      within(subbar).getByRole('button', { name: 'New cadence' }),
    ).toBeVisible();
    expect(
      within(subbar).getByRole('button', { name: 'Filter scheduled' }),
    ).toBeVisible();
  });

  it('keeps the period navigation after the view menu, off the search row', () => {
    renderCalendarPage();

    const subbar = within(screen.getByTestId('subbar'));
    const viewMenu = subbar.getByRole('button', { name: 'Month view' });
    const navigation = subbar.getByRole('button', { name: 'Next period' });
    expect(screen.getByTestId('search-row')).toBeEmptyDOMElement();
    expect(
      viewMenu.compareDocumentPosition(navigation) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('sends an article to its dedicated editor rather than the release drawer', async () => {
    findArticlesMock.mockResolvedValue([
      {
        createdAt: '2026-03-11T10:00:00.000Z',
        id: 'article-9',
        label: 'Launch essay',
        status: 'draft',
      },
    ]);

    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'open:article-9' }));

    expect(pushMock).toHaveBeenCalledWith(
      '/acme-org/acme-creator/publishing/posts/article-9',
    );
    expect(screen.getByTestId('drawer-release')).toHaveTextContent('closed');
  });

  it('prepares the article editor when the pointer reaches the article', async () => {
    const router = { prefetch: vi.fn() };
    findArticlesMock.mockResolvedValue([
      {
        createdAt: '2026-03-11T10:00:00.000Z',
        id: 'article-9',
        label: 'Launch essay',
        status: 'draft',
      },
    ]);
    renderCalendarPage(false, createTestQueryClient(), router);
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'open:article-9' }),
      ).toBeVisible();
    });

    fireEvent.pointerEnter(
      screen.getByRole('button', { name: 'open:article-9' }),
    );

    expect(router.prefetch.mock.calls).toEqual([
      ['/acme-org/acme-creator/publishing/posts/article-9'],
    ]);
  });

  it('marks a scheduled release when the account spacing check flags it', async () => {
    releaseGroupsService.releaseSpacing.mockResolvedValueOnce([
      { releaseId: 'release-1', gapMinutes: 12, message: '12 min from Lunch' },
    ]);
    await renderLoaded();
    await waitFor(() => {
      const { getEventBadge, items } = latestCalendarProps();
      const scheduled = items.find((item) => item.id === 'release-1');
      expect(getEventBadge(scheduled as CalendarItemShape)).toEqual({
        tone: 'warning',
        label: '12 min gap',
      });
    });
  });

  it('badges releases and leaves articles unbadged', async () => {
    await renderLoaded();

    const { getEventBadge, items } = latestCalendarProps();
    const releaseItem = items.find((item) => item.itemType === 'release');

    // "Scheduled" is the normal state, so it carries no badge; a problem does.
    expect(getEventBadge(releaseItem as CalendarItemShape)).toBeNull();
    expect(
      getEventBadge({
        ...(releaseItem as CalendarItemShape),
        release: {
          ...(releaseItem as CalendarItemShape).release,
          status: ReleaseStatus.FAILED,
        },
      } as CalendarItemShape),
    ).toMatchObject({ tone: 'danger' });
    expect(
      getEventBadge({
        id: 'article-9',
        itemType: 'article',
        status: 'draft',
        title: 'Article 9',
      }),
    ).toBeNull();
  });

  it('colors releases by platform and articles from the first tag on day week and month', async () => {
    findArticlesMock.mockResolvedValue([
      {
        createdAt: '2026-03-11T10:00:00.000Z',
        id: 'article-9',
        label: 'Launch essay',
        status: ArticleStatus.DRAFT,
        tags: [{ backgroundColor: '#f97316' }, { backgroundColor: '#22c55e' }],
      },
    ]);
    findReleasesMock.mockResolvedValue([
      release({ firstTagColor: '#ef4444' }),
      release({
        firstTagColor: null,
        id: 'release-untagged',
        title: 'Untagged',
      }),
    ]);

    await renderLoaded();

    const { getEventColor, items } = latestCalendarProps();
    const taggedRelease = items.find((item) => item.id === 'release-1');
    const untaggedRelease = items.find(
      (item) => item.id === 'release-untagged',
    );
    const taggedArticle = items.find((item) => item.id === 'article-9');

    // A post wears the colour of the platform it goes to (Instagram), tagged
    // or not: the colour says where it goes.
    expect(getEventColor(taggedRelease as CalendarItemShape)).toBe(
      PLATFORM_COLORS.instagram.base,
    );
    expect(getEventColor(untaggedRelease as CalendarItemShape)).toBe(
      PLATFORM_COLORS.instagram.base,
    );
    expect(getEventColor(taggedArticle as CalendarItemShape)).toBe('#f97316');
  });

  it('lists the connected account each release goes to for the avatar stack', async () => {
    findReleasesMock.mockResolvedValue([
      release({
        targets: [
          target({
            credentialId: 'credential-1',
            credential: {
              externalAvatar: 'https://cdn.test/shayla.jpg',
              externalHandle: 'shayla',
              platform: CredentialPlatform.INSTAGRAM,
            },
          } as Partial<IChannelTarget>),
        ],
      }),
    ]);
    await renderLoaded();

    const { getEventAccounts, items } = latestCalendarProps();
    const releaseItem = items.find((item) => item.itemType === 'release');

    expect(getEventAccounts(releaseItem as CalendarItemShape)).toEqual([
      {
        avatarUrl: 'https://cdn.test/shayla.jpg',
        handle: 'shayla',
        id: 'credential-1',
        name: null,
        platform: CredentialPlatform.INSTAGRAM,
      },
    ]);
  });

  it('does not paint missing ghosts with a tag color', async () => {
    listSlotsMock.mockResolvedValue([
      calendarSlot({
        identityKey: 'missing-slot',
        state: CalendarSlotState.MISSING,
      }),
      calendarSlot({
        identityKey: 'generating-slot',
        state: CalendarSlotState.GENERATING,
      }),
      calendarSlot({
        identityKey: 'failed-slot',
        state: CalendarSlotState.GENERATE_FAILED,
      }),
    ]);
    findReleasesMock.mockResolvedValue([release({ firstTagColor: '#ef4444' })]);

    await renderLoaded();

    const { getEventColor, items } = latestCalendarProps();

    expect(
      getEventColor(
        items.find((item) => item.id === 'missing-slot') as CalendarItemShape,
      ),
    ).toBe(CALENDAR_SLOT_EVENT_COLOR);
    expect(
      getEventColor(
        items.find(
          (item) => item.id === 'generating-slot',
        ) as CalendarItemShape,
      ),
    ).toBe(CALENDAR_SLOT_EVENT_COLOR);
    expect(
      getEventColor(
        items.find((item) => item.id === 'failed-slot') as CalendarItemShape,
      ),
    ).toBe(CALENDAR_SLOT_EVENT_COLOR);
  });

  it('does not throw when a release target relationship collapses to a non-array', async () => {
    findReleasesMock.mockResolvedValue([
      release({
        scheduledAt: undefined,
        targets: {
          id: 'target-1',
          platform: CredentialPlatform.INSTAGRAM,
          scheduledAt: '2026-03-12T10:00:00.000Z',
        } as unknown as IChannelTarget[],
      }),
    ]);

    await renderLoaded();

    const { getEventChannels, items } = latestCalendarProps();
    const releaseItem = items.find((item) => item.itemType === 'release');

    expect(() =>
      getEventChannels(releaseItem as CalendarItemShape),
    ).not.toThrow();
    expect(getEventChannels(releaseItem as CalendarItemShape)).toEqual([]);
  });

  it('does not throw when targets collapse to a string', async () => {
    findReleasesMock.mockResolvedValue([
      release({
        targets: 'target-1' as unknown as IChannelTarget[],
      }),
    ]);

    await renderLoaded();

    const { getEventChannels, items } = latestCalendarProps();
    const releaseItem = items.find((item) => item.itemType === 'release');

    expect(() =>
      getEventChannels(releaseItem as CalendarItemShape),
    ).not.toThrow();
    expect(getEventChannels(releaseItem as CalendarItemShape)).toEqual([]);
  });

  it('derives one channel icon per distinct platform and none for articles', async () => {
    findReleasesMock.mockResolvedValue([
      release({
        targets: [
          target(),
          target({ id: 'target-2' }),
          target({ id: 'target-3', platform: CredentialPlatform.YOUTUBE }),
        ],
      }),
    ]);

    await renderLoaded();

    const { getEventChannels, items } = latestCalendarProps();
    const releaseItem = items.find((item) => item.itemType === 'release');

    expect(getEventChannels(releaseItem as CalendarItemShape)).toEqual([
      { id: 'instagram', label: 'Instagram' },
      { id: 'youtube', label: 'YouTube' },
    ]);
    expect(
      getEventChannels({
        id: 'article-9',
        itemType: 'article',
        status: 'draft',
        title: 'Article 9',
      }),
    ).toEqual([]);
  });

  it('hides a cancelled release from the calendar and lets a published card be moved', async () => {
    findReleasesMock.mockResolvedValue([
      release(),
      release({
        id: 'release-2',
        status: ReleaseStatus.PUBLISHED,
        targets: [
          target({
            executionState: TargetExecutionState.PUBLISHED,
            id: 'target-2',
          }),
        ],
      }),
      release({
        id: 'release-3',
        status: ReleaseStatus.CANCELLED,
        targets: [
          target({
            executionState: TargetExecutionState.CANCELLED,
            id: 'target-3',
          }),
        ],
      }),
    ]);

    await renderLoaded();

    const { isItemDraggable, items } = latestCalendarProps();

    expect(
      isItemDraggable(
        items.find((item) => item.id === 'release-1') as CalendarItemShape,
      ),
    ).toBe(true);
    expect(
      isItemDraggable(
        items.find((item) => item.id === 'release-2') as CalendarItemShape,
      ),
    ).toBe(true);
    expect(items.find((item) => item.id === 'release-3')).toBeUndefined();
  });

  it('persists a drag as a release-level reschedule', async () => {
    updateReleaseMock.mockResolvedValue(
      release({ scheduledAt: '2026-12-13T10:00:00.000Z' }),
    );

    await renderLoaded();

    const revert = vi.fn();
    const { items, onEventDrop } = latestCalendarProps();
    act(() => {
      onEventDrop({
        item: items[0],
        revert,
        start: new Date('2026-12-13T10:00:00.000Z'),
      });
    });

    await waitFor(() => {
      expect(updateReleaseMock).toHaveBeenCalledWith('release-1', {
        scheduledDate: '2026-12-13T10:00:00.000Z',
      });
    });
    expect(revert).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks before moving a published card and reverts when cancelled', async () => {
    findReleasesMock.mockResolvedValue([
      release({
        status: ReleaseStatus.PUBLISHED,
        targets: [target({ executionState: TargetExecutionState.PUBLISHED })],
      }),
    ]);

    await renderLoaded();

    const revert = vi.fn();
    const { items, onEventDrop } = latestCalendarProps();
    act(() => {
      onEventDrop({
        item: items[0],
        revert,
        start: new Date('2026-12-13T10:00:00.000Z'),
      });
    });

    expect(
      screen.getByRole('heading', { name: 'Publish at the new time?' }),
    ).toBeInTheDocument();
    expect(updateReleaseMock).not.toHaveBeenCalled();
    expect(republishAtMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(revert).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('republishes a published card as a new scheduled occurrence', async () => {
    findReleasesMock.mockResolvedValue([
      release({
        status: ReleaseStatus.PUBLISHED,
        targets: [target({ executionState: TargetExecutionState.PUBLISHED })],
      }),
    ]);
    republishAtMock.mockResolvedValue(
      release({
        id: 'release-2',
        scheduledAt: '2026-12-13T10:00:00.000Z',
        status: ReleaseStatus.SCHEDULED,
      }),
    );

    await renderLoaded();

    const revert = vi.fn();
    const { items, onEventDrop } = latestCalendarProps();
    act(() => {
      onEventDrop({
        item: items[0],
        revert,
        start: new Date('2026-12-13T10:00:00.000Z'),
      });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Publish again' }));

    await waitFor(() => {
      expect(republishAtMock).toHaveBeenCalledWith(
        'release-1',
        '2026-12-13T10:00:00.000Z',
      );
    });
    await waitFor(() => {
      expect(
        latestCalendarProps().items.some((item) => item.id === 'release-2'),
      ).toBe(true);
    });
  });

  it('asks the same question for a queued item whose time has already passed', async () => {
    findReleasesMock.mockResolvedValue([
      release({ scheduledAt: '2026-03-12T10:00:00.000Z' }),
    ]);

    await renderLoaded();

    const revert = vi.fn();
    const { items, onEventDrop } = latestCalendarProps();
    act(() => {
      onEventDrop({
        item: items[0],
        revert,
        start: new Date('2026-12-13T10:00:00.000Z'),
      });
    });

    expect(
      screen.getByRole('heading', { name: 'Publish at the new time?' }),
    ).toBeInTheDocument();
    expect(updateReleaseMock).not.toHaveBeenCalled();
  });

  it('reverts a published drag when republish is rejected', async () => {
    findReleasesMock.mockResolvedValue([
      release({
        status: ReleaseStatus.PUBLISHED,
        targets: [target({ executionState: TargetExecutionState.PUBLISHED })],
      }),
    ]);
    republishAtMock.mockRejectedValue(
      new Error('scheduledAt must be now or in the future.'),
    );

    await renderLoaded();

    const revert = vi.fn();
    const { items, onEventDrop } = latestCalendarProps();
    act(() => {
      onEventDrop({
        item: items[0],
        revert,
        start: new Date('2026-12-13T10:00:00.000Z'),
      });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Publish again' }));

    await waitFor(() => {
      expect(revert).toHaveBeenCalled();
    });
    expect(notifyErrorMock).toHaveBeenCalledWith(
      'scheduledAt must be now or in the future.',
    );
  });

  it('reverts the dragged event when the API rejects the new slot', async () => {
    updateReleaseMock.mockRejectedValue(
      new Error('Instagram is not publish-capable.'),
    );

    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'open:release-1' }));

    const revert = vi.fn();
    const { items, onEventDrop } = latestCalendarProps();
    act(() => {
      onEventDrop({
        item: items[0],
        revert,
        start: new Date('2026-12-13T10:00:00.000Z'),
      });
    });

    await waitFor(() => {
      expect(revert).toHaveBeenCalled();
    });
    expect(screen.getByTestId('drawer-error')).toHaveTextContent(
      'Instagram is not publish-capable.',
    );
    expect(notifyErrorMock).toHaveBeenCalledWith(
      'Instagram is not publish-capable.',
    );
  });

  it('reschedules a single target through the nested endpoint', async () => {
    updateTargetMock.mockResolvedValue(release());

    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'open:release-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reschedule target' }));

    await waitFor(() => {
      expect(updateTargetMock).toHaveBeenCalledWith('release-1', 'target-1', {
        scheduledDate: '2026-03-14T12:00:00.000Z',
      });
    });
  });

  it('expresses a manual retry as a transition back to scheduled', async () => {
    updateTargetMock.mockResolvedValue(release());

    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'open:release-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry target' }));

    await waitFor(() => {
      expect(updateTargetMock).toHaveBeenCalledWith('release-1', 'target-1', {
        executionState: TargetExecutionState.SCHEDULED,
      });
    });
  });

  it('replaces the release in place with whatever the server returned', async () => {
    updateReleaseMock.mockResolvedValue(
      release({ title: 'Campaign release (moved)' }),
    );

    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'open:release-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reschedule post' }));

    await waitFor(() => {
      expect(updateReleaseMock).toHaveBeenCalledWith('release-1', {
        scheduledDate: '2026-03-14T10:00:00.000Z',
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId('drawer-pending')).toHaveTextContent('idle');
      expect(latestCalendarProps().items).toMatchObject([
        { id: 'release-1', release: { title: 'Campaign release (moved)' } },
      ]);
    });
  });

  it('badges missing slots and leaves skipped or filled holes off the calendar', async () => {
    listSlotsMock.mockResolvedValue([
      calendarSlot({
        identityKey: 'missing-slot',
        state: CalendarSlotState.MISSING,
      }),
    ]);

    await renderLoaded();

    const { getEventBadge, items } = latestCalendarProps();
    const missingItem = items.find((item) => item.id === 'missing-slot');

    expect(missingItem).toBeDefined();
    expect(getEventBadge(missingItem as CalendarItemShape)).toEqual({
      label: 'missing',
      tone: 'muted',
    });
    expect(
      items.some(
        (item) =>
          item.status === CalendarSlotState.SKIPPED ||
          item.status === CalendarSlotState.FILLED,
      ),
    ).toBe(false);
  });

  it('skips a missing slot and drops it from the calendar', async () => {
    listSlotsMock.mockResolvedValue([calendarSlot({ identityKey: 'skip-me' })]);
    skipSlotMock.mockResolvedValue(
      calendarSlot({
        identityKey: 'skip-me',
        state: CalendarSlotState.SKIPPED,
      }),
    );

    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'open:skip-me' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));

    await waitFor(() => {
      expect(skipSlotMock).toHaveBeenCalledWith('skip-me');
    });
    await waitFor(() => {
      expect(
        latestCalendarProps().items.some((item) => item.id === 'skip-me'),
      ).toBe(false);
    });
  });

  it('writes an article slot into the article editor', async () => {
    listSlotsMock.mockResolvedValue([
      calendarSlot({
        format: PostCategory.ARTICLE,
        identityKey: 'article-slot',
      }),
    ]);
    writeSlotMock.mockResolvedValue(
      calendarSlot({
        format: PostCategory.ARTICLE,
        generatedItemId: 'article-slot-1',
        identityKey: 'article-slot',
        state: CalendarSlotState.FILLED,
      }),
    );

    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'open:article-slot' }));
    fireEvent.click(screen.getByRole('button', { name: 'Write' }));

    await waitFor(() => {
      expect(writeSlotMock).toHaveBeenCalledWith('article-slot');
    });
    expect(pushMock).toHaveBeenCalledWith(
      '/acme-org/acme-creator/publishing/posts/article-slot-1',
    );
  });

  it('confirms bulk generate with the missing-slot count before starting', async () => {
    const slotsReady = Promise.withResolvers<ICalendarSlot[]>();
    listSlotsMock.mockReturnValueOnce(slotsReady.promise);
    const slots = [
      calendarSlot({ identityKey: 'ghost-1' }),
      calendarSlot({
        identityKey: 'ghost-2',
        instant: '2026-03-12T12:00:00.000Z',
      }),
    ];
    generateBulkMock.mockResolvedValue({
      completed: [
        calendarSlot({ identityKey: 'ghost-1' }),
        calendarSlot({ identityKey: 'ghost-2' }),
      ],
      completedCount: 2,
      isCancelled: false,
      isCreditsExhausted: false,
      remainingCount: 0,
      remainingIdentityKeys: [],
    });
    openConfirmMock.mockImplementation(
      ({ onConfirm }: { onConfirm: () => void }) => {
        onConfirm();
      },
    );

    renderCalendarPage();
    queueMicrotask(() => slotsReady.resolve(slots));

    fireEvent.click(
      await screen.findByRole('button', { name: 'Generate missing (2)' }),
    );

    expect(openConfirmMock).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmLabel: 'Generate 2',
        label: 'Generate 2 missing slots?',
        message: expect.stringContaining('2 missing slots'),
      }),
    );
    await waitFor(() => {
      expect(generateBulkMock).toHaveBeenCalledWith(
        {
          confirmedCount: 2,
          identityKeys: ['ghost-1', 'ghost-2'],
        },
        expect.any(AbortSignal),
      );
    });
  });

  it('aggregates dense ghosts in month view instead of drawing each slot', async () => {
    listSlotsMock.mockResolvedValue(
      Array.from({ length: 12 }, (_, index) =>
        calendarSlot({
          identityKey: `ghost-${index}`,
          instant: `2026-03-12T${String(8 + index).padStart(2, '0')}:00:00.000Z`,
        }),
      ),
    );

    await renderLoaded();

    expect(
      latestCalendarProps().items.filter((item) => item.itemType === 'slot'),
    ).toHaveLength(12);

    act(() => {
      latestCalendarProps().onViewChange?.('month');
    });

    await waitFor(() => {
      const items = latestCalendarProps().items;
      expect(items.some((item) => item.itemType === 'slot')).toBe(false);
      expect(items.some((item) => item.id === 'day:2026-03-12')).toBe(true);
    });

    const aggregate = latestCalendarProps().items.find(
      (item) => item.id === 'day:2026-03-12',
    );
    expect(aggregate?.missingCount).toBe(12);
    expect(aggregate?.filledCount).toBe(0);
  });

  it('exposes Generate as a real button on a focused missing slot', async () => {
    listSlotsMock.mockResolvedValue([
      calendarSlot({ identityKey: 'missing-slot' }),
    ]);
    generateSlotMock.mockResolvedValue(
      calendarSlot({
        identityKey: 'missing-slot',
        state: CalendarSlotState.FILLED,
      }),
    );

    await renderLoaded();

    const generate = screen.getByRole('button', { name: 'Generate' });
    expect(generate).toBeVisible();
    fireEvent.click(generate);

    await waitFor(() => {
      expect(generateSlotMock).toHaveBeenCalledWith({
        identityKey: 'missing-slot',
      });
    });
  });
});

function calendarSlot(overrides: Partial<ICalendarSlot> = {}): ICalendarSlot {
  return {
    brandId: 'brand-123',
    cadenceId: 'cadence-1',
    credentialId: 'credential-1',
    format: PostCategory.REEL,
    generatedItemId: null,
    generatedItemType: null,
    id: overrides.identityKey ?? 'slot-1',
    identityKey: 'slot-1',
    instant: '2026-03-12T10:00:00.000Z',
    lastFailureReason: null,
    resolvedBrief: 'Ship in public',
    state: CalendarSlotState.MISSING,
    timezone: 'UTC',
    ...overrides,
  };
}
