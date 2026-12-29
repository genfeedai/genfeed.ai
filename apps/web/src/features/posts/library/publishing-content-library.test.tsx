import '@testing-library/jest-dom/vitest';
import {
  ArticleCategory,
  Platform,
  PostFormat,
  PostStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PublishingContentLibrary from '@/features/posts/library/publishing-content-library';

const mocks = vi.hoisted(() => ({
  queryData: null as unknown,
  queryOptions: [] as Array<{ enabled?: boolean }>,
  updateTarget: vi.fn(),
  retry: vi.fn(),
  reopen: vi.fn(),
  cancel: vi.fn(),
  publishNow: vi.fn(),
  confirmPostRemoval: vi.fn(),
  openConfirm: vi.fn(),
  getOne: vi.fn(),
  refetch: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  search: '',
  setFiltersNode: vi.fn(),
  setLeadingNode: vi.fn(),
  setViewToggleNode: vi.fn(),
  setOverflowNode: vi.fn(),
  setIsRefreshing: vi.fn(),
  setRefresh: vi.fn(),
}));

const collections = {
  articles: [
    {
      category: ArticleCategory.TUTORIAL,
      createdAt: '2026-08-07T10:00:00.000Z',
      id: 'article-1',
      label: 'Launch guide',
      status: 'PUBLISHED',
      summary: 'Long-form launch plan',
    },
  ],
  newsletters: [
    {
      createdAt: '2026-08-06T10:00:00.000Z',
      id: 'newsletter-1',
      label: 'Founder weekly',
      status: 'ready_for_review',
      summary: 'This week in operations',
      topic: 'Operations',
    },
  ],
  posts: [
    {
      createdAt: '2026-08-08T10:00:00.000Z',
      description: 'Social launch copy',
      id: 'post-1',
      platform: Platform.INSTAGRAM,
      status: PostStatus.SCHEDULED,
    },
  ],
};

vi.mock('@/features/posts/release/release-detail-drawer', () => ({
  default: () => null,
}));

vi.mock('@/features/posts/detail/PostDetailPanel', () => ({
  default: () => null,
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
  }),
}));

vi.mock('@contexts/posts/posts-layout-context', () => ({
  usePostsLayout: () => ({
    setFiltersNode: mocks.setFiltersNode,
    setLeadingNode: mocks.setLeadingNode,
    setViewToggleNode: mocks.setViewToggleNode,
    setOverflowNode: mocks.setOverflowNode,
    setIsRefreshing: mocks.setIsRefreshing,
    setRefresh: mocks.setRefresh,
  }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    getOne: mocks.getOne,
    updateTarget: mocks.updateTarget,
    retry: mocks.retry,
    reopen: mocks.reopen,
    cancel: mocks.cancel,
    publishNow: mocks.publishNow,
  }),
}));

