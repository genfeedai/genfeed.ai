import '@testing-library/jest-dom/vitest';
import {
  CredentialPlatform,
  PageScope,
  PostStatus,
  ReleaseStatus,
  TargetExecutionState,
  TargetValidationState,
} from '@genfeedai/contracts';
import type { IPost, IReleaseGroup } from '@genfeedai/contracts/interfaces';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PublishingContentLibrary from '@/features/posts/library/publishing-content-library';
import ReleasePostsList from '@/features/posts/list/release-posts-list';

/** What the API holds. Every assertion reads the board or this, never a call. */
const server = vi.hoisted(() => ({
  confirm: null as {
    label: string;
    onConfirm: () => void | Promise<void>;
  } | null,
  isDown: false,
  notices: [] as string[],
  posts: [] as unknown[],
  releases: [] as { id: string }[],
  search: '',
  slots: {} as Record<string, string>,
}));

vi.mock('@services/content/release-groups.service', () => {
  const change = (id: string, patch: object) => {
    const updated = {
      ...server.releases.find((one) => one.id === id),
      ...patch,
      id,
    };
    server.releases = server.releases.map((one) =>
      one.id === id ? updated : one,
    );
    return Promise.resolve(updated);
  };
  return {
    ReleaseGroupsService: {
      getInstance: () => {
        if (server.isDown) throw new Error('Token unavailable');
        return {
          cancel: (id: string) => change(id, { status: 'cancelled' }),
          findAllPage: async () => ({
            hasNext: false,
            items: server.releases,
            page: 1,
            pageSize: 12,
            total: server.releases.length,
            totalPages: 1,
          }),
          getOne: async (id: string) =>
            server.releases.find((one) => one.id === id),
          republishAt: async (id: string, scheduledAt: string) => {
            const copy = {
              ...server.releases.find((one) => one.id === id),
              id: `${id}-again`,
              scheduledAt,
              status: 'scheduled',
              title: 'Second run',
            };
            server.releases = [copy, ...server.releases];
            return copy;
          },
          // Like the API: a date alone never changes the status.
          update: (
            id: string,
            { scheduledDate, ...rest }: { scheduledDate: string },
          ) => change(id, { ...rest, scheduledAt: scheduledDate }),
        };
      },
    },
  };
});

vi.mock('@services/content/posts.service', () => ({
  PostsService: {
    getInstance: () => ({ findAllPages: async () => server.posts }),
  },
}));
vi.mock('@services/content/articles.service', () => ({
  ArticlesService: { getInstance: () => ({ findAllPages: async () => [] }) },
}));
vi.mock('@services/content/newsletters.service', () => ({
  NewslettersService: { getInstance: () => ({ findAllPages: async () => [] }) },
}));
vi.mock('@services/organization/credentials.service', () => ({
  CredentialsService: {
    getInstance: () => ({
      findNextSlot: async (credentialId: string) => ({
        found: credentialId in server.slots,
        instant: server.slots[credentialId],
      }),
    }),
  },
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: (message: string) => server.notices.push(message),
      success: () => undefined,
    }),
  },
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (create: (token: string) => unknown) => async () =>
    create('token'),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    activeHref: (path: string) => path,
    href: (path: string) => `/acme/main${path}`,
    orgHref: (path: string) => path,
  }),
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-1',
    credentials: [],
    isReady: true,
    organizationId: 'org-1',
  }),
}));
vi.mock('@contexts/posts/posts-layout-context', () => {
  const layout = {
    setFiltersNode: () => undefined,
    setIsRefreshing: () => undefined,
    setLeadingNode: () => undefined,
    setRefresh: () => undefined,
    setViewToggleNode: () => undefined,
  };
  return { usePostsLayout: () => layout };
});
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({
      openConfirm: (config: NonNullable<typeof server.confirm>) => {
        server.confirm = config;
      },
    }),
  }),
);
vi.mock(
  '@/features/posts/hooks/use-confirm-post-removal/use-confirm-post-removal',
  () => ({ useConfirmPostRemoval: () => () => undefined }),
);
vi.mock('@/features/posts/release/release-detail-drawer', () => ({
  default: () => null,
}));
vi.mock('@/features/posts/detail/PostDetailPanel', () => ({
  default: () => null,
}));
vi.mock('@/features/posts/rail/release-rail-accounts', () => ({
  default: () => null,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/main/publishing/posts',
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(server.search),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useFormatter: () => ({ dateTime: (date: Date) => date.toISOString() }),
    useLocale: () => 'en',
    useTranslations: translateFromCatalog,
  };
});

