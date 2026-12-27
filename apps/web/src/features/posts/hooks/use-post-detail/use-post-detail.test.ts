import { queryClientWrapper } from '@app-tests/query-client.harness';
import {
  CredentialPlatform,
  PageScope,
  PostCategory,
  PostStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  ACCOUNT_GENERATION_POST_SOURCE,
  GENERATION_PLACEHOLDER_TEXT,
} from '@genfeedai/contracts/constants/account-generation.constant';
import type { ICredential, IPost } from '@genfeedai/contracts/interfaces';
import { createPostFixture } from '@genfeedai/helpers/testing/entity-fixtures';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePostDetail } from '@/features/posts/hooks/use-post-detail/use-post-detail';
import { usePostDetailQuery } from './use-post-detail-query';

const mockConfirmRemoval = vi.fn();
const mockFindOne = vi.fn();
const mockGetPostsService = vi.fn();

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: vi.fn(),
}));

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketSubscriptions: vi.fn(),
}));

vi.mock(
  '@/features/posts/hooks/use-confirm-post-removal/use-confirm-post-removal',
  () => ({ useConfirmPostRemoval: () => mockConfirmRemoval }),
);

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useGalleryModal: vi.fn(() => ({ openGallery: vi.fn() })),
    useGenerateIllustrationModal: vi.fn(() => ({
      openGenerateIllustration: vi.fn(),
    })),
  }),
);

vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: vi.fn(() => ({
      error: vi.fn(),
      success: vi.fn(),
    })),
  },
}));

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: {
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('@genfeedai/utils/carousel-validation', () => ({
  getCarouselLimits: vi.fn(() => ({ max: 10, min: 1 })),
  validateCarouselCount: vi.fn(() => ({ errors: [], valid: true })),
}));

vi.mock('next/navigation', () => ({
  usePathname: vi.fn(() => '/publishing/posts/post-1'),
  useParams: vi.fn(() => ({ brandSlug: 'brand-slug', orgSlug: 'acme' })),
  useRouter: vi.fn(() => ({ push: vi.fn(), replace: vi.fn() })),
}));

import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';

describe('usePostDetail', () => {
  const post: IPost = createPostFixture({
    category: PostCategory.TEXT,
    children: [],
    credential: {
      id: 'cred-1',
      platform: CredentialPlatform.TWITTER,
    } as ICredential,
    description: 'Draft description',
    id: 'post-1',
    label: 'Draft label',
    platform: CredentialPlatform.TWITTER,
    scheduledDate: '2025-01-01',
    status: PostStatus.DRAFT,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockFindOne.mockResolvedValue(post);
    mockGetPostsService.mockResolvedValue({
      findOne: mockFindOne,
    });
    (useAuthedService as ReturnType<typeof vi.fn>).mockReturnValue(
      mockGetPostsService,
    );
  });

  it('saves a typed reply as a child of the loaded X post', async () => {
    const save = vi
      .fn()
      .mockResolvedValue({ ...post, id: 'reply-1', description: 'My reply' });
    mockGetPostsService.mockResolvedValue({ findOne: mockFindOne, post: save });
    const { result } = renderHook(
      () => usePostDetail({ postId: post.id, scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper() },
    );
    await waitFor(() => expect(result.current.canAddThread).toBe(true));
    await act(async () => {
      await result.current.handleAddReply('My reply');
    });
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ parentId: post.id, description: 'My reply' }),
    );
    expect(result.current.childDescriptions.get('reply-1')).toBe('My reply');
  });

  it('keeps the panel open until removal succeeds and then dismisses it', async () => {
    let open = true;
    const { result } = renderHook(
      () =>
        usePostDetail({
          onDeleted: () => {
            open = false;
          },
          postId: post.id,
          scope: PageScope.PUBLISHING,
        }),
      { wrapper: queryClientWrapper() },
    );
    await waitFor(() => expect(result.current.post?.id).toBe(post.id));
    act(() => result.current.handleDeletePost());
    expect(open).toBe(true);
    const onRemoved = mockConfirmRemoval.mock.lastCall?.[1];
    await act(async () => {
      await onRemoved([post.id]);
    });
    expect(open).toBe(false);
  });

  it('loads post data on mount', async () => {
    const { result } = renderHook(
      () => usePostDetail({ postId: 'post-1', scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() => {
      expect(result.current.post).not.toBeNull();
    });

    expect(result.current.post?.id).toBe('post-1');
    expect(result.current.isEditable).toBe(true);
    expect(mockFindOne).toHaveBeenCalledWith('post-1');
  });

  it('refreshes an open scheduled post after pickup and sees it published', async () => {
    const scheduled = {
      ...post,
      scheduledDate: new Date(Date.now() + 2000).toISOString(),
      targetExecutionState: TargetExecutionState.SCHEDULED,
    };
    mockFindOne.mockResolvedValueOnce(scheduled).mockResolvedValue({
      ...scheduled,
      targetExecutionState: TargetExecutionState.PUBLISHED,
      status: PostStatus.PUBLIC,
    });
    vi.useFakeTimers();
    const { result, unmount } = renderHook(
      () => usePostDetail({ postId: post.id, scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper() },
    );
    try {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(result.current.post?.targetExecutionState).toBe(
        TargetExecutionState.SCHEDULED,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(63000);
      });
      expect(result.current.post?.targetExecutionState).toBe(
        TargetExecutionState.PUBLISHED,
      );
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it('opens the completed recovery draft without seeding the editor with placeholder text', async () => {
    const draft = {
      ...post,
      description: 'New caption for the video',
      originalPostId: 'old',
      source: ACCOUNT_GENERATION_POST_SOURCE,
      targetExecutionState: TargetExecutionState.DRAFT,
    };
    mockFindOne
      .mockResolvedValueOnce({
        ...draft,
        description: GENERATION_PLACEHOLDER_TEXT,
        targetExecutionState: TargetExecutionState.PUBLISHING,
      })
      .mockResolvedValue(draft);
    vi.useFakeTimers();
    const { result, unmount } = renderHook(
      () => usePostDetail({ postId: post.id, scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper() },
    );
    try {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(result.current.descriptionDraft).not.toBe(
        GENERATION_PLACEHOLDER_TEXT,
      );
      expect(result.current.isLoading).toBe(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(16000);
      });
      expect(result.current.post?.targetExecutionState).toBe(
        TargetExecutionState.DRAFT,
      );
      expect(result.current.descriptionDraft).toBe(draft.description);
      expect(result.current.isLoading).toBe(false);
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it('treats a response without a post id as missing', async () => {
    mockFindOne.mockResolvedValue({});
    const { result } = renderHook(
      () => usePostDetailQuery({ postId: 'post-1' }),
      { wrapper: queryClientWrapper() },
    );
    await waitFor(() => expect(result.current.data).toBeNull());
    expect(result.current.error).toBeNull();
  });

  it('refreshes post data when requested', async () => {
    const { result } = renderHook(
      () => usePostDetail({ postId: 'post-1', scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() => {
      expect(mockFindOne).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      await result.current.refreshPost();
    });

    expect(mockFindOne).toHaveBeenCalledTimes(2);
  });

  it.each(['manual save', 'leave early', 'save failure'])(
    'preserves the latest edit after %s',
    async (mode) => {
      let persisted = post.description;
      const writes: string[] = [];
      const patch = async (_id: string, fields: { description: string }) => {
        writes.push(fields.description);
        if (mode === 'save failure' && writes.length === 1)
          throw new Error('offline');
        persisted = fields.description;
        return { ...post, ...fields };
      };
      mockGetPostsService.mockResolvedValue({ findOne: mockFindOne, patch });
      const { result, unmount } = renderHook(
        () => usePostDetail({ postId: post.id, scope: PageScope.PUBLISHING }),
        { wrapper: queryClientWrapper() },
      );
      await waitFor(() =>
        expect(result.current.descriptionDraft).toBe(post.description),
      );
      vi.useFakeTimers();
      try {
        act(() => result.current.setDescriptionDraft('final edit'));
        if (mode === 'manual save')
          await act(async () => {
            await result.current.handleContentSave();
          });
        if (mode === 'leave early') unmount();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(20000);
        });
        expect(writes).toEqual(
          mode === 'save failure'
            ? ['final edit', 'final edit']
            : ['final edit'],
        );
        expect(persisted).toBe('final edit');
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('shows the parent approval hold after autosaving an edited reply', async () => {
    const reply = createPostFixture({ id: 'reply', description: 'Original' });
    let parent: IPost = {
      ...post,
      children: [reply],
      scheduledDate: '2099-01-01T10:00:00Z',
      status: PostStatus.SCHEDULED,
      targetExecutionState: TargetExecutionState.SCHEDULED,
    };
    mockGetPostsService.mockResolvedValue({
      findOne: async () => parent,
      patch: async (id: string, fields: Partial<IPost>) => {
        if (id !== reply.id) throw new Error('Expected a reply edit');
        const saved = { ...reply, ...fields };
        parent = {
          ...parent,
          children: [saved],
          targetExecutionState: TargetExecutionState.PAUSED,
          targetError: {
            code: 'publish_reapproval_required',
            isRetryable: false,
            message: 'Approve your changes to resume this post.',
          },
        };
        return saved;
      },
    });
    const { result } = renderHook(
      () => usePostDetail({ postId: post.id, scope: PageScope.PUBLISHING }),
      { wrapper: queryClientWrapper() },
    );
    await waitFor(() =>
      expect(result.current.childDescriptions.get(reply.id)).toBe('Original'),
    );
    act(() => result.current.setChildDescription(reply.id, 'Corrected'));
    await act(async () => {
      await result.current.performAutoSaveForPost(reply.id);
    });
    await waitFor(() =>
      expect(result.current.post).toMatchObject({
        targetExecutionState: TargetExecutionState.PAUSED,
        targetError: { code: 'publish_reapproval_required' },
      }),
    );
    expect(result.current.childDescriptions.get(reply.id)).toBe('Corrected');
  });

  it.each(['autosave', 'publish', 'offline'])(
    'protects a late thread reply during %s',
    async (mode) => {
      const child = createPostFixture({ id: 'reply', description: 'Original' });
      const thread = { ...post, children: [child] };
      const stored = { ...child };
      let published: string | undefined;
      mockGetPostsService.mockResolvedValue({
        findOne: async () => thread,
        patch: async (id: string, fields: Partial<IPost>) => {
          if (mode === 'offline') throw new Error('offline');
          if (id === child.id) Object.assign(stored, fields);
          return stored;
        },
        ensureFromPost: async () => ({ id: 'group' }),
        publishTargetNow: async () => {
          published = stored.description;
        },
      });
      const { result, unmount } = renderHook(
        () => usePostDetail({ postId: post.id, scope: PageScope.PUBLISHING }),
        { wrapper: queryClientWrapper() },
      );
      await waitFor(() =>
        expect(result.current.childDescriptions.get(child.id)).toBe('Original'),
      );
      vi.useFakeTimers();
      try {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(4000);
        });
        act(() => result.current.setChildDescription(child.id, 'Corrected'));
        if (mode === 'autosave') {
          await act(async () => {
            await vi.advanceTimersByTimeAsync(10000);
          });
          expect(stored.description).toBe('Corrected');
        } else {
          await act(async () => {
            await result.current.handlePublishNow();
          });
          expect(published).toBe(mode === 'offline' ? undefined : 'Corrected');
        }
      } finally {
        unmount();
        vi.useRealTimers();
      }
    },
  );
});
