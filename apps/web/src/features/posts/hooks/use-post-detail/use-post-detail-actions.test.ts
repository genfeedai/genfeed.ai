import { createMessageLog } from '@app-tests/message-log.fake';
import { TargetExecutionState } from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import type { PostsService } from '@genfeedai/services/content/posts.service';
import type { ReleaseGroupsService } from '@genfeedai/services/content/release-groups.service';
import { act, renderHook } from '@testing-library/react';
import { type SetStateAction, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type UsePostDetailActionsOptions,
  usePostDetailActions,
} from '@/features/posts/hooks/use-post-detail/use-post-detail-actions';

/** The delete dialog the page has open, if any. */
const dialog = vi.hoisted(() => ({
  removal: null as {
    confirm: () => void | Promise<void>;
    postIds: string[];
  } | null,
}));

vi.mock(
  '@/features/posts/hooks/use-confirm-post-removal/use-confirm-post-removal',
  () => ({
    useConfirmPostRemoval:
      () =>
      (
        posts: IPost[],
        onRemoved: (removedIds: string[]) => void | Promise<void>,
      ) => {
        const postIds = posts.map(({ id }) => id);
        dialog.removal = { confirm: () => onRemoved(postIds), postIds };
      },
  }),
);
vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme${path}` }),
}));

type Row = Record<string, unknown> & {
  description: string;
  id: string;
  targetError?: { code?: string; message: string } | null;
  targetExecutionState: TargetExecutionState;
};

const NO_TEXT = 'The AI returned no text for this rewrite. Try again.';
/** A server fault, as the API client reports it: nothing the member can fix. */
const serverFault = () => Object.assign(new Error('down'), { status: 500 });
const TOO_LONG =
  'The rewrite does not fit the 280-character limit for twitter. Shorten the instruction or the draft and try again.';

interface PageOptions {
  /** `false` when the typed text cannot be saved. */
  canSaveDrafts?: boolean;
  hasPost?: boolean;
  options?: Partial<UsePostDetailActionsOptions>;
  post?: Partial<Row>;
}

/**
 * The page over a small release API that holds one post and its sibling. It
 * stamps publishing itself and refuses what the real one refuses.
 */
function renderActions({
  canSaveDrafts = true,
  hasPost = true,
  options = {},
  post = {},
}: PageOptions = {}) {
  const rows: Row[] = [
    {
      description: 'Stored text',
      id: 'post-1',
      targetExecutionState: TargetExecutionState.DRAFT,
      ...post,
    },
    {
      description: 'Sibling',
      id: 'post-2',
      targetExecutionState: TargetExecutionState.PAUSED,
    },
  ];
  const server = {
    /** Why this post cannot go on the schedule, if it cannot. */
    hold: null as string | null,
    /** Leaves this post out of what a release write answers. */
    isTargetOmitted: false,
    /** Return an error to have the API refuse an operation. */
    refuse: (_operation: string): unknown => null,
    rewrite: 'Enhanced text',
    rewriteRequests: [] as unknown[][],
    row: rows[0],
    sibling: rows[1],
  };
  const perform = (operation: string) => {
    const refusal = server.refuse(operation);
    if (refusal) throw refusal;
  };
  const target = (groupId: string, postId: string): Row => {
    const row = rows.find(({ id }) => id === postId);
    if (groupId !== 'release-1' || !row) throw new Error('404');
    return row;
  };
  const release = () => ({
    id: 'release-1',
    targets: rows
      .filter(({ id }) => !(server.isTargetOmitted && id === 'post-1'))
      .map(({ id, targetError, targetExecutionState }) => ({
        error: targetError ?? undefined,
        executionState: targetExecutionState,
        id,
      })),
  });
  const putOnSchedule = (row: Row) => {
    row.targetExecutionState = server.hold
      ? TargetExecutionState.PAUSED
      : TargetExecutionState.SCHEDULED;
    row.targetError = server.hold ? { message: server.hold } : null;
  };
  const releases = {
    ensureFromPost: async (postId: string) => {
      perform('ensureFromPost');
      target('release-1', postId);
      return release();
    },
    publishTargetNow: async (
      groupId: string,
      postId: string,
      expected?: { scheduledDate: string | null; state: string },
    ) => {
      perform('publishTargetNow');
      const row = target(groupId, postId);
      const isStopped = Boolean(row.targetError);
      const isWhatTheMemberSaw =
        expected?.state === row.targetExecutionState &&
        expected?.scheduledDate === row.scheduledDate;
      if (isStopped !== Boolean(expected) || (expected && !isWhatTheMemberSaw))
        throw Object.assign(new Error('The schedule changed.'), {
          status: 409,
        });
      row.targetExecutionState = TargetExecutionState.PUBLISHING;
      return release();
    },
    publishTargetViaTikTokApp: async (groupId: string, postId: string) => {
      perform('publishTargetViaTikTokApp');
      target(groupId, postId).isInTikTokInbox = true;
      return release();
    },
    resume: async (groupId: string, postId: string) => {
      perform('resume');
      const row = target(groupId, postId);
      row.approvedText = row.description;
      putOnSchedule(row);
      return release();
    },
    scheduleTarget: async (
      groupId: string,
      postId: string,
      scheduledDate: string,
    ) => {
      perform('scheduleTarget');
      const row = target(groupId, postId);
      row.scheduledDate = scheduledDate;
      putOnSchedule(row);
      return release();
    },
  };
  const posts = {
    answerLiveCheck: async (_id: string, isLive: boolean) => {
      perform('answerLiveCheck');
      server.row.isLive = isLive;
    },
    draftThread: async (id: string, count: number, tone?: string) => {
      perform('draftThread');
      server.rewriteRequests.push([id, count, tone]);
      return server.rewrite ? ['Reply one', 'Reply two'] : [];
    },
    editOnPlatform: async (_id: string, changes: object) => {
      perform('editOnPlatform');
      Object.assign(server.row, changes);
    },
    enhance: async (...request: unknown[]) => {
      perform('enhance');
      server.rewriteRequests.push(request);
      const { isDraft } = (request[3] ?? {}) as { isDraft?: boolean };
      if (!isDraft) server.row.description = server.rewrite;
      return { description: server.rewrite };
    },
    retry: async () => {
      perform('retry');
      server.row.targetExecutionState = TargetExecutionState.PUBLISHING;
    },
  };

  const log = createMessageLog();
  const visited: string[] = [];
  const busy = new Map<string, string | null>();
  /** What the page was told is in progress, change by change. */
  const progress = [''];
  const track =
    <T>(key: string, describe: (value: T) => string | null) =>
    (next: SetStateAction<T>) => {
      busy.set(key, describe(next as T));
      const shown = [...busy.values()].filter(Boolean).join(', ');
      if (progress.at(-1) !== shown) progress.push(shown);
    };
  const autoSaveRefs = {
    currentDescriptions: { current: new Map([['post-1', 'Typed text']]) },
    currentLabels: { current: new Map([['post-1', 'Typed label']]) },
    lastSavedDescriptions: { current: new Map<string, string>() },
    lastSavedLabels: { current: new Map<string, string>() },
    timeouts: { current: new Map<string, NodeJS.Timeout>() },
  };
  const adopted: object[] = [];
  const view = renderHook(() => {
    const [current, setCurrent] = useState({ ...server.row });
    const actions = usePostDetailActions({
      adoptSavedText: (changes) => adopted.push(changes),
      autoSaveRefs,
      fetchPost: async () => setCurrent({ ...server.row }),
      flushDrafts: async () => {
        if (canSaveDrafts) server.row.description = 'Typed text';
        return canSaveDrafts;
      },
      getPostsService: async () => posts as unknown as PostsService,
      getReleaseGroupsService: async () =>
        releases as unknown as ReleaseGroupsService,
      isContentDirty: false,
      isScheduleDirty: false,
      notificationsService: log.notificationsService,
      post: hasPost ? (current as unknown as IPost) : null,
      router: {
        push: (path: string) => visited.push(path),
      } as unknown as UsePostDetailActionsOptions['router'],
      scheduleDraft: '',
      setEnhancingAction: track<string | null>('action', (action) => action),
      setEnhancingPostId: track<string | null>(
        'post',
        (id) => id && `rewriting ${id}`,
      ),
      setIsSavingDescription: track<boolean>('text', (isSaving) =>
        isSaving ? 'saving text' : null,
      ),
      setIsSavingSchedule: track<boolean>('schedule', (isSaving) =>
        isSaving ? 'saving schedule' : null,
      ),
      updateActivePost: async (updates) => {
        if (server.refuse('updateActivePost')) return null;
        Object.assign(server.row, updates);
        return current as unknown as IPost;
      },
      ...options,
    });
    return { actions, current };
  });

  return {
    ...view,
    adopted,
    autoSaveRefs,
    messages: log.messages,
    progress,
    run: async <T>(
      action: (
        actions: ReturnType<typeof usePostDetailActions>,
      ) => T | Promise<T>,
    ): Promise<T> => {
      let answer: T | undefined;
      await act(async () => {
        answer = await action(view.result.current.actions);
      });
      return answer as T;
    },
    server,
    visited,
  };
}

type Page = ReturnType<typeof renderActions>;
const AT = '2099-06-01T10:00';
const withSchedule = (scheduleDraft: string) => ({
  options: { isScheduleDirty: true, scheduleDraft },
});

describe('usePostDetailActions', () => {
  beforeEach(() => {
    dialog.removal = null;
  });

  describe('saving the text', () => {
    it.each([
      [true, [['success', 'Post updated']]],
      [false, []],
    ])(
      'confirms only a save that worked (%s)',
      async (canSaveDrafts, messages) => {
        const page = renderActions({
          canSaveDrafts,
          options: { isContentDirty: true },
        });

        await page.run((actions) => actions.handleContentSave());

        expect(page.messages).toEqual(messages);
        expect(page.progress).toEqual(['', 'saving text', '']);
      },
    );

    it('does nothing when nothing was typed', async () => {
      const page = renderActions();

      await page.run((actions) => actions.handleContentSave());

      expect(page.server.row.description).toBe('Stored text');
      expect(page.messages).toEqual([]);
    });
  });

  it.each([
    'handlePublishNow',
    'handleRetryPublish',
    'handleApproveHeld',
    'handlePublishViaTikTokApp',
    'handleScheduleSave',
  ] as const)(
    '%s leaves the post alone when the typed text cannot be saved',
    async (action) => {
      const page = renderActions({
        canSaveDrafts: false,
        ...withSchedule(AT),
      });
      const before = { ...page.server.row };

      await page.run((actions) => actions[action]());

      expect(page.server.row).toEqual(before);
      expect(page.messages).toEqual([]);
      expect(page.progress.at(-1)).toBe('');
    },
  );

  describe('scheduling', () => {
    it('puts the typed text on the schedule and shows it', async () => {
      const page = renderActions(withSchedule(AT));

      await page.run((actions) => actions.handleScheduleSave());

      expect(page.server.row).toMatchObject({
        description: 'Typed text',
        scheduledDate: AT,
        targetExecutionState: TargetExecutionState.SCHEDULED,
      });
      expect(page.result.current.current.scheduledDate).toBe(AT);
      expect(page.messages).toEqual([['success', 'Schedule date updated']]);
      expect(page.progress).toEqual(['', 'saving schedule', '']);
    });

    it.each([
      ['Approval required', false, 'Approval required'],
      [null, true, 'Could not confirm the schedule for this post.'],
    ])(
      "says why this post was held (%s), whatever its sibling's state",
      async (hold, isTargetOmitted, message) => {
        const page = renderActions(withSchedule(AT));
        Object.assign(page.server, { hold, isTargetOmitted });
        page.server.sibling.targetExecutionState =
          TargetExecutionState.SCHEDULED;

        await page.run((actions) => actions.handleScheduleSave());

        expect(page.messages).toEqual([['error', message]]);
      },
    );

    it('takes the post off the schedule when the date is cleared', async () => {
      const page = renderActions({
        ...withSchedule(''),
        post: {
          scheduledDate: AT,
          targetExecutionState: TargetExecutionState.SCHEDULED,
        },
      });

      await page.run((actions) => actions.handleScheduleSave());

      expect(page.result.current.current).toMatchObject({
        scheduledDate: '',
        targetExecutionState: TargetExecutionState.DRAFT,
      });
      expect(page.messages).toEqual([['success', 'Schedule date cleared']]);
    });

    it.each([AT, ''])(
      'says so when changing the date to "%s" fails',
      async (scheduleDraft) => {
        const page = renderActions(withSchedule(scheduleDraft));
        page.server.refuse = serverFault;

        await page.run((actions) => actions.handleScheduleSave());

        expect(page.messages).toEqual([['error', 'Failed to update schedule']]);
        expect(page.progress.at(-1)).toBe('');
      },
    );

    it('says why the server refused the new date', async () => {
      const page = renderActions(withSchedule(AT));
      page.server.refuse = () => ({
        response: {
          data: {
            errors: [{ detail: 'Reconnect the channel first.', status: '409' }],
          },
        },
      });

      await page.run((actions) => actions.handleScheduleSave());

      expect(page.messages).toEqual([
        ['error', 'Reconnect the channel first.'],
      ]);
    });

    it('does nothing when the date was not changed', async () => {
      const page = renderActions();

      await page.run((actions) => actions.handleScheduleSave());

      expect(page.server.row.scheduledDate).toBeUndefined();
      expect(page.messages).toEqual([]);
    });
  });

  describe('publishing', () => {
    const publishNow = (page: Page) =>
      page.run((actions) => actions.handlePublishNow());

    it('publishes the typed text now, without a date of its own', async () => {
      const page = renderActions();

      await publishNow(page);

      expect(page.server.row).toEqual({
        description: 'Typed text',
        id: 'post-1',
        targetExecutionState: TargetExecutionState.PUBLISHING,
      });
      expect(page.messages).toEqual([['success', 'Publishing now']]);
    });

    it('publishes a stopped schedule only as the member saw it', async () => {
      const post = {
        scheduledDate: '2026-01-03T10:00:00.000Z',
        targetError: {
          code: 'schedule_approval_refused',
          isRetryable: false,
          message: 'Video too large',
        },
        targetExecutionState: TargetExecutionState.PAUSED,
      };
      const page = renderActions({ post });
      await publishNow(page);
      expect(page.server.row.targetExecutionState).toBe(
        TargetExecutionState.PUBLISHING,
      );

      const stale = renderActions({ post });
      stale.server.row.scheduledDate = '2026-02-01T10:00:00.000Z';
      await publishNow(stale);
      expect(stale.server.row.targetExecutionState).toBe(
        TargetExecutionState.PAUSED,
      );
      expect(stale.messages).toEqual([['error', 'The schedule changed.']]);
    });

    it('retries a failed post without touching its schedule', async () => {
      const page = renderActions({
        post: { targetExecutionState: TargetExecutionState.FAILED },
      });
      // The release cannot schedule or publish a failed post.
      page.server.refuse = (operation) =>
        operation === 'retry' ? null : new Error('409');

      await page.run((actions) => actions.handleRetryPublish());

      expect(page.result.current.current.targetExecutionState).toBe(
        TargetExecutionState.PUBLISHING,
      );
      expect(page.messages).toEqual([['success', 'Retrying publish']]);
    });

    it('says the TikTok Inbox upload is queued, not published', async () => {
      const page = renderActions();

      await page.run((actions) => actions.handlePublishViaTikTokApp());

      expect(page.result.current.current.isInTikTokInbox).toBe(true);
      expect(page.messages).toEqual([['info', 'TikTok Inbox upload queued']]);
    });

    it.each([
      ['handlePublishNow', 'Failed to publish now'],
      ['handleRetryPublish', 'Failed to retry publish'],
      ['handlePublishViaTikTokApp', 'Failed to send video to TikTok app'],
      ['handleApproveHeld', 'Failed to approve this post'],
    ] as const)('%s says so when it fails', async (action, message) => {
      const page = renderActions();
      page.server.refuse = serverFault;

      await page.run((actions) => actions[action]());

      expect(page.messages).toEqual([['error', message]]);
      expect(page.progress).toEqual(['', 'saving schedule', '']);
    });
  });

  describe('approving a held post', () => {
    const post = { targetExecutionState: TargetExecutionState.PAUSED };
    const approve = (page: Page) =>
      page.run((actions) => actions.handleApproveHeld());

    it('approves the text on screen and leaves a held sibling paused', async () => {
      const page = renderActions({ post });

      await approve(page);

      expect(page.server.row).toMatchObject({
        approvedText: 'Typed text',
        targetExecutionState: TargetExecutionState.SCHEDULED,
      });
      expect(page.server.sibling.targetExecutionState).toBe(
        TargetExecutionState.PAUSED,
      );
      expect(page.messages).toEqual([['success', 'Post approved']]);
    });

    it.each([
      [
        'Instagram needs at least one image or video.',
        false,
        'Instagram needs at least one image or video.',
      ],
      [null, true, expect.stringContaining('could not be approved yet')],
    ])(
      'does not call a post approved that stayed held (%s)',
      async (hold, isTargetOmitted, message) => {
        const page = renderActions({ post });
        Object.assign(page.server, { hold, isTargetOmitted });
        page.server.sibling.targetExecutionState =
          TargetExecutionState.SCHEDULED;

        await approve(page);

        expect(page.messages).toEqual([['error', message]]);
      },
    );
  });

  describe('editing a published post on its network', () => {
    const changes = { description: '<p>New</p>' };

    it('shows the edit once the network took it', async () => {
      const page = renderActions();

      expect(
        await page.run((actions) => actions.handleEditOnPlatform(changes)),
      ).toBe(true);

      expect(page.result.current.current.description).toBe('<p>New</p>');
      expect(page.adopted).toEqual([changes]);
      expect(page.messages).toEqual([
        ['success', 'Post updated on the network'],
      ]);
    });

    it.each([
      [
        new Error('502'),
        'The network did not accept the edit. Nothing was changed.',
      ],
      [
        { errors: [{ detail: 'Posts can be edited for 1 hour.' }] },
        'Posts can be edited for 1 hour.',
      ],
    ])('changes nothing when it is refused (%#)', async (error, message) => {
      const page = renderActions();
      page.server.refuse = () => error;

      expect(
        await page.run((actions) => actions.handleEditOnPlatform(changes)),
      ).toBe(false);

      expect(page.result.current.current.description).toBe('Stored text');
      expect(page.adopted).toEqual([]);
      expect(page.messages).toEqual([['error', message]]);
    });
  });

  describe('answering whether a post still exists', () => {
    it.each([
      [true, 'Genfeed will check this post again'],
      [false, 'Post marked as deleted'],
    ])('stores the answer (%s)', async (isLive, message) => {
      const page = renderActions();

      expect(
        await page.run((actions) => actions.handleAnswerLiveCheck(isLive)),
      ).toBe(true);

      expect(page.result.current.current.isLive).toBe(isLive);
      expect(page.messages).toEqual([['success', message]]);
    });

    it('says so when the answer was not saved', async () => {
      const page = renderActions();
      page.server.refuse = () => new Error('down');

      expect(
        await page.run((actions) => actions.handleAnswerLiveCheck(false)),
      ).toBe(false);

      expect(page.messages).toEqual([
        ['error', 'Your answer was not saved. Try again.'],
      ]);
    });
  });

  describe('deleting the post', () => {
    it('asks first, then leaves for Publishing', async () => {
      const page = renderActions();

      await page.run((actions) => actions.handleDeletePost());
      expect(dialog.removal?.postIds).toEqual(['post-1']);
      expect(page.visited).toEqual([]);

      await act(async () => dialog.removal?.confirm());
      expect(page.visited).toEqual(['/acme/publishing']);
    });

    it('closes the side panel instead of leaving the list', async () => {
      let isPanelOpen = true;
      const page = renderActions({
        options: {
          onDeleted: () => {
            isPanelOpen = false;
          },
        },
      });

      await page.run((actions) => actions.handleDeletePost());
      expect(isPanelOpen).toBe(true);
      await act(async () => dialog.removal?.confirm());

      expect(isPanelOpen).toBe(false);
      expect(page.visited).toEqual([]);
    });

    it('drops the pending auto-save of a deleted post, but not before', async () => {
      vi.useFakeTimers();
      const page = renderActions();
      let isAutoSaved = false;
      page.autoSaveRefs.timeouts.current.set(
        'post-1',
        setInterval(() => {
          isAutoSaved = true;
        }, 1_000),
      );

      await page.run((actions) => actions.handleDeletePost());
      expect(page.autoSaveRefs.timeouts.current.size).toBe(1);
      expect(page.autoSaveRefs.lastSavedDescriptions.current.size).toBe(0);

      await act(async () => dialog.removal?.confirm());
      vi.advanceTimersByTime(5_000);
      vi.useRealTimers();

      expect(isAutoSaved).toBe(false);
      expect(page.autoSaveRefs.timeouts.current.size).toBe(0);
      expect(page.autoSaveRefs.lastSavedDescriptions.current).toEqual(
        page.autoSaveRefs.currentDescriptions.current,
      );
      expect(page.autoSaveRefs.lastSavedLabels.current).toEqual(
        page.autoSaveRefs.currentLabels.current,
      );
    });
  });

  it('does nothing before the post has loaded', async () => {
    const page = renderActions({ hasPost: false, ...withSchedule(AT) });

    const answers = await page.run(async (actions) => {
      actions.handleDeletePost();
      await actions.handleScheduleSave();
      await actions.handlePublishNow();
      await actions.handleApproveHeld();
      await actions.handleRetryPublish();
      await actions.handlePublishViaTikTokApp();
      return [
        await actions.handleQuickAction('post-1', 'prompt', 'boost'),
        await actions.handlePerTweetEnhance('post-1', 'prompt'),
        await actions.handleDraftThread('post-1'),
        await actions.handleEditOnPlatform({ label: 'x' }),
        await actions.handleAnswerLiveCheck(true),
      ];
    });

    expect(answers).toEqual([null, null, null, false, false]);
    expect(dialog.removal).toBeNull();
    expect(page.messages).toEqual([]);
    expect(page.progress).toEqual(['']);
  });

  describe('AI rewrites', () => {
    const rewrite = (page: Page) =>
      page.run((actions) => actions.handlePerTweetEnhance('post-1', 'prompt'));

    it('proposes a whole rewrite and leaves the stored post as it was', async () => {
      const page = renderActions();
      page.server.rewrite = `${'a'.repeat(275)} END.`;

      const quick = await page.run((actions) =>
        actions.handleQuickAction('post-1', 'make it pop', 'boost', 'viral'),
      );
      const reply = await page.run((actions) =>
        actions.handlePerTweetEnhance('child-1', 'shorter', 'casual'),
      );

      expect([quick, reply]).toEqual([
        page.server.rewrite,
        page.server.rewrite,
      ]);
      expect(page.server.rewriteRequests).toEqual([
        ['post-1', 'make it pop', 'viral', { isDraft: true }],
        ['child-1', 'shorter', 'casual', { isDraft: true }],
      ]);
      expect(page.server.row.description).toBe('Stored text');
      expect(page.messages).toEqual([]);
      expect(page.progress).toContain('rewriting post-1, boost');
      expect(page.progress).toContain('rewriting child-1');
      expect(page.progress.at(-1)).toBe('');
    });

    it('says so when the AI returned no text', async () => {
      const page = renderActions();
      page.server.rewrite = '';

      expect(await rewrite(page)).toBeNull();

      expect(page.messages).toEqual([['error', NO_TEXT]]);
    });

    it.each([
      [{ errors: [{ detail: NO_TEXT, status: '503' }] }, NO_TEXT],
      [{ errors: [{ code: '503', detail: NO_TEXT }] }, NO_TEXT],
      [
        {
          response: { data: { errors: [{ detail: NO_TEXT, status: 503 }] } },
        },
        NO_TEXT,
      ],
      [
        {
          errors: [
            { detail: TOO_LONG, status: '422', title: 'Enhancement failed' },
          ],
        },
        TOO_LONG,
      ],
    ])('gives the documented reason for %j', async (error, reason) => {
      const page = renderActions();
      page.server.refuse = () => error;

      expect(await rewrite(page)).toBeNull();

      expect(page.messages).toEqual([
        ['error', `Failed to rewrite. ${reason}`],
      ]);
    });

    it.each([
      'not an error object',
      new Error('Internal provider failure'),
      { errors: 'malformed' },
      { errors: [null, 'malformed'] },
      { errors: [{ detail: { message: 'private' }, status: '503' }] },
      { errors: [{ detail: 503, status: '503' }] },
      { errors: [{ status: '503', title: 'Internal provider failure' }] },
      { errors: [{ detail: NO_TEXT }] },
      { errors: [{ detail: 'Internal provider failure', status: '422' }] },
      { errors: [{ detail: NO_TEXT, status: '422' }] },
      { errors: [{ detail: `${TOO_LONG} Internal failure`, status: '422' }] },
      ...[400, 401, 403, 404, 429, 500, 502, 504].map((status) => ({
        errors: [{ detail: NO_TEXT, status }],
      })),
      ...[
        'Provider request failed: internal configuration',
        'Contact private-user@example.test for access',
        'Authorization: Bearer synthetic-private-token',
        `${NO_TEXT}\nInternal failure`,
        '<script>internalFailure()</script>',
        'x'.repeat(201),
        ' '.repeat(400),
      ].map((detail) => ({ errors: [{ detail, status: '503' }] })),
    ])('keeps every other failure to itself: %j', async (error) => {
      const page = renderActions();
      page.server.refuse = () => error;

      expect(await rewrite(page)).toBeNull();

      expect(page.messages).toEqual([
        ['error', 'Failed to rewrite. Try again.'],
      ]);
      expect(page.server.row.description).toBe('Stored text');
      expect(page.progress.at(-1)).toBe('');
    });
  });

  describe('drafting a thread', () => {
    it('proposes four replies without saving them', async () => {
      const page = renderActions();

      expect(
        await page.run((actions) =>
          actions.handleDraftThread('post-1', 'casual'),
        ),
      ).toEqual(['Reply one', 'Reply two']);

      expect(page.server.rewriteRequests).toEqual([['post-1', 4, 'casual']]);
      expect(page.messages).toEqual([]);
      expect(page.progress).toEqual(['', 'rewriting post-1', '']);
    });

    it('proposes nothing when none came back, and says so when it failed', async () => {
      const empty = renderActions();
      empty.server.rewrite = '';
      expect(
        await empty.run((actions) => actions.handleDraftThread('post-1')),
      ).toBeNull();
      expect(empty.messages).toEqual([]);

      const failed = renderActions();
      failed.server.refuse = () => new Error('down');
      expect(
        await failed.run((actions) => actions.handleDraftThread('post-1')),
      ).toBeNull();
      expect(failed.messages).toEqual([
        ['error', 'Failed to draft the thread. Try again.'],
      ]);
    });
  });
});