const FIVE_COLUMNS = ['Needs you', 'Draft', 'Review', 'Scheduled', 'Published'];

function release(overrides: Partial<IReleaseGroup> = {}): IReleaseGroup {
  return {
    baseContent: 'First line of copy',
    createdAt: '2026-01-01T00:00:00.000Z',
    id: 'release-1',
    scheduledAt: '2030-12-12T10:00:00.000Z',
    status: ReleaseStatus.DRAFT,
    targets: [
      {
        credentialId: 'credential-1',
        executionState: TargetExecutionState.DRAFT,
        id: 'target-1',
        platform: CredentialPlatform.INSTAGRAM,
      },
    ],
    timezone: 'UTC',
    title: 'Launch post',
    ...overrides,
  } as IReleaseGroup;
}

function liveRelease(): IReleaseGroup {
  return release({
    status: ReleaseStatus.PUBLISHED,
    targets: [
      {
        credentialId: 'credential-1',
        executionState: TargetExecutionState.PUBLISHED,
        id: 'target-1',
        platform: CredentialPlatform.INSTAGRAM,
      },
    ] as IReleaseGroup['targets'],
  });
}

const column = (name: string) => screen.getByRole('region', { name });

function card(title: string): HTMLElement {
  const article = screen.getByText(title).closest('article');
  if (!article) throw new Error(`No card for ${title}`);
  return article;
}

/** Like a browser: a column that does not accept the drag gets no drop. */
function drag(title: string, to: string) {
  const dataTransfer = { setData: () => undefined };
  fireEvent.dragStart(card(title), { dataTransfer });
  const isRefusedByBrowser = fireEvent.dragOver(column(to), { dataTransfer });
  if (!isRefusedByBrowser) fireEvent.drop(column(to), { dataTransfer });
  fireEvent.dragEnd(card(title), { dataTransfer });
}

function renderPage(page: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{page}</QueryClientProvider>,
  );
}

const PAGES: [string, () => ReactNode][] = [
  ['Posts page', () => <PublishingContentLibrary />],
  [
    'campaign page',
    () => (
      <ReleasePostsList
        campaignId="campaign-1"
        scope={PageScope.PUBLISHING}
        search=""
        sort="createdAt: -1"
      />
    ),
  ],
];

beforeEach(() => {
  server.confirm = null;
  server.isDown = false;
  server.notices = [];
  server.posts = [];
  server.releases = [];
  server.search = 'view=board';
  server.slots = {};
});

