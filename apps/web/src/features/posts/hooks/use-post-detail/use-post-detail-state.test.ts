import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import {
  IngredientFormat,
  PageScope,
  Platform,
  PostCategory,
  PostStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GROK_FEEDBACK_QUESTIONS,
  PLATFORM_FORMAT_MAP,
  usePostDetailState,
} from '@/features/posts/hooks/use-post-detail/use-post-detail-state';

const { mockFindOne, mockGetPostsService, mockLogger } = vi.hoisted(() => ({
  mockFindOne: vi.fn(),
  mockGetPostsService: vi.fn(),
  mockLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: mockLogger,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: vi.fn(() => mockGetPostsService),
}));

vi.mock('@genfeedai/services/content/posts.service', () => ({
  PostsService: {
    getInstance: vi.fn(() => ({
      findAll: vi.fn().mockResolvedValue([]),
      findOne: vi.fn().mockResolvedValue(null),
    })),
  },
}));

vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: vi.fn(() => ({
      error: vi.fn(),
      success: vi.fn(),
    })),
  },
}));

vi.mock('@genfeedai/utils/carousel-validation', () => ({
  validateCarouselCount: vi.fn(() => true),
}));

vi.mock('next/navigation', () => ({
  usePathname: vi.fn(() => '/manager/posts/post-1'),
  useRouter: vi.fn(() => ({ push: vi.fn(), replace: vi.fn() })),
}));

vi.mock('lucide-react', () => ({
  Eye: {},
  Heart: {},
  MessageSquare: {},
  TrendingUp: {},
  Zap: {},
}));

describe('constants', () => {
  it('GROK_FEEDBACK_QUESTIONS is an array', () => {
    expect(Array.isArray(GROK_FEEDBACK_QUESTIONS)).toBe(true);
    expect(GROK_FEEDBACK_QUESTIONS.length).toBeGreaterThan(0);
    expect(GROK_FEEDBACK_QUESTIONS[0]).toContain('@grok');
  });

  it('PLATFORM_FORMAT_MAP maps platforms to ingredient formats', () => {
    expect(PLATFORM_FORMAT_MAP[Platform.TWITTER]).toBe(
      IngredientFormat.LANDSCAPE,
    );
    expect(PLATFORM_FORMAT_MAP[Platform.INSTAGRAM]).toBe(
      IngredientFormat.SQUARE,
    );
    expect(PLATFORM_FORMAT_MAP[Platform.PINTEREST]).toBe(
      IngredientFormat.PORTRAIT,
    );
  });
});

