import { createMessageLog } from '@app-tests/message-log.fake';
import {
  createFakePostsApi,
  DRAFT_POST,
  type StoredPost,
} from '@app-tests/post-detail.harness';
import {
  PostCategory,
  Status,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { logger } from '@genfeedai/services/core/logger.service';
import { normalizeOperationError } from '@genfeedai/services/core/operation-error';
import { act, renderHook } from '@testing-library/react';
import { useRef, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePostDetailThread } from '@/features/posts/hooks/use-post-detail/use-post-detail-thread';

interface PostUpdate {
  error?: string;
  result?: Partial<IPost>;
  status: Status;
}

/** The live updates the page is listening for. */
const socket = vi.hoisted(() => ({
  subscriptions: [] as Array<{
    event: string;
    handler: (data: never) => void;
  }>,
}));

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketSubscriptions: (subscriptions: typeof socket.subscriptions) => {
    socket.subscriptions = subscriptions;
  },
}));
vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const reply = (id: string, order: number, description: string): StoredPost => ({
  description,
  id,
  label: 'Thread reply',
  order,
  parentId: 'post-1',
});
const GROK = '@grok what do you think?';

function renderThread({
  canAddThread = true,
  loaded = {},
  post = {},
  replies = [],
}: {
  canAddThread?: boolean;
  /** What the page loaded, where it differs from the stored post. */
  loaded?: Partial<IPost>;
  post?: Partial<StoredPost>;
  replies?: StoredPost[];
} = {}) {
  const api = createFakePostsApi([{ ...DRAFT_POST, ...post }, ...replies]);
  const log = createMessageLog();
  /** The text the auto-save treats as already saved. */
  const savedText = new Map<string, string>();
  const savedLabels = new Map<string, string>();
  const view = renderHook(() => {
    const [current, setPost] = useState<IPost | null>(() => ({
      ...api.read('post-1'),
      ...loaded,
    }));
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    const [isExpandingToThread, setIsExpandingToThread] = useState(false);
    const [generatingChildPostIds, setGeneratingChildPostIds] = useState(
      new Set<string>(),
    );
    const [isTogglingGrok, setIsTogglingGrok] = useState(false);
    const [isTogglingFirstComment, setIsTogglingFirstComment] = useState(false);
    const hasInitiatedExpansionRef = useRef(false);
    const children = [...(current?.children ?? [])].sort(
      (a, b) => (a.order ?? 0) - (b.order ?? 0),
    );
    const thread = usePostDetailThread({
      canAddThread,
      fetchPost: async () => setPost(api.read('post-1')),
      firstCommentPost:
        children.find(({ category }) => category === PostCategory.TEXT) ?? null,
      generatingChildPostIds,
      getPostsService: api.getPostsService,
      hasInitiatedExpansionRef,
      isExpandingToThread,
      isLastChildGrokTweet:
        children.at(-1)?.description?.startsWith('@grok') ?? false,
      notificationsService: log.notificationsService,
      post: current,
      setChildDescription: (id, text) =>
        setDrafts((previous) => ({ ...previous, [id]: text })),
      setGeneratingChildPostIds,
      setIsExpandingToThread,
      setIsTogglingFirstComment,
      setIsTogglingGrok,
      setPost,
      sortedChildren: children,
      updateDescriptionRefs: (id, text) => savedText.set(id, text),
      updateLabelRefs: (id, label) => savedLabels.set(id, label),
    });
    return {
      children,
      drafts,
      isBusy: isExpandingToThread || isTogglingFirstComment || isTogglingGrok,
      post: current,
      thread,
    };
  });

  return {
    ...view,
    api,
    messages: log.messages,
    run: (
      action: (thread: ReturnType<typeof usePostDetailThread>) => unknown,
    ) =>
      act(async () => {
        await action(view.result.current.thread);
      }),
    savedLabels,
    savedText,
    /** The thread on screen, in publishing order. */
    shown: () =>
      view.result.current.children.map(({ description }) => description),
  };
}

const receive = (postId: string, update: PostUpdate) =>
  act(() => {
    for (const { event, handler } of socket.subscriptions) {
      if (event === `/posts/${postId}`) handler(update as never);
    }
  });

