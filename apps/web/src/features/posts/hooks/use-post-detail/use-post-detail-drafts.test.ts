import { PageScope } from '@genfeedai/contracts';
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePostDetailDrafts } from '@/features/posts/hooks/use-post-detail/use-post-detail-drafts';

const { mockLogger } = vi.hoisted(() => ({
  mockLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: mockLogger,
}));

vi.mock('@genfeedai/services/content/posts.service', () => ({
  PostsService: {
    getInstance: vi.fn(),
  },
}));

describe('usePostDetailDrafts', () => {
  const mockGetPostsService = vi.fn().mockResolvedValue({
    patch: vi.fn().mockResolvedValue({}),
  });
  const mockHandleUpdateChild = vi.fn();
  const mockSetPost = vi.fn();

  const baseProps = {
    getPostsService: mockGetPostsService,
    handleUpdateChild: mockHandleUpdateChild,
    post: null,
    postId: 'post-1',
    scope: PageScope.BRAND,
    setPost: mockSetPost,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns required fields', () => {
    const { result } = renderHook(() => usePostDetailDrafts(baseProps));
    expect(result.current).toHaveProperty('labelDraft');
    expect(result.current).toHaveProperty('setLabelDraft');
    expect(result.current).toHaveProperty('descriptionDraft');
    expect(result.current).toHaveProperty('setDescriptionDraft');
    expect(result.current).toHaveProperty('childDescriptions');
    expect(result.current).toHaveProperty('scheduleDraft');
    expect(result.current).toHaveProperty('selectedIngredients');
    expect(result.current).toHaveProperty('isContentDirty');
    expect(result.current).toHaveProperty('isScheduleDirty');
    expect(result.current).toHaveProperty('performAutoSaveForPost');
  });

  it('initializes with empty draft values', () => {
    const { result } = renderHook(() => usePostDetailDrafts(baseProps));
    expect(result.current.labelDraft).toBe('');
    expect(result.current.descriptionDraft).toBe('');
    expect(result.current.scheduleDraft).toBe('');
    expect(result.current.selectedIngredients).toEqual([]);
  });

  it('initializes dirty flags as false', () => {
    const { result } = renderHook(() => usePostDetailDrafts(baseProps));
    expect(result.current.isContentDirty).toBe(false);
    expect(result.current.isScheduleDirty).toBe(false);
    expect(result.current.isDescriptionDirty).toBe(false);
    expect(result.current.isLabelDirty).toBe(false);
  });

  it('setLabelDraft updates the label draft', () => {
    const { result } = renderHook(() => usePostDetailDrafts(baseProps));
    act(() => {
      result.current.setLabelDraft('New Label');
    });
    expect(result.current.labelDraft).toBe('New Label');
  });

  it('setDescriptionDraft updates the description draft', () => {
    const { result } = renderHook(() => usePostDetailDrafts(baseProps));
    act(() => {
      result.current.setDescriptionDraft('New description');
    });
    expect(result.current.descriptionDraft).toBe('New description');
  });

  it('setChildDescription updates child descriptions map', () => {
    const { result } = renderHook(() => usePostDetailDrafts(baseProps));
    act(() => {
      result.current.setChildDescription('child-1', 'Child desc');
    });
    expect(result.current.childDescriptions.get('child-1')).toBe('Child desc');
  });

  describe('with a loaded post', () => {
    const loadedPost = {
      children: [
        { description: 'Child one', id: 'child-1', label: 'C1' },
        { description: 'Child two', id: 'child-2', label: 'C2' },
      ],
      description: 'Parent description',
      id: 'post-1',
      ingredients: [{ id: 'ing-1' }],
      label: 'Parent label',
      scheduledDate: '2025-06-01T10:00:00.000Z',
    } as never;

    function renderLoaded(
      overrides: Partial<typeof baseProps> = {},
    ): ReturnType<
      typeof renderHook<ReturnType<typeof usePostDetailDrafts>, void>
    > {
      return renderHook(() =>
        usePostDetailDrafts({ ...baseProps, post: loadedPost, ...overrides }),
      );
    }

    it('initializes drafts from the post', () => {
      const { result } = renderLoaded();

      expect(result.current.descriptionDraft).toBe('Parent description');
      expect(result.current.labelDraft).toBe('Parent label');
      expect(result.current.scheduleDraft).toBe('2025-06-01T10:00:00.000Z');
      expect(result.current.childDescriptions.get('child-1')).toBe('Child one');
      expect(result.current.childDescriptions.get('child-2')).toBe('Child two');
      expect(result.current.selectedIngredients).toEqual([{ id: 'ing-1' }]);
      expect(result.current.isContentDirty).toBe(false);
      expect(result.current.isScheduleDirty).toBe(false);
    });

    it('resyncs the selection when the saved slide order changes', () => {
      const orderedPost = (ids: string[]) =>
        ({
          ...(loadedPost as object),
          ingredients: ids.map((id) => ({ id })),
        }) as never;
      const { result, rerender } = renderHook(
        ({ post }) => usePostDetailDrafts({ ...baseProps, post }),
        { initialProps: { post: orderedPost(['ing-1', 'ing-2']) } },
      );

      rerender({ post: orderedPost(['ing-2', 'ing-1']) });

      expect(result.current.selectedIngredients).toEqual([
        { id: 'ing-2' },
        { id: 'ing-1' },
      ]);
    });

    it('keeps an unscheduled post clean until a date is picked', () => {
      const { result } = renderLoaded({
        post: { ...(loadedPost as object), scheduledDate: undefined } as never,
      });

      expect(result.current.isScheduleDirty).toBe(false);

      act(() => {
        result.current.setScheduleDraft('2025-07-01T10:00:00.000Z');
      });
      expect(result.current.isScheduleDirty).toBe(true);
    });

    it('flags dirty description, label, and schedule', () => {
      const { result } = renderLoaded();

      act(() => {
        result.current.setDescriptionDraft('Edited description');
      });
      expect(result.current.isDescriptionDirty).toBe(true);
      expect(result.current.isContentDirty).toBe(true);

      act(() => {
        result.current.setLabelDraft('Edited label');
      });
      expect(result.current.isLabelDirty).toBe(true);

      act(() => {
        result.current.setScheduleDraft('2025-07-01T10:00:00.000Z');
      });
      expect(result.current.isScheduleDirty).toBe(true);
    });

    it('drains the last edit on a post switch and never publishes the old session', async () => {
      const first = Promise.withResolvers<void>();
      const saved = new Map<string, string>();
      mockGetPostsService.mockResolvedValue({
        patch: async (id: string, updates: { description: string }) => {
          await first.promise;
          saved.set(id, updates.description);
          return { ...(loadedPost as object), id, ...updates };
        },
      });
      const { result, rerender } = renderHook(
        (id: string) =>
          usePostDetailDrafts({
            ...baseProps,
            postId: id,
            scope: PageScope.PUBLISHING,
            post: { ...(loadedPost as object), id } as never,
          }),
        { initialProps: 'post-1' },
      );
      act(() => result.current.setDescriptionDraft('First'));
      const flushing = result.current.flushDrafts();
      act(() => result.current.setDescriptionDraft('Latest'));
      rerender('post-2');
      first.resolve();
      await expect(flushing).resolves.toBe(false);
      await vi.waitFor(() => expect(saved.get('post-1')).toBe('Latest'));
      expect(saved.has('post-2')).toBe(false);
    });

    it('warns before closing only while a draft is unsaved', async () => {
      mockGetPostsService.mockResolvedValue({ patch: async () => loadedPost });
      const { result } = renderLoaded({ scope: PageScope.PUBLISHING });
      const close = () =>
        window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
      expect(close()).toBe(true);
      act(() => result.current.setChildDescription('child-1', 'Correction'));
      expect(close()).toBe(false);
      await act(async () => {
        await result.current.flushDrafts();
      });
      expect(close()).toBe(true);
    });

    it('saves only edited fields and trims the title without replacing typed text', async () => {
      const saved: Partial<{ label: string; description: string }>[] = [];
      mockGetPostsService.mockResolvedValue({
        patch: async (
          _id: string,
          fields: { label?: string; description?: string },
        ) => {
          saved.push(fields);
          return { ...(loadedPost as object), ...fields };
        },
      });
      const { result } = renderLoaded({ scope: PageScope.PUBLISHING });
      act(() => result.current.setLabelDraft('  New title  '));
      await act(async () => {
        await result.current.flushDrafts();
      });
      expect(result.current.labelDraft).toBe('  New title  ');
      act(() => result.current.setDescriptionDraft('New text'));
      await act(async () => {
        await result.current.flushDrafts();
      });
      expect(saved).toEqual([
        { label: 'New title' },
        { description: 'New text' },
      ]);
    });

    it('auto-saves the parent post after editing', async () => {
      const patch = vi.fn().mockResolvedValue({
        description: 'Edited description',
        id: 'post-1',
        label: 'Parent label',
      });
      mockGetPostsService.mockResolvedValue({ patch });

      const { result } = renderLoaded();

      await act(async () => {
        result.current.autoSaveRefs.currentDescriptions.current.set(
          'post-1',
          'Edited description',
        );
        await result.current.performAutoSaveForPost('post-1');
      });

      expect(patch).toHaveBeenCalledWith('post-1', {
        description: 'Edited description',
      });
      expect(mockSetPost).toHaveBeenCalled();
      expect(
        result.current.autoSaveRefs.lastSavedDescriptions.current.get('post-1'),
      ).toBe('Edited description');
    });

    it('auto-saves a child post through handleUpdateChild', async () => {
      const patch = vi.fn().mockResolvedValue({
        description: 'Edited child',
        id: 'child-1',
        label: 'C1',
      });
      mockGetPostsService.mockResolvedValue({ patch });

      const { result } = renderLoaded();

      await act(async () => {
        result.current.autoSaveRefs.currentDescriptions.current.set(
          'child-1',
          'Edited child',
        );
        await result.current.performAutoSaveForPost('child-1');
      });

      expect(patch).toHaveBeenCalledWith('child-1', {
        description: 'Edited child',
      });
      expect(mockHandleUpdateChild).toHaveBeenCalledWith('child-1', {
        description: 'Edited child',
        label: 'C1',
      });
      expect(
        result.current.autoSaveRefs.lastSavedDescriptions.current.get(
          'child-1',
        ),
      ).toBe('Edited child');
    });

    it('skips auto-save when nothing changed', async () => {
      const patch = vi.fn();
      mockGetPostsService.mockResolvedValue({ patch });

      const { result } = renderLoaded();

      await act(async () => {
        await result.current.performAutoSaveForPost('post-1');
      });

      expect(patch).not.toHaveBeenCalled();
    });

    it('swallows auto-save failures', async () => {
      const patch = vi.fn().mockRejectedValue(new Error('boom'));
      mockGetPostsService.mockResolvedValue({ patch });

      const { result } = renderLoaded();

      await act(async () => {
        result.current.autoSaveRefs.currentDescriptions.current.set(
          'post-1',
          'Edited description',
        );
        await expect(
          result.current.performAutoSaveForPost('post-1'),
        ).resolves.toBeUndefined();
      });
    });

    it('stops saving a post the API no longer has, without reporting an error', async () => {
      const gone = Object.assign(new Error('Post does not exist'), {
        name: 'ServiceOperationError',
        status: 404,
      });
      const patch = vi.fn().mockRejectedValue(gone);
      mockGetPostsService.mockResolvedValue({ patch });

      const { result } = renderLoaded();

      await act(async () => {
        result.current.autoSaveRefs.currentDescriptions.current.set(
          'post-1',
          'Edited description',
        );
        await result.current.performAutoSaveForPost('post-1');
        await result.current.performAutoSaveForPost('post-1');
      });

      expect(patch).toHaveBeenCalledTimes(1);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('still reports an auto-save that fails for another reason', async () => {
      const failure = Object.assign(new Error('Internal server error'), {
        name: 'ServiceOperationError',
        status: 500,
      });
      mockGetPostsService.mockResolvedValue({
        patch: vi.fn().mockRejectedValue(failure),
      });

      const { result } = renderLoaded();

      await act(async () => {
        result.current.autoSaveRefs.currentDescriptions.current.set(
          'post-1',
          'Edited description',
        );
        await result.current.performAutoSaveForPost('post-1');
      });

      expect(mockLogger.error).toHaveBeenCalledWith(
        'Auto-save failed',
        failure,
      );
    });

    it('debounces auto-save in publisher scope', async () => {
      vi.useFakeTimers();
      try {
        const patch = vi.fn().mockResolvedValue({
          description: 'Edited description',
          id: 'post-1',
          label: 'Parent label',
        });
        mockGetPostsService.mockResolvedValue({ patch });

        const { result } = renderHook(() =>
          usePostDetailDrafts({
            ...baseProps,
            post: loadedPost,
            scope: PageScope.PUBLISHING,
          }),
        );

        act(() => {
          result.current.setDescriptionDraft('Edited description');
        });

        expect(patch).not.toHaveBeenCalled();

        await act(async () => {
          await vi.advanceTimersByTimeAsync(5_000);
        });

        expect(patch).toHaveBeenCalledWith('post-1', {
          description: 'Edited description',
        });
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('when a save lands while typing continues', () => {
    interface TestPost {
      children: Array<{ description: string; id: string; label: string }>;
      description: string;
      id: string;
      label: string;
    }

    const savedPost: TestPost = {
      children: [{ description: 'Child one', id: 'child-1', label: 'C1' }],
      description: 'Hello',
      id: 'post-1',
      label: 'Title',
    };

    function renderLive(patch: ReturnType<typeof vi.fn>) {
      mockGetPostsService.mockResolvedValue({ patch });
      return renderHook(() => {
        const [post, setPost] = useState<TestPost | null>(savedPost);
        const drafts = usePostDetailDrafts({
          ...baseProps,
          getPostsService: mockGetPostsService,
          post: post as never,
          scope: PageScope.PUBLISHING,
          setPost: setPost as never,
        });
        return { ...drafts, post, setPost };
      });
    }

    it('keeps the text typed while the save was in flight', async () => {
      let resolveSave: (value: unknown) => void = () => undefined;
      const patch = vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
      );
      const { result } = renderLive(patch);

      act(() => {
        result.current.setDescriptionDraft('Hello wor');
        result.current.autoSaveRefs.currentDescriptions.current.set(
          'post-1',
          'Hello wor',
        );
      });
      let saving: Promise<void> = Promise.resolve();
      act(() => {
        saving = result.current.performAutoSaveForPost('post-1');
      });
      await act(async () => {
        await Promise.resolve();
      });

      // More typing before the response arrives.
      act(() => {
        result.current.setDescriptionDraft('Hello world');
        result.current.autoSaveRefs.currentDescriptions.current.set(
          'post-1',
          'Hello world',
        );
      });

      await act(async () => {
        resolveSave({ ...savedPost, description: 'Hello wor' });
        await saving;
      });

      expect(result.current.descriptionDraft).toBe('Hello world');
      expect(
        result.current.autoSaveRefs.currentDescriptions.current.get('post-1'),
      ).toBe('Hello world');
      // The unsaved tail is still queued for the next save.
      expect(
        result.current.autoSaveRefs.lastSavedDescriptions.current.get('post-1'),
      ).toBe('Hello wor');
    });

    it('does not write the trimmed title back over the typed one', async () => {
      const patch = vi.fn().mockResolvedValue({ ...savedPost, label: 'Big' });
      const { result } = renderLive(patch);

      act(() => {
        result.current.setLabelDraft('Big ');
        result.current.autoSaveRefs.currentLabels.current.set('post-1', 'Big ');
      });
      await act(async () => {
        await result.current.performAutoSaveForPost('post-1');
      });

      expect(patch).toHaveBeenCalledWith('post-1', { label: 'Big' });
      expect(result.current.labelDraft).toBe('Big ');
    });

    it('does not write a normalised description back over the draft', async () => {
      const patch = vi
        .fn()
        .mockResolvedValue({ ...savedPost, description: '<p>Hi</p>' });
      const { result } = renderLive(patch);

      act(() => {
        result.current.setDescriptionDraft('<p>Hi</p><p></p>');
        result.current.autoSaveRefs.currentDescriptions.current.set(
          'post-1',
          '<p>Hi</p><p></p>',
        );
      });
      await act(async () => {
        await result.current.performAutoSaveForPost('post-1');
      });

      expect(result.current.descriptionDraft).toBe('<p>Hi</p><p></p>');
      expect(result.current.isContentDirty).toBe(false);
      // Nothing more to send: the sent value counts as saved.
      patch.mockClear();
      await act(async () => {
        await result.current.performAutoSaveForPost('post-1');
      });
      expect(patch).not.toHaveBeenCalled();
    });

    it('keeps a child draft typed during the save', async () => {
      const patch = vi.fn().mockResolvedValue({
        description: 'Child o',
        id: 'child-1',
        label: 'C1',
      });
      const { result } = renderLive(patch);

      act(() => {
        result.current.setChildDescription('child-1', 'Child o');
      });
      let saving: Promise<void> = Promise.resolve();
      act(() => {
        saving = result.current.performAutoSaveForPost('child-1');
      });
      act(() => {
        result.current.setChildDescription('child-1', 'Child one!');
      });
      await act(async () => {
        await saving;
      });

      expect(result.current.childDescriptions.get('child-1')).toBe(
        'Child one!',
      );
    });

    it('never replaces the drafts with a copy of the post that arrives later', () => {
      const { result } = renderLive(vi.fn());

      act(() => {
        result.current.setPost({
          ...savedPost,
          description: 'Agent rewrite',
          label: 'Other title',
        });
      });

      expect(result.current.descriptionDraft).toBe('Hello');
      expect(result.current.labelDraft).toBe('Title');
    });

    it('shows text saved elsewhere on the page without saving it again', async () => {
      const patch = vi.fn();
      const { result } = renderLive(patch);

      act(() => {
        result.current.adoptSavedText({ description: 'Live on the network' });
      });

      expect(result.current.descriptionDraft).toBe('Live on the network');
      expect(result.current.labelDraft).toBe('Title');
      expect(result.current.isContentDirty).toBe(false);
      await act(async () => {
        await result.current.flushDrafts();
      });
      expect(patch).not.toHaveBeenCalled();
    });

    it('seeds a draft for a reply that is added and drops one that is removed', () => {
      const { result } = renderLive(vi.fn());

      act(() => {
        result.current.setPost({
          ...savedPost,
          children: [
            { description: 'Child one', id: 'child-1', label: 'C1' },
            { description: 'Reply two', id: 'child-2', label: 'C2' },
          ],
        });
      });
      expect(result.current.childDescriptions.get('child-2')).toBe('Reply two');

      act(() => {
        result.current.setPost({ ...savedPost, children: [] });
      });
      expect(result.current.childDescriptions.size).toBe(0);
    });
  });
});