vi.mock(
  '@/features/posts/hooks/use-confirm-post-removal/use-confirm-post-removal',
  () => ({ useConfirmPostRemoval: () => mocks.confirmPostRemoval }),
);

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({
      closeConfirm: vi.fn(),
      openConfirm: mocks.openConfirm,
    }),
  }),
);

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useFormatter: () => ({ dateTime: (date: Date) => date.toISOString() }),
    useLocale: () => 'en',
    useTranslations: (namespace: string) =>
      namespace === 'ui.emptyStates.posts' ||
      namespace === 'ui.listTotals' ||
      namespace === 'pages.posts.board' ||
      namespace === 'pages.posts.contentLibrary'
        ? translateFromCatalog(namespace)
        : (key: string) => key,
  };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/acme/main${path}`,
    orgHref: (path: string) => `/acme/~${path}`,
    activeHref: (path: string) => `/acme/brand${path}`,
  }),
}));

vi.mock('@/features/posts/list/captured-posts-list', () => ({
  default: (props: { platform?: string; search: string }) => (
    <div
      data-platform={props.platform ?? ''}
      data-search={props.search}
      data-testid="captured-posts-list"
    />
  ),
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    cancelQueries: async () => undefined,
    refetchQueries: vi.fn(),
    setQueriesData: (_: unknown, update: (data: unknown) => unknown) => {
      mocks.queryData = update(mocks.queryData);
    },
  }),
  useQuery: (options: { enabled?: boolean }) => {
    mocks.queryOptions.push(options);
    return {
      data: mocks.queryData,
      error: null,
      isFetching: false,
      isLoading: false,
      refetch: mocks.refetch,
    };
  },
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/main/publishing/posts',
  useRouter: () => ({
    push: mocks.push,
    replace: mocks.replace,
  }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

describe('PublishingContentLibrary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getOne.mockImplementation(async (id: string) => ({
      id,
      status: 'updated',
    }));
    mocks.queryData = collections;
    mocks.search = 'view=list';
    mocks.queryOptions = [];
  });

  it('starts on the board, groups all results once and switches to list without clearing filters', async () => {
    mocks.search = 'search=launch';
    render(<PublishingContentLibrary />);
    expect(
      within(screen.getByRole('region', { name: 'Scheduled' })).getByText(
        'Social launch copy',
      ),
    ).toBeVisible();
    expect(
      within(screen.getByRole('region', { name: 'Published' })).getByText(
        'Launch guide',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
    render(mocks.setViewToggleNode.mock.lastCall?.[0]);
    await userEvent.click(
      screen.getByRole('button', { name: /label: board/i }),
    );
    await userEvent.click(screen.getByRole('menuitemradio', { name: /list/i }));
    expect(mocks.replace.mock.lastCall?.[0]).toContain(
      'search=launch&view=list',
    );
  });

  it('keeps the full queue on the board and puts the next scheduled post first', () => {
    mocks.search = '';
    mocks.queryData = {
      ...collections,
      posts: Array.from({ length: 18 }, (_, i) => ({
        ...collections.posts[0],
        id: `queued-${i}`,
        description: `Queue ${i}`,
        scheduledDate: new Date(1900000000000 - i * 60000).toISOString(),
      })),
    };
    render(<PublishingContentLibrary />);
    const lane = within(screen.getByRole('region', { name: 'Scheduled' }));
    expect(lane.getByText('18')).toBeVisible();
    expect(lane.getAllByRole('link')).toHaveLength(15);
    fireEvent.click(lane.getByRole('button', { name: 'Show more' }));
    expect(lane.getAllByRole('link')).toHaveLength(18);
    expect(lane.getAllByRole('link')[0]).toHaveTextContent('Queue 17');
    expect(lane.getAllByRole('time')[0]).toBeVisible();
  });

  it('labels a published card its network no longer has', () => {
    mocks.search = '';
    mocks.queryData = {
      ...collections,
      posts: ['gone', 'live'].map((id) => ({
        ...collections.posts[0],
        description: `Post ${id}`,
        id,
        removedFromPlatformAt:
          id === 'gone' ? '2026-12-24T12:00:00.000Z' : null,
      })),
    };
    render(<PublishingContentLibrary />);
    const badges = screen.getAllByText('removed.label');
    expect(badges).toHaveLength(1);
    expect(badges[0]?.closest('article')).toHaveTextContent('Post gone');
  });

  it('keeps the selected row on page two when its inspector opens', () => {
    mocks.search = 'view=list&page=2';
    mocks.queryData = {
      articles: [],
      newsletters: [],
      posts: Array.from({ length: 16 }, (_, i) => ({
        ...collections.posts[0],
        id: `test-${i}`,
        description: `Audit row ${i}`,
        createdAt: new Date(1800000000000 - i * 60000).toISOString(),
      })),
    };
    const view = render(<PublishingContentLibrary />);
    const row = screen
      .getByRole('link', { name: 'Open Audit row 15' })
      .closest('tr');
    if (!row) throw new Error('Missing publishing row');
    fireEvent.click(row);
    const url = new URL(
      mocks.replace.mock.lastCall?.[0],
      'https://example.test',
    );
    expect(url.searchParams.get('post')).toBe('test-15');
    expect(url.searchParams.get('page')).toBe('2');
    mocks.search = url.search;
    view.rerender(<PublishingContentLibrary />);
    expect(
      screen.getByRole('link', { name: 'Open Audit row 15' }),
    ).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Open Audit row 0' })).toBeNull();
  });
  it('renders the federated rows and registers the filter toolbar', async () => {
    render(<PublishingContentLibrary />);

    expect(
      screen.getByRole('link', { name: 'Open Social launch copy' }),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Open Launch guide' }),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Open Founder weekly' }),
    ).toBeVisible();
    expect(screen.getByText('3 posts')).toBeVisible();

    await waitFor(() => expect(mocks.setLeadingNode).toHaveBeenCalled());
  });

  it('counts a single post in the singular', () => {
    mocks.queryData = {
      articles: [],
      newsletters: [],
      posts: [collections.posts[0]],
      releases: [],
    };
    render(<PublishingContentLibrary />);

    expect(screen.getByText('1 post')).toBeVisible();
  });

  it('offers the Source filter on an empty workspace', async () => {
    mocks.queryData = {
      articles: [],
      newsletters: [],
      posts: [],
      releases: [],
    };

    render(<PublishingContentLibrary />);

    await waitFor(() => expect(mocks.setLeadingNode).toHaveBeenCalled());
    const search = mocks.setLeadingNode.mock.calls
      .map(([node]) => node)
      .findLast(Boolean);
    render(search);

    await userEvent.click(screen.getByRole('button', { name: 'menu' }));

    expect(
      await screen.findByRole('menuitem', { name: /sourceAria/ }),
    ).toBeVisible();
  });

  it('lists captured posts instead of the library for the Extension source', () => {
    mocks.search = 'view=list&source=extension&platform=twitter&search=launch';

    render(<PublishingContentLibrary />);

    const captured = screen.getByTestId('captured-posts-list');
    expect(captured).toHaveAttribute('data-search', 'launch');
    expect(captured).toHaveAttribute('data-platform', 'twitter');
    expect(
      screen.queryByRole('link', { name: 'Open Social launch copy' }),
    ).not.toBeInTheDocument();
    expect(mocks.queryOptions.every((options) => !options.enabled)).toBe(true);
    expect(mocks.setRefresh).not.toHaveBeenCalled();
  });

  it('keeps the library for unknown source values', () => {
    mocks.search = 'view=list&source=bogus';

    render(<PublishingContentLibrary />);

    expect(screen.queryByTestId('captured-posts-list')).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open Social launch copy' }),
    ).toBeVisible();
  });

  it('drops the Type column and tags only non-plain formats', () => {
    render(<PublishingContentLibrary />);

    expect(
      screen.queryByRole('columnheader', { name: 'Type' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Social post')).not.toBeInTheDocument();
    expect(screen.getAllByText('Article').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Newsletter').length).toBeGreaterThan(0);
    expect(screen.queryByText('Thread')).not.toBeInTheDocument();
  });

  it('leads a post row with its target account avatar and a thread tag', () => {
    mocks.queryData = {
      ...collections,
      posts: [
        {
          createdAt: '2026-08-08T10:00:00.000Z',
          credential: {
            externalHandle: 'acme_x',
            id: 'cred-x',
            platform: Platform.TWITTER,
          },
          description: 'Thread opener',
          format: PostFormat.THREAD,
          id: 'post-thread',
          platform: Platform.TWITTER,
          status: PostStatus.SCHEDULED,
        },
      ],
    };

    render(<PublishingContentLibrary />);

    expect(screen.getAllByText('Thread').length).toBeGreaterThan(0);
    expect(screen.getByTitle('@acme_x')).toBeInTheDocument();
  });

  it.each([
    ['Social launch copy', '/publishing/posts/post-1'],
    ['Launch guide', '/publishing/posts/article-1'],
    ['Founder weekly', '/newsletter/issues/newsletter-1'],
  ])('opens %s through its canonical editor route', (title, route) => {
    render(<PublishingContentLibrary />);

    expect(screen.getByRole('link', { name: `Open ${title}` })).toHaveAttribute(
      'href',
      `/acme/main${route}`,
    );
  });

  it('hides the column header, keeps it for screen readers, and offers no header sort', () => {
    render(<PublishingContentLibrary />);

    // Content and status read for themselves; order is a Filters choice.
    const headers = screen
      .getAllByRole('columnheader')
      .map((header) => header.textContent);
    expect(headers.slice(0, 2)).toEqual(['Content', 'Status']);
    expect(screen.getAllByRole('columnheader')[0].closest('thead')).toHaveClass(
      'sr-only',
    );
    expect(
      screen.queryByRole('columnheader', { name: 'Date' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('columnheader', { name: 'Created' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Content' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Status' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the time in the status badge: when a post went out, none for a draft', () => {
    mocks.queryData = {
      ...collections,
      posts: [
        {
          createdAt: '2026-08-08T10:00:00.000Z',
          description: 'Went out',
          id: 'post-published',
          platform: Platform.TWITTER,
          publishedAt: '2026-08-09T12:00:00.000Z',
          status: PostStatus.PUBLIC,
        },
        {
          createdAt: '2026-08-08T10:00:00.000Z',
          description: 'Still a draft',
          id: 'post-draft',
          platform: Platform.TIKTOK,
          status: PostStatus.DRAFT,
        },
      ],
    };
    render(<PublishingContentLibrary />);

    const publishedRow = screen
      .getByRole('link', { name: 'Open Went out' })
      .closest('tr') as HTMLElement;
    const draftRow = screen
      .getByRole('link', { name: 'Open Still a draft' })
      .closest('tr') as HTMLElement;
    expect(
      within(publishedRow).getAllByText('published')[0]?.closest('time'),
    ).toHaveAttribute('dateTime', '2026-08-09T12:00:00.000Z');
    expect(within(draftRow).queryByText('scheduled')).toBeNull();
    expect(within(draftRow).queryByText('published')).toBeNull();
    expect(
      screen.queryByRole('columnheader', { name: /Date/ }),
    ).not.toBeInTheDocument();
  });

  it('keeps the row tinted while its detail is open in the context sidebar', () => {
    mocks.search = 'view=list&post=post-1';
    render(<PublishingContentLibrary />);

    expect(
      screen
        .getByRole('link', { name: 'Open Social launch copy' })
        .closest('tr'),
    ).toHaveClass('bg-accent');
    expect(
      screen.getByRole('link', { name: 'Open Launch guide' }).closest('tr'),
    ).not.toHaveClass('bg-accent');
  });

  it("opens a release title in its first channel's post editor", () => {
    mocks.queryData = {
      ...collections,
      releases: [
        {
          baseContent: 'Cross-posted launch update',
          createdAt: '2026-08-09T10:00:00.000Z',
          id: 'release-1',
          status: 'scheduled',
          targets: [{ id: 'release-post-1', platform: Platform.INSTAGRAM }],
          title: 'Launch update release',
        } as unknown as IReleaseGroup,
      ],
    };

    render(<PublishingContentLibrary />);

    expect(
      screen.getByRole('link', { name: 'Open Launch update release' }),
    ).toHaveAttribute('href', '/acme/main/publishing/posts/release-post-1');
  });

  it('keeps the leading search tied to the URL, with the filters inside it and none on the right', async () => {
    mocks.search = 'view=list&status=draft&search=launch&page=3';
    render(<PublishingContentLibrary />);
    const [search] = mocks.setLeadingNode.mock.calls.at(-1) ?? [];
    expect(mocks.setFiltersNode).not.toHaveBeenCalledWith(expect.anything());
    const leading = render(search);
    expect(leading.getByRole('button', { name: /menu/ })).toBeVisible();
    const input = leading.getByPlaceholderText('toolbar.searchPlaceholder');
    expect(input).toHaveValue('launch');
    fireEvent.change(input, { target: { value: 'updated' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(mocks.replace).toHaveBeenCalled());
    const url = new URL(
      mocks.replace.mock.calls.at(-1)?.[0],
      'https://example.test',
    );
    expect(url.searchParams.get('search')).toBe('updated');
    expect(url.searchParams.get('status')).toBe('draft');
    expect(url.searchParams.has('page')).toBe(false);
  });

  it('combines multiple statuses with the channel', () => {
    mocks.search = 'view=list&status=published&status=draft&platform=web';
    render(<PublishingContentLibrary />);
    expect(
      screen.getByRole('link', { name: 'Open Launch guide' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('link', { name: 'Open Founder weekly' }),
    ).not.toBeInTheDocument();
  });

  it('shows refusals under Needs you once without offering a failed-delivery retry', () => {
    const paused = {
      ...collections.posts[0],
      status: PostStatus.DRAFT,
      targetExecutionState: TargetExecutionState.PAUSED,
    };
    mocks.queryData = {
      articles: [],
      newsletters: [],
      posts: [
        {
          ...paused,
          id: 'stopped',
          description: 'Stopped post',
          targetError: {
            code: 'schedule_approval_refused',
            isRetryable: false,
            message: 'Needs approval.',
          },
        },
        { ...paused, id: 'manual', description: 'Manually paused' },
      ],
    };
    render(<PublishingContentLibrary />);
    const section = within(screen.getByRole('region', { name: 'needsYou' }));
    expect(
      section.getByRole('link', { name: 'Open Stopped post' }),
    ).toBeVisible();
    expect(
      section.queryByRole('link', { name: 'Open Manually paused' }),
    ).not.toBeInTheDocument();
    expect(
      section.queryByRole('button', { name: 'retry' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('link', { name: 'Open Stopped post' }),
    ).toHaveLength(1);
  });

  it('lists failed posts under Needs you and every post once', () => {
    mocks.queryData = {
      articles: [],
      newsletters: [],
      posts: [
        {
          ...collections.posts[0],
          id: 'failed',
          description: 'Failed post',
          status: PostStatus.FAILED,
        },
        {
          ...collections.posts[0],
          id: 'soon',
          description: 'Soon post',
          scheduledDate: new Date(Date.now() + 3600000).toISOString(),
        },
      ],
    };
    render(<PublishingContentLibrary />);
    const attention = within(screen.getByRole('region', { name: 'needsYou' }));
    expect(
      attention.getByRole('link', { name: 'Open Failed post' }),
    ).toBeVisible();
    expect(attention.getByRole('button', { name: 'retry' })).toBeVisible();
    expect(
      attention.queryByRole('link', { name: 'Open Soon post' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('link', { name: 'Open Failed post' }),
    ).toHaveLength(1);
    expect(
      screen.getAllByRole('link', { name: 'Open Soon post' }),
    ).toHaveLength(1);
  });

  it('keeps a rejected standalone post available for editing without offering retry', () => {
    mocks.queryData = {
      articles: [],
      newsletters: [],
      posts: [
        {
          ...collections.posts[0],
          id: 'rejected',
          description: 'Rejected post',
          status: PostStatus.FAILED,
          targetError: {
            code: 'content_rejected',
            isRetryable: false,
            message: 'Edit the post',
          },
        },
      ],
    };
    render(<PublishingContentLibrary />);
    const section = within(screen.getByRole('region', { name: 'needsYou' }));
    expect(
      section.getByRole('link', { name: 'Open Rejected post' }),
    ).toBeVisible();
    expect(
      section.queryByRole('button', { name: 'retry' }),
    ).not.toBeInTheDocument();
  });

  it('has no Needs you section when nothing failed', () => {
    mocks.queryData = {
      articles: [],
      newsletters: [],
      posts: [
        {
          ...collections.posts[0],
          id: 'soon',
          description: 'Soon post',
          scheduledDate: new Date(Date.now() + 3600000).toISOString(),
        },
      ],
    };
    render(<PublishingContentLibrary />);
    expect(
      screen.queryByRole('region', { name: 'needsYou' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Soon post' })).toBeVisible();
  });

  it('retries eligible failed targets and skips readiness-blocked channels', async () => {
    mocks.queryData = {
      articles: [],
      newsletters: [],
      posts: [],
      releases: [
        {
          id: 'release-retry',
          title: 'Retry release',
          createdAt: '2026-09-28T12:00:00Z',
          status: 'failed',
          targets: [
            {
              id: 'blocked',
              platform: Platform.INSTAGRAM,
              executionState: TargetExecutionState.FAILED,
              readiness: { canSchedule: false },
            },
            {
              id: 'duplicate',
              platform: Platform.TWITTER,
              executionState: TargetExecutionState.FAILED,
              error: {
                code: 'duplicate_content',
                isRetryable: false,
                message: 'Already published',
              },
            },
            {
              id: 'eligible',
              platform: Platform.TWITTER,
              executionState: TargetExecutionState.FAILED,
            },
          ],
        },
      ],
    };
    render(<PublishingContentLibrary />);
    const section = within(screen.getByRole('region', { name: 'needsYou' }));
    fireEvent.click(section.getByRole('button', { name: 'retry' }));
    await waitFor(() =>
      expect(mocks.updateTarget).toHaveBeenCalledWith(
        'release-retry',
        'eligible',
        { executionState: TargetExecutionState.SCHEDULED },
      ),
    );
    expect(mocks.updateTarget).not.toHaveBeenCalledWith(
      'release-retry',
      'duplicate',
      expect.anything(),
    );
    expect(mocks.updateTarget).not.toHaveBeenCalledWith(
      'release-retry',
      'blocked',
      expect.anything(),
    );
  });

  it('reopens a cancelled release on the same release, scheduled again when its time is ahead', async () => {
    const scheduledAt = new Date(Date.now() + 86400000).toISOString();
    mocks.queryData = {
      articles: [],
      newsletters: [],
      posts: [],
      releases: [
        {
          id: 'release-cancelled',
          title: 'Cancelled release',
          createdAt: '2026-09-28T12:00:00Z',
          status: 'cancelled',
          scheduledAt,
          targets: [
            {
              id: 'target-cancelled',
              platform: Platform.INSTAGRAM,
              executionState: TargetExecutionState.CANCELLED,
              scheduledAt,
            },
          ],
        },
      ],
    };
    render(<PublishingContentLibrary />);
    expect(
      screen.queryByRole('region', { name: 'needsYou' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'reopen' }));
    await waitFor(() =>
      expect(mocks.reopen).toHaveBeenCalledWith(
        'release-cancelled',
        scheduledAt,
      ),
    );
    await waitFor(() =>
      expect(mocks.queryData).toMatchObject({
        releases: [{ id: 'release-cancelled', status: 'updated' }],
      }),
    );
    expect(mocks.refetch).not.toHaveBeenCalled();
  });

  it('reopens a cancelled release whose time has passed as a draft', async () => {
    mocks.queryData = {
      articles: [],
      newsletters: [],
      posts: [],
      releases: [
        {
          id: 'release-old',
          title: 'Old release',
          createdAt: '2026-09-28T12:00:00Z',
          status: 'cancelled',
          scheduledAt: '2026-09-29T12:00:00Z',
          targets: [
            {
              id: 'target-old',
              platform: Platform.INSTAGRAM,
              executionState: TargetExecutionState.CANCELLED,
            },
          ],
        },
      ],
    };
    render(<PublishingContentLibrary />);
    fireEvent.click(screen.getByRole('button', { name: 'reopen' }));
    await waitFor(() =>
      expect(mocks.reopen).toHaveBeenCalledWith('release-old', undefined),
    );
  });

  it('shows the combination empty state when URL filters match no rows', () => {
    mocks.search = 'view=list&platform=email&status=published';

    render(<PublishingContentLibrary />);

    expect(screen.getByText('0 posts')).toBeVisible();
    expect(screen.getByText('No matching posts')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeVisible();
  });

  it('shows a distinct empty state when the library has no content', () => {
    mocks.queryData = {
      articles: [],
      newsletters: [],
      posts: [],
    };

    render(<PublishingContentLibrary />);

    expect(screen.getByText('No posts yet')).toBeVisible();
    expect(
      screen.getByText('Posts you create, schedule and publish appear here.'),
    ).toBeVisible();
  });

  it('keeps view selection out of the filters', async () => {
    render(<PublishingContentLibrary />);

    const search = mocks.setLeadingNode.mock.calls
      .map(([node]) => node)
      .findLast(Boolean);
    render(search);
    await userEvent.click(screen.getByRole('button', { name: 'menu' }));

    expect(
      await screen.findByRole('menuitem', { name: /channelAria/ }),
    ).toBeVisible();
    expect(
      screen.queryByRole('menuitem', { name: /typeAria/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /list|board|grid/i }),
    ).not.toBeInTheDocument();
  });

  describe('row actions', () => {
    const draftPost = {
      ...collections.posts[0],
      description: 'Draft post',
      id: 'draft-post',
      status: PostStatus.DRAFT,
    };
    const livePost = {
      ...collections.posts[0],
      description: 'Live post',
      id: 'live-post',
      publishedAt: '2026-08-09T12:00:00.000Z',
      status: PostStatus.PUBLIC,
    };

    it('deletes a draft straight from its row, through the one delete flow', async () => {
      mocks.queryData = {
        articles: [],
        newsletters: [],
        posts: [draftPost],
      };
      render(<PublishingContentLibrary />);

      fireEvent.click(screen.getByRole('button', { name: 'delete' }));

      expect(mocks.confirmPostRemoval).toHaveBeenCalledTimes(1);
      const [posts, onRemoved] = mocks.confirmPostRemoval.mock.calls[0];
      expect(posts.map((post: { id: string }) => post.id)).toEqual([
        'draft-post',
      ]);
      await onRemoved(['draft-post']);
      expect(mocks.queryData).toMatchObject({ posts: [] });
      expect(mocks.refetch).not.toHaveBeenCalled();
    });

    it('keeps delete in the overflow menu for a live post, last and not one tap away', async () => {
      mocks.queryData = {
        articles: [],
        newsletters: [],
        posts: [livePost],
      };
      render(<PublishingContentLibrary />);

      expect(
        screen.queryByRole('button', { name: 'delete' }),
      ).not.toBeInTheDocument();
      await userEvent.click(
        screen.getByRole('button', { name: 'moreActions' }),
      );
      const items = await screen.findAllByRole('menuitem');
      expect(items.at(-1)).toHaveTextContent('deletePost');
      await userEvent.click(items.at(-1) as HTMLElement);

      expect(mocks.confirmPostRemoval).toHaveBeenCalledTimes(1);
    });

    it('offers no delete for an article, which is not a post', () => {
      mocks.queryData = {
        ...collections,
        newsletters: [],
        posts: [],
      };
      render(<PublishingContentLibrary />);

      expect(
        screen.queryByRole('button', { name: 'delete' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'moreActions' }),
      ).not.toBeInTheDocument();
    });

    const scheduledRelease = (platform: Platform) =>
      ({
        baseContent: 'Goes out soon',
        createdAt: '2026-09-28T12:00:00Z',
        id: 'release-scheduled',
        scheduledAt: new Date(Date.now() + 86400000).toISOString(),
        status: 'scheduled',
        targets: [
          {
            executionState: TargetExecutionState.SCHEDULED,
            id: 'target-scheduled',
            platform,
          },
        ],
        title: 'Scheduled release',
      }) as unknown as IReleaseGroup;

    it('cancels a scheduled release from the menu', async () => {
      mocks.queryData = {
        articles: [],
        newsletters: [],
        posts: [],
        releases: [scheduledRelease(Platform.TWITTER)],
      };
      render(<PublishingContentLibrary />);

      await userEvent.click(
        screen.getByRole('button', { name: 'moreActions' }),
      );
      await userEvent.click(
        await screen.findByRole('menuitem', { name: 'cancelPost' }),
      );

      await waitFor(() =>
        expect(mocks.cancel).toHaveBeenCalledWith('release-scheduled'),
      );
      await waitFor(() =>
        expect(mocks.queryData).toMatchObject({
          releases: [{ id: 'release-scheduled', status: 'updated' }],
        }),
      );
      expect(mocks.refetch).not.toHaveBeenCalled();
    });

    it('asks before publishing a scheduled release now', async () => {
      mocks.queryData = {
        articles: [],
        newsletters: [],
        posts: [],
        releases: [scheduledRelease(Platform.TWITTER)],
      };
      render(<PublishingContentLibrary />);

      await userEvent.click(
        screen.getByRole('button', { name: 'moreActions' }),
      );
      await userEvent.click(
        await screen.findByRole('menuitem', { name: 'publishNow' }),
      );

      expect(mocks.publishNow).not.toHaveBeenCalled();
      expect(mocks.openConfirm).toHaveBeenCalledTimes(1);
      await mocks.openConfirm.mock.calls[0][0].onConfirm();
      expect(mocks.publishNow).toHaveBeenCalledWith('release-scheduled');
    });

    it('leaves Publish Now to the post page for a TikTok release', async () => {
      mocks.queryData = {
        articles: [],
        newsletters: [],
        posts: [],
        releases: [scheduledRelease(Platform.TIKTOK)],
      };
      render(<PublishingContentLibrary />);

      await userEvent.click(
        screen.getByRole('button', { name: 'moreActions' }),
      );
      await screen.findByRole('menuitem', { name: 'cancelPost' });
      expect(
        screen.queryByRole('menuitem', { name: 'publishNow' }),
      ).not.toBeInTheDocument();
    });
  });
});