describe.each(PAGES)('Posts board on the %s', (_name, page) => {
  it('shows the five columns in order, each with a count and its own words, without a post', async () => {
    renderPage(page());
    expect(await screen.findByText('No drafts')).toBeVisible();
    expect(
      screen
        .getAllByRole('region')
        .map((region) => region.getAttribute('aria-label')),
    ).toEqual(FIVE_COLUMNS);
    for (const [name, text] of [
      ['Needs you', 'Nothing needs you'],
      ['Draft', 'No drafts'],
      ['Review', 'Nothing to review'],
      ['Scheduled', 'Nothing scheduled'],
      ['Published', 'Nothing published yet'],
    ]) {
      expect(within(column(name)).getByText(text)).toBeVisible();
      expect(within(column(name)).getByText('0')).toBeVisible();
    }
  });

  it('keeps the way to Approvals on the Review column', async () => {
    renderPage(page());
    expect(
      await screen.findByRole('link', { name: 'Open review queue' }),
    ).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/acme\/main\/publishing\/.*approvals/),
    );
  });

  it('shows a post in flight under Scheduled and an unknown status under Other, by name', async () => {
    server.releases = [
      release({
        id: 'moving',
        status: ReleaseStatus.PUBLISHING,
        title: 'Going out',
      }),
      release({
        id: 'odd',
        status: 'on_hold' as ReleaseStatus,
        title: 'Odd one',
      }),
    ];
    renderPage(page());
    await screen.findByText('Going out');
    expect(within(column('Scheduled')).getByText('Publishing')).toBeVisible();
    expect(card('Going out')).toHaveAttribute('draggable', 'false');
    expect(column('Other')).toContainElement(card('Odd one'));
    expect(card('Odd one')).toHaveTextContent(/on hold/i);
    expect(screen.queryByRole('region', { name: 'Cancelled' })).toBeNull();
  });

  it('names the channel that needs a check, on its own icon too', async () => {
    const [target] = release().targets ?? [];
    server.releases = [
      release({
        targets: [
          { ...target, validationState: TargetValidationState.VALID },
          {
            ...target,
            credentialId: 'credential-2',
            id: 'target-2',
            platform: CredentialPlatform.LINKEDIN,
            validationState: TargetValidationState.WARNING,
          },
        ] as IReleaseGroup['targets'],
      }),
    ];
    renderPage(page());
    await screen.findByText('Launch post');
    const shown = within(card('Launch post'));
    expect(shown.getByText('Check LinkedIn')).toBeVisible();
    expect(
      shown.getByRole('img', { name: 'LinkedIn: needs a check' }),
    ).toBeVisible();
    expect(shown.getByRole('img', { name: 'Instagram' })).toBeVisible();
  });

  it('schedules a draft dropped on Scheduled at the date it already has', async () => {
    server.releases = [release()];
    renderPage(page());
    await screen.findByText('Launch post');
    drag('Launch post', 'Scheduled');
    await waitFor(() =>
      expect(column('Scheduled')).toContainElement(card('Launch post')),
    );
    expect(server.releases).toMatchObject([
      { scheduledAt: '2030-12-12T10:00:00.000Z', status: 'scheduled' },
    ]);
    expect(server.notices).toEqual([]);
  });

  it.each(['Needs you', 'Review', 'Published', 'Draft'])(
    'refuses a drop on %s and says so',
    async (name) => {
      server.releases = [release({ status: ReleaseStatus.SCHEDULED })];
      renderPage(page());
      await screen.findByText('Launch post');
      drag('Launch post', name);
      expect(server.notices).toEqual([
        "That column can't be changed by dragging a card",
      ]);
      expect(column('Scheduled')).toContainElement(card('Launch post'));
      expect(server.releases).toMatchObject([{ status: 'scheduled' }]);
    },
  );

  it('refuses to schedule a post that has no date', async () => {
    server.releases = [release({ scheduledAt: undefined })];
    renderPage(page());
    await screen.findByText('Launch post');
    drag('Launch post', 'Scheduled');
    expect(server.notices).toEqual([
      'That release has no scheduled date to move to',
    ]);
    expect(server.releases).toMatchObject([{ status: 'draft' }]);
  });

  it('asks before a live post goes out again', async () => {
    server.releases = [liveRelease()];
    renderPage(page());
    await screen.findByText('Launch post');

    drag('Launch post', 'Scheduled');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(server.releases).toHaveLength(1);

    drag('Launch post', 'Scheduled');
    fireEvent.click(
      await screen.findByRole('button', { name: 'Publish again' }),
    );
    expect(await screen.findByText('Second run')).toBeInTheDocument();
    expect(server.releases).toMatchObject([
      { id: 'release-1-again', status: 'scheduled' },
      { id: 'release-1', status: 'published' },
    ]);
  });

  it('schedules each selected post at its own next free slot', async () => {
    server.slots = {
      'credential-1': '2031-01-01T09:00:00.000Z',
      'credential-2': '2031-01-02T09:00:00.000Z',
    };
    const second = release({ id: 'release-2', title: 'Second post' });
    server.releases = [
      release(),
      {
        ...second,
        targets: (second.targets ?? []).map((target) => ({
          ...target,
          credentialId: 'credential-2',
          id: 'target-2',
        })),
      },
    ];
    renderPage(page());
    fireEvent.click(
      await screen.findByRole('checkbox', { name: 'Select Launch post' }),
    );
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Select Second post' }),
    );
    expect(screen.getByText('2 selected')).toBeVisible();
    fireEvent.click(
      screen.getByRole('button', { name: 'Schedule at next slot' }),
    );
    await waitFor(() =>
      expect(within(column('Scheduled')).getAllByRole('article')).toHaveLength(
        2,
      ),
    );
    expect(server.releases).toMatchObject([
      {
        id: 'release-1',
        scheduledAt: '2031-01-01T09:00:00.000Z',
        status: 'scheduled',
      },
      {
        id: 'release-2',
        scheduledAt: '2031-01-02T09:00:00.000Z',
        status: 'scheduled',
      },
    ]);
    await waitFor(() => expect(screen.queryByText('2 selected')).toBeNull());
  });

  it('says so when a channel has no free slot and leaves the post alone', async () => {
    server.releases = [release()];
    renderPage(page());
    fireEvent.click(
      await screen.findByRole('checkbox', { name: 'Select Launch post' }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Schedule at next slot' }),
    );
    await waitFor(() =>
      expect(server.notices).toEqual([
        "Couldn't schedule that release at the next available slot",
      ]),
    );
    expect(server.releases).toMatchObject([{ status: 'draft' }]);
  });

  it('starts a paused post again at its next free slot', async () => {
    server.slots = { 'credential-1': '2031-01-01T09:00:00.000Z' };
    server.releases = [release({ status: ReleaseStatus.PAUSED })];
    renderPage(page());
    fireEvent.click(
      await screen.findByRole('checkbox', { name: 'Select Launch post' }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Schedule at next slot' }),
    );
    await waitFor(() =>
      expect(server.releases).toMatchObject([
        { scheduledAt: '2031-01-01T09:00:00.000Z', status: 'scheduled' },
      ]),
    );
  });

  it('never schedules a post that waits for approval', async () => {
    server.slots = { 'credential-1': '2031-01-01T09:00:00.000Z' };
    server.releases = [release()];
    server.posts = [
      {
        createdAt: '2026-08-08T10:00:00.000Z',
        groupId: 'release-1',
        id: 'target-1',
        reviewItemId: 'review-1',
        status: PostStatus.DRAFT,
      },
    ];
    renderPage(page());
    await screen.findByText('Launch post');
    await waitFor(() =>
      expect(column('Review')).toContainElement(card('Launch post')),
    );
    drag('Launch post', 'Scheduled');
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Select Launch post' }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Schedule at next slot' }),
    );
    await waitFor(() =>
      expect(server.notices).toEqual([
        'That post is waiting for approval. Approve it first',
        'That post is waiting for approval. Approve it first',
      ]),
    );
    expect(server.releases).toMatchObject([
      { scheduledAt: '2030-12-12T10:00:00.000Z', status: 'draft' },
    ]);
  });

  it.each([
    [
      'a draft whose date has passed',
      { scheduledAt: '2020-01-01T10:00:00.000Z' },
    ],
    ['a failed post', { status: ReleaseStatus.FAILED }],
  ])(
    'asks for a new date before %s is scheduled by a drag',
    async (_case, overrides) => {
      server.releases = [release(overrides)];
      renderPage(page());
      await screen.findByText('Launch post');
      drag('Launch post', 'Scheduled');
      expect(server.notices).toEqual(['Pick a new date for that post first']);
      expect(server.releases).toEqual([release(overrides)]);
    },
  );

  it('does not give a cancelled post a new slot', async () => {
    server.slots = { 'credential-1': '2031-01-01T09:00:00.000Z' };
    server.releases = [release({ status: ReleaseStatus.CANCELLED })];
    renderPage(page());
    fireEvent.click(
      await screen.findByRole('checkbox', { name: 'Select Launch post' }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Schedule at next slot' }),
    );
    await waitFor(() =>
      expect(server.notices).toEqual(["That release can't be moved right now"]),
    );
    expect(server.releases).toMatchObject([
      { scheduledAt: '2030-12-12T10:00:00.000Z', status: 'cancelled' },
    ]);
  });

  it('offers no move for a post without a release of its own', async () => {
    // The API lists such a post as a release under the post's own id.
    const lone = release({ id: 'target-1' });
    server.releases = [lone];
    renderPage(page());
    await screen.findByText('Launch post');
    expect(card('Launch post')).toHaveAttribute('draggable', 'false');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('asks before it cancels, and names how many posts', async () => {
    server.releases = [
      release(),
      release({ id: 'release-2', title: 'Second post' }),
    ];
    renderPage(page());
    for (const title of ['Launch post', 'Second post']) {
      fireEvent.click(
        await screen.findByRole('checkbox', { name: `Select ${title}` }),
      );
    }
    fireEvent.click(screen.getByRole('button', { name: 'Cancel posts' }));
    expect(server.confirm?.label).toBe('Cancel 2 posts?');
    expect(server.releases).toMatchObject([
      { status: 'draft' },
      { status: 'draft' },
    ]);
    await act(async () => server.confirm?.onConfirm());
    await waitFor(() =>
      expect(within(column('Cancelled')).getAllByRole('article')).toHaveLength(
        2,
      ),
    );
  });

  it('cancels the selected posts, which keeps them under Cancelled', async () => {
    server.releases = [release({ status: ReleaseStatus.SCHEDULED })];
    renderPage(page());
    fireEvent.click(
      await screen.findByRole('checkbox', { name: 'Select Launch post' }),
    );
    expect(screen.queryByRole('region', { name: 'Cancelled' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel posts' }));
    await act(async () => server.confirm?.onConfirm());
    await waitFor(() =>
      expect(column('Cancelled')).toContainElement(card('Launch post')),
    );
  });

  it('keeps the selection when the change could not start', async () => {
    server.releases = [release()];
    renderPage(page());
    fireEvent.click(
      await screen.findByRole('checkbox', { name: 'Select Launch post' }),
    );
    server.isDown = true;
    fireEvent.click(screen.getByRole('button', { name: 'Cancel posts' }));
    act(() => void server.confirm?.onConfirm());
    expect(screen.getByRole('button', { name: 'Cancel posts' })).toBeDisabled();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Cancel posts' }),
      ).toBeEnabled(),
    );
    expect(server.notices).toHaveLength(1);
    expect(
      screen.getByRole('checkbox', { name: 'Select Launch post' }),
    ).toBeChecked();
    expect(server.releases).toMatchObject([{ status: 'draft' }]);
  });
});

describe('Posts board cards', () => {
  const post = (overrides: Partial<IPost>) =>
    ({
      createdAt: '2026-08-08T10:00:00.000Z',
      description: 'Lone post',
      id: 'post-1',
      status: PostStatus.DRAFT,
      ...overrides,
    }) as IPost;

  it('says a post has no channel yet, and offers no selection for a lone post', async () => {
    server.posts = [post({})];
    renderPage(<PublishingContentLibrary />);
    await screen.findByText('Lone post');
    expect(within(card('Lone post')).getByText('No channel yet')).toBeVisible();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('says why a failed post needs its owner', async () => {
    server.posts = [
      post({
        platform: CredentialPlatform.LINKEDIN,
        status: PostStatus.FAILED,
        targetError: {
          code: 'unknown',
          isRetryable: true,
          message: 'Upload stopped',
        },
      } as Partial<IPost>),
    ];
    renderPage(<PublishingContentLibrary />);
    await screen.findByText('Lone post');
    expect(column('Needs you')).toContainElement(card('Lone post'));
    expect(card('Lone post')).toHaveTextContent('Failed: Upload stopped');
  });

  it('does not blame a limit of the owner when X refuses our own app', async () => {
    server.posts = [
      post({
        platform: CredentialPlatform.TWITTER,
        status: PostStatus.FAILED,
        targetError: {
          code: 'provider_credits_depleted',
          isRetryable: false,
          message: 'Genfeed could not post to X. Nothing was published.',
        },
      } as Partial<IPost>),
    ];
    renderPage(<PublishingContentLibrary />);
    await screen.findByText('Lone post');
    expect(card('Lone post')).toHaveTextContent(
      'Failed: posting to X was unavailable',
    );
  });

  it('keeps the columns when a filter matches nothing', async () => {
    server.search = 'view=board&status=published';
    server.posts = [post({})];
    renderPage(<PublishingContentLibrary />);
    expect(await screen.findByText('No matching posts')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeVisible();
    expect(screen.getAllByRole('region')).toHaveLength(FIVE_COLUMNS.length);
  });
});