describe('usePostDetailThread', () => {
  beforeEach(() => {
    socket.subscriptions = [];
  });

  describe('adding replies', () => {
    it('saves the trimmed reply as a draft at the end of the thread', async () => {
      const page = renderThread({ replies: [reply('child-1', 1, 'First')] });

      await page.run((thread) => thread.handleAddReply('  Second  '));

      expect(page.api.thread('post-1')).toEqual(['First', 'Second']);
      expect(page.shown()).toEqual(['First', 'Second']);
      expect(page.api.find('new-1')).toMatchObject({
        credentialId: 'cred-1',
        targetExecutionState: TargetExecutionState.DRAFT,
      });
      expect(page.result.current.drafts).toEqual({ 'new-1': 'Second' });
      expect(page.messages).toEqual([['success', 'New post added to thread']]);
    });

    it('keeps the closing @grok post last', async () => {
      const page = renderThread({
        replies: [reply('child-1', 1, 'First'), reply('grok', 2, GROK)],
      });

      await page.run((thread) => thread.handleAddThreadPosts(['A', 'B']));

      expect(page.api.thread('post-1')).toEqual(['First', 'A', 'B', GROK]);
      expect(page.shown()).toEqual(['First', 'A', 'B', GROK]);
      expect(page.messages).toEqual([
        ['success', 'Added 2 posts to the thread'],
      ]);
    });

    it('keeps the replies saved before a failure and passes the failure on', async () => {
      const page = renderThread({ replies: [reply('grok', 1, GROK)] });
      page.api.refuse = (_operation, { description }) =>
        description === 'B' ? new Error('down') : null;

      await page.run((thread) =>
        expect(thread.handleAddThreadPosts(['A', 'B', 'C'])).rejects.toThrow(
          'down',
        ),
      );

      expect(page.api.thread('post-1')).toEqual(['A', GROK]);
      expect(page.shown()).toEqual(['A', GROK]);
      expect(page.result.current.drafts).toEqual({ 'new-1': 'A' });
      expect(page.messages).toEqual([['error', 'Failed to add to the thread']]);
    });

    it.each([
      ['the reply is blank', {}, '   '],
      ['this post cannot have a thread', { canAddThread: false }, 'Reply'],
    ])('adds nothing when %s', async (_case, options, text) => {
      const page = renderThread(options);

      await page.run((thread) => thread.handleAddReply(text));

      expect(page.api.rows).toHaveLength(1);
      expect(page.messages).toEqual([]);
    });

    it('uses the loaded account when the post only carries that', async () => {
      const page = renderThread({
        post: {
          credential: { id: 'cred-loaded' } as IPost['credential'],
          credentialId: undefined,
        },
      });

      await page.run((thread) => thread.handleAddReply('Reply'));

      expect(page.api.find('new-1').credentialId).toBe('cred-loaded');
    });

    it.each([
      ['no publishing account', { credentialId: undefined }],
      [
        'an account without an id',
        {
          credential: { _id: 'legacy' } as unknown as IPost['credential'],
          credentialId: undefined,
        },
      ],
    ])('saves nothing for a post with %s', async (_case, post) => {
      const page = renderThread({ post });

      await page.run((thread) =>
        expect(thread.handleAddThreadPosts(['A'])).rejects.toThrow(
          'Select a publishing account',
        ),
      );

      expect(page.api.rows).toHaveLength(1);
      expect(page.messages).toEqual([['error', 'Failed to add to the thread']]);
    });

    it('saves nothing for a post that loaded without its id', async () => {
      const page = renderThread({ loaded: { id: '' } });

      await page.run((thread) =>
        expect(thread.handleAddReply('Reply')).rejects.toThrow(
          'Post is missing an id',
        ),
      );

      expect(page.api.rows).toHaveLength(1);
    });

    it('shows the approval hold a new reply puts on a scheduled post', async () => {
      const page = renderThread({
        post: { targetExecutionState: TargetExecutionState.SCHEDULED },
      });
      page.api.refuse = (operation) => {
        if (operation === 'post') {
          page.api.find('post-1').targetExecutionState =
            TargetExecutionState.PAUSED;
        }
        return null;
      };

      await page.run((thread) => thread.handleAddReply('Late reply'));

      expect(page.result.current.post?.targetExecutionState).toBe(
        TargetExecutionState.PAUSED,
      );
    });
  });

  describe('expanding a post into a thread', () => {
    it('fills in each reply as it is written and ends when all are done', async () => {
      const page = renderThread();

      await page.run((thread) => thread.handleExpandToThread(3));
      expect(page.shown()).toEqual(['', '']);
      expect(page.result.current.isBusy).toBe(true);
      expect(page.messages).toEqual([
        ['success', 'Expanding post to 3-tweet thread...'],
      ]);

      receive('expanded-1', {
        result: {
          description: 'Written',
          id: 'expanded-1',
          label: 'Reply 1',
          order: 1,
        },
        status: Status.COMPLETED,
      });
      expect(page.shown()).toEqual(['Written', '']);
      expect(page.result.current.drafts).toEqual({ 'expanded-1': 'Written' });
      expect(page.savedText.get('expanded-1')).toBe('Written');
      expect(page.savedLabels.get('expanded-1')).toBe('Reply 1');
      expect(page.result.current.isBusy).toBe(true);

      receive('expanded-2', { error: 'Out of credits', status: Status.FAILED });
      expect(page.result.current.isBusy).toBe(false);
      expect(page.messages.slice(1)).toEqual([
        ['error', 'Out of credits'],
        ['success', 'Thread expansion completed'],
      ]);
      expect(socket.subscriptions).toEqual([]);
    });

    it('stops being busy and says so when it cannot start', async () => {
      const page = renderThread();
      page.api.refuse = () => new Error('down');

      await page.run((thread) => thread.handleExpandToThread(2));

      expect(page.messages).toEqual([
        ['error', 'Failed to expand post to thread'],
      ]);
      expect(page.result.current.isBusy).toBe(false);
      expect(page.shown()).toEqual([]);
    });
  });

  describe('the closing @grok question', () => {
    it('is added last, with the chosen question or one of ours', async () => {
      const chosen = "@grok What's your take on this?";
      const page = renderThread({ replies: [reply('child-1', 1, 'First')] });
      await page.run((thread) => thread.handleToggleGrokFeedback(true, chosen));
      expect(page.api.thread('post-1')).toEqual(['First', chosen]);
      expect(page.shown()).toEqual(['First', chosen]);
      expect(page.messages).toEqual([
        ['success', 'Grok feedback request tweet added'],
      ]);

      const other = renderThread();
      await other.run((thread) => thread.handleToggleGrokFeedback(true));
      expect(other.api.thread('post-1')).toEqual([
        expect.stringMatching(/^@grok .+/),
      ]);
    });

    it('can be changed', async () => {
      const page = renderThread({ replies: [reply('grok', 1, GROK)] });

      await page.run((thread) => thread.handleSetGrokQuestion('@grok why?'));

      expect(page.api.thread('post-1')).toEqual(['@grok why?']);
      expect(page.shown()).toEqual(['@grok why?']);
      expect(page.result.current.drafts).toEqual({ grok: '@grok why?' });
      expect(page.savedText.get('grok')).toBe('@grok why?');
    });

    it('keeps the old question when the change is refused', async () => {
      const page = renderThread({ replies: [reply('grok', 1, GROK)] });
      page.api.refuse = () => new Error('down');

      await page.run((thread) => thread.handleSetGrokQuestion('@grok why?'));

      expect(page.shown()).toEqual([GROK]);
      expect(page.messages).toEqual([
        ['error', 'Failed to change the @grok question'],
      ]);
    });

    it('is removed, and only it', async () => {
      const page = renderThread({
        replies: [reply('child-1', 1, 'First'), reply('grok', 2, GROK)],
      });

      await page.run((thread) => thread.handleToggleGrokFeedback(false));

      expect(page.api.thread('post-1')).toEqual(['First']);
      expect(page.shown()).toEqual(['First']);
      expect(page.messages).toEqual([
        ['success', 'Grok feedback request tweet removed'],
      ]);
    });

    it('says so when the change fails', async () => {
      const page = renderThread();
      page.api.refuse = () => new Error('down');

      await page.run((thread) => thread.handleToggleGrokFeedback(true));

      expect(page.messages).toEqual([
        ['error', 'Failed to update grok feedback tweet'],
      ]);
      expect(page.shown()).toEqual([]);
      expect(page.result.current.isBusy).toBe(false);
    });
  });

  describe('the first comment', () => {
    it('is added empty, and removed again', async () => {
      const page = renderThread();

      await page.run((thread) => thread.handleToggleFirstComment(true));
      expect(page.api.find('new-1')).toMatchObject({
        category: PostCategory.TEXT,
        description: '',
        label: 'First comment',
        parentId: 'post-1',
      });
      expect(page.shown()).toEqual(['']);

      await page.run((thread) => thread.handleToggleFirstComment(false));
      expect(page.api.thread('post-1')).toEqual([]);
      expect(page.shown()).toEqual([]);
      expect(page.messages).toEqual([
        ['success', 'First comment added'],
        ['success', 'First comment removed'],
      ]);
      expect(page.result.current.isBusy).toBe(false);
    });

    it.each([
      ['a fault', new Error('down'), true],
      [
        // A post whose publishing account was deleted: the API answers 400.
        'a refusal, which is not reported as a fault',
        normalizeOperationError('POST /v1/posts', {
          response: {
            data: {
              errors: [{ detail: 'Credential not found', status: '400' }],
            },
            status: 400,
          },
        }),
        false,
      ],
    ])('stays when removing it meets %s', async (_case, error, isFault) => {
      const page = renderThread({
        replies: [
          { ...reply('comment', 1, 'Hi'), category: PostCategory.TEXT },
        ],
      });
      page.api.refuse = () => error;

      await page.run((thread) => thread.handleToggleFirstComment(false));

      expect(page.shown()).toEqual(['Hi']);
      expect(page.messages).toEqual([
        ['error', 'Failed to update first comment'],
      ]);
      expect(vi.mocked(logger.error).mock.calls.length > 0).toBe(isFault);
      expect(page.result.current.isBusy).toBe(false);
    });
  });

  describe('dragging a reply', () => {
    const replies = [
      reply('a', 1, 'A'),
      reply('b', 2, 'B'),
      reply('c', 3, 'C'),
    ];

    it.each([
      ['down', 'a', 'c', 3, ['B', 'C', 'A']],
      ['up', 'c', 'a', 1, ['C', 'A', 'B']],
    ])(
      'moves it %s and saves the new order',
      async (_direction, dragged, target, order, expected) => {
        const page = renderThread({ replies });

        await page.run((thread) => thread.handleDragStart(dragged));
        expect(page.result.current.thread.draggedPostId).toBe(dragged);
        await page.run((thread) => thread.handleDrop(target, order));

        expect(page.api.thread('post-1')).toEqual(expected);
        expect(page.shown()).toEqual(expected);
        expect(page.messages).toEqual([['success', 'Thread order updated']]);
        expect(page.result.current.thread.draggedPostId).toBeNull();
      },
    );

    it.each([
      ['the @grok post is dragged', 'grok', 'a', 1],
      ['it is dropped on the @grok post', 'a', 'grok', 2],
      ['it is dropped on itself', 'a', 'a', 1],
      ['it is dropped on a post that is gone', 'a', 'gone', 1],
      ['nothing is being dragged', null, 'a', 1],
    ])('changes nothing when %s', async (_case, dragged, target, order) => {
      const page = renderThread({
        replies: [reply('a', 1, 'A'), reply('grok', 2, GROK)],
      });

      await page.run((thread) => {
        if (dragged) thread.handleDragStart(dragged);
      });
      await page.run((thread) => thread.handleDrop(target, order));

      expect(page.api.thread('post-1')).toEqual(['A', GROK]);
      expect(page.messages).toEqual([]);
      expect(page.result.current.thread.draggedPostId).toBeNull();
    });

    it('forgets the drag and its drop line when it ends elsewhere', async () => {
      const page = renderThread({ replies });
      await page.run((thread) => {
        thread.handleDragStart('a');
        thread.setDragOverDividerIndex(2);
      });
      expect(page.result.current.thread.dragOverDividerIndex).toBe(2);

      await page.run((thread) => thread.handleDragEnd());

      expect(page.result.current.thread).toMatchObject({
        draggedPostId: null,
        dragOverDividerIndex: null,
      });
    });

    it('keeps the old order on screen when saving fails', async () => {
      const page = renderThread({ replies });
      page.api.refuse = () => new Error('down');

      await page.run((thread) => thread.handleDragStart('a'));
      await page.run((thread) => thread.handleDrop('c', 3));

      expect(page.shown()).toEqual(['A', 'B', 'C']);
      expect(page.messages).toEqual([['error', 'Failed to reorder thread']]);
    });
  });

  it('drops a deleted reply and its typed text from the page', async () => {
    const page = renderThread({
      replies: [reply('a', 1, 'A'), reply('b', 2, 'B')],
    });

    await page.run((thread) => thread.handleDeleteChild('a'));

    expect(page.shown()).toEqual(['B']);
    expect(page.result.current.drafts).toEqual({ a: '' });
  });
});