describe('usePostDetailState', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindOne.mockResolvedValue(null);
    mockGetPostsService.mockResolvedValue({
      findAll: vi.fn().mockResolvedValue([]),
      findOne: mockFindOne,
    });
  });

  function serviceOperationError(status: number, message: string) {
    return Object.assign(new Error(message), {
      name: 'ServiceOperationError',
      status,
    });
  }

  it('treats a 404 as a missing post without reporting an error', async () => {
    mockFindOne.mockRejectedValue(serviceOperationError(404, 'Post not found'));

    const { result } = renderHook(
      () =>
        usePostDetailState({ postId: 'post-1', scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.post).toBeNull();
    expect(result.current.error).toBeNull();
    expect(mockLogger.error).not.toHaveBeenCalled();
  });

  it('reports an unexpected fetch failure and shows the plain message', async () => {
    mockFindOne.mockRejectedValue(
      serviceOperationError(500, 'Internal server error'),
    );

    const { result } = renderHook(
      () =>
        usePostDetailState({ postId: 'post-1', scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() =>
      expect(result.current.error).toBe('Failed to load post'),
    );
    expect(mockLogger.error).toHaveBeenCalledWith(
      'Failed to fetch post',
      expect.objectContaining({ status: 500 }),
    );
  });

  async function renderWithEngagementRate(
    avgEngagementRate: number | undefined,
    platform = 'instagram',
  ) {
    mockFindOne.mockResolvedValue({
      avgEngagementRate,
      category: PostCategory.VIDEO,
      platform,
      children: [],
      id: 'post-1',
      ingredients: [],
      label: 'Product workflow walkthrough',
      publicationDate: '2026-10-01T12:00:00.000Z',
      status: PostStatus.PUBLIC,
      targetExecutionState: TargetExecutionState.PUBLISHED,
      totalViews: 2100,
    });

    const hook = renderHook(
      () =>
        usePostDetailState({ postId: 'post-1', scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() => {
      expect(hook.result.current.isLoading).toBe(false);
      expect(hook.result.current.post?.id).toBe('post-1');
    });
    expect(mockFindOne).toHaveBeenCalledWith('post-1');

    return hook;
  }

  it('blocks publishing until a concurrent post update finishes', async () => {
    const { result } = await renderWithEngagementRate(0);
    act(() => result.current.setIsUpdating(true));
    expect(result.current.isPublishBlocked).toBe(true);
    act(() => result.current.setIsUpdating(false));
    expect(result.current.isPublishBlocked).toBe(false);
  });

  it('displays the API engagement percentage with one decimal', async () => {
    const { result } = await renderWithEngagementRate(13.005632316300439);

    expect(
      result.current.analyticsStats.find((stat) => stat.label === 'Engagement'),
    ).toMatchObject({ value: '13.0%' });
  });

  it('omits a stored engagement percentage for YouTube and keeps its views', async () => {
    const { result } = await renderWithEngagementRate(13, 'youtube');
    const labels = result.current.analyticsStats.map((stat) => stat.label);

    expect(labels).not.toContain('Engagement');
    expect(labels).toContain('Views');
  });

  it('displays a zero API engagement percentage', async () => {
    const { result } = await renderWithEngagementRate(0);

    expect(
      result.current.analyticsStats.find((stat) => stat.label === 'Engagement'),
    ).toMatchObject({ value: '0.0%' });
  });

  it('omits engagement when the API percentage is absent', async () => {
    const { result } = await renderWithEngagementRate(undefined);

    expect(
      result.current.analyticsStats.some((stat) => stat.label === 'Engagement'),
    ).toBe(false);
    expect(
      result.current.analyticsStats.some((stat) => stat.label === 'Views'),
    ).toBe(true);
  });

  it('refreshes cached calendar windows after a post update and schedule read-back', async () => {
    const client = createTestQueryClient();
    client.setQueryData(
      ['content-calendar', 'brand-1', 'week-1'],
      [{ scheduledAt: 'old' }],
    );
    client.setQueryData(['content-calendar', 'brand-1', 'week-2'], []);
    mockFindOne.mockResolvedValue({ id: 'post-1', label: 'Before' });
    const patch = vi.fn().mockResolvedValue({ id: 'post-1', label: 'After' });
    mockGetPostsService.mockResolvedValue({ findOne: mockFindOne, patch });
    const { result } = renderHook(
      () =>
        usePostDetailState({ postId: 'post-1', scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper(client) },
    );
    await waitFor(() => expect(result.current.post?.id).toBe('post-1'));
    await act(() => result.current.updateActivePost({ label: 'After' }));
    expect(
      client.getQueryState(['content-calendar', 'brand-1', 'week-1'])
        ?.isInvalidated,
    ).toBe(true);
    expect(
      client.getQueryState(['content-calendar', 'brand-1', 'week-2'])
        ?.isInvalidated,
    ).toBe(true);
    client.setQueryData(['content-calendar', 'brand-1', 'week-1'], []);
    await act(() => result.current.fetchPost());
    expect(
      client.getQueryState(['content-calendar', 'brand-1', 'week-1'])
        ?.isInvalidated,
    ).toBe(true);
  });

  it('paints the cached post at once when the post is opened again', async () => {
    const client = createTestQueryClient();
    mockFindOne.mockResolvedValueOnce({ id: 'post-1', label: 'Launch teaser' });
    const firstVisit = renderHook(
      () =>
        usePostDetailState({ postId: 'post-1', scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper(client) },
    );
    await waitFor(() =>
      expect(firstVisit.result.current.post?.label).toBe('Launch teaser'),
    );
    firstVisit.unmount();

    mockFindOne.mockImplementationOnce(() => new Promise(() => {}));
    const secondVisit = renderHook(
      () =>
        usePostDetailState({ postId: 'post-1', scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper(client) },
    );

    expect(secondVisit.result.current.isLoading).toBe(false);
    expect(secondVisit.result.current.post?.label).toBe('Launch teaser');
  });

  it('never paints another post from the cache', async () => {
    const client = createTestQueryClient();
    mockFindOne.mockResolvedValueOnce({ id: 'post-1', label: 'Launch teaser' });
    const firstVisit = renderHook(
      () =>
        usePostDetailState({ postId: 'post-1', scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper(client) },
    );
    await waitFor(() => expect(firstVisit.result.current.post).not.toBeNull());
    firstVisit.unmount();

    mockFindOne.mockImplementationOnce(() => new Promise(() => {}));
    const otherPost = renderHook(
      () =>
        usePostDetailState({ postId: 'post-2', scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper(client) },
    );

    expect(otherPost.result.current.isLoading).toBe(true);
    expect(otherPost.result.current.post).toBeNull();
  });

  it('returns required state fields', () => {
    const { result } = renderHook(
      () =>
        usePostDetailState({ postId: 'post-1', scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper() },
    );
    expect(result.current).toHaveProperty('post');
    expect(result.current).toHaveProperty('isLoading');
    expect(result.current).toHaveProperty('setPost');
    expect(result.current).toHaveProperty('viewMode');
    expect(result.current).toHaveProperty('setViewMode');
    expect(result.current).toHaveProperty('getPostsService');
    expect(result.current).toHaveProperty('getReleaseGroupsService');
    expect(result.current).toHaveProperty('notificationsService');
  });

  it('initializes post as null', () => {
    const { result } = renderHook(
      () =>
        usePostDetailState({ postId: 'post-1', scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper() },
    );
    expect(result.current.post).toBeNull();
  });

  it('initializes isLoading as true', () => {
    const { result } = renderHook(
      () =>
        usePostDetailState({ postId: 'post-1', scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper() },
    );
    expect(result.current.isLoading).toBe(true);
  });
});
