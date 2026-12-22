import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import {
  buildReplyPostWatchWorkflowDefinition,
  REPLY_INGESTION_ACTION_IDS,
} from '@api/services/reply-bot/reply-ingestion-workflow-definition';
import { ReplyPostWatchService } from '@api/services/reply-bot/reply-post-watch.service';
import type { SocialContentData } from '@api/services/reply-bot/social-monitor.service';
import { Platform } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

type Constructor = ConstructorParameters<typeof ReplyPostWatchService>;

interface QueuedJob {
  attempt: unknown;
  delayMs: number;
  jobId: string;
  platform: unknown;
  source: unknown;
}

/**
 * The service against a workflow registry and a queue that keep what they are
 * given: the registered graph and action ids, and every queued watch job.
 */
function serviceWithRegistry() {
  const workflows: string[] = [];
  const actions: string[] = [];
  const queued: QueuedJob[] = [];
  const workflowRunner = {
    registerAction: (actionId: string) => {
      actions.push(actionId);
    },
    registerWorkflow: (definition: { canonicalId: string }) => {
      workflows.push(definition.canonicalId);
    },
  };
  const workflowQueue = {
    queueSystemWorkflow: async (
      payload: {
        inputValues: { request: { attempt: unknown; platform: unknown } };
        source: unknown;
      },
      jobId: string,
      options: { delayMs: number },
    ) => {
      queued.push({
        attempt: payload.inputValues.request.attempt,
        delayMs: options.delayMs,
        jobId,
        platform: payload.inputValues.request.platform,
        source: payload.source,
      });
      return jobId;
    },
  };
  const service = new ReplyPostWatchService(
    {} as Constructor[0],
    {} as Constructor[1],
    workflowRunner as unknown as Constructor[2],
    workflowQueue as unknown as Constructor[3],
    {} as Constructor[4],
  );
  return { actions, queued, service, workflows };
}

const MINUTE = 60_000;

describe('ReplyPostWatchService workflow boundary', () => {
  it('registers the post-watch graph and its fetch and finalize actions', () => {
    const { actions, service, workflows } = serviceWithRegistry();

    service.onModuleInit();

    expect(workflows).toEqual([
      buildReplyPostWatchWorkflowDefinition().canonicalId,
    ]);
    expect(actions).toEqual([
      REPLY_INGESTION_ACTION_IDS.FETCH_POST_WATCH,
      REPLY_INGESTION_ACTION_IDS.FINALIZE_POST_WATCH,
    ]);
  });

  it('queues the full watch series, from two minutes to a day after publish', async () => {
    const { queued, service } = serviceWithRegistry();

    await expect(
      service.schedulePostWatch({
        brandId: 'brand-1',
        organizationId: 'org-1',
        platform: Platform.YOUTUBE,
        postId: 'video-1',
      }),
    ).resolves.toEqual({ scheduled: 7 });

    // The job id carries the watch identity so a redelivered series replaces
    // its own attempt instead of queueing a duplicate watch.
    expect(
      queued.map(({ attempt, delayMs, jobId }) => [attempt, delayMs, jobId]),
    ).toEqual([
      [0, 2 * MINUTE, 'reply-post-watch-org-1-youtube-video-1-0'],
      [1, 10 * MINUTE, 'reply-post-watch-org-1-youtube-video-1-1'],
      [2, 30 * MINUTE, 'reply-post-watch-org-1-youtube-video-1-2'],
      [3, 120 * MINUTE, 'reply-post-watch-org-1-youtube-video-1-3'],
      [4, 360 * MINUTE, 'reply-post-watch-org-1-youtube-video-1-4'],
      [5, 720 * MINUTE, 'reply-post-watch-org-1-youtube-video-1-5'],
      [6, 1440 * MINUTE, 'reply-post-watch-org-1-youtube-video-1-6'],
    ]);
    expect(new Set(queued.map((job) => job.source))).toEqual(
      new Set(['reply-post-watch-series']),
    );
  });

  it.each([
    [undefined, Platform.TWITTER],
    ['twitter' as const, Platform.TWITTER],
    ['youtube' as const, Platform.YOUTUBE],
  ])('watches platform %j as %s', async (platform, expected) => {
    const { queued, service } = serviceWithRegistry();

    await service.schedulePostWatch({
      brandId: 'brand-1',
      organizationId: 'org-1',
      platform,
      postId: 'post-1',
    });

    expect(new Set(queued.map((job) => job.platform))).toEqual(
      new Set([expected]),
    );
  });
});

type ReadOutcome = Error | Array<Pick<SocialContentData, 'id' | 'text'>>;
type ActionHandler = (request: {
  input: Record<string, unknown>;
}) => Promise<Record<string, unknown>>;

function xError(status: number): Error {
  return Object.assign(new Error(`Request failed with code ${status}`), {
    code: status,
  });
}

/**
 * The registered fetch and finalize actions over a scripted comment reader, a
 * set of already processed comments and a cache that keeps what it is given.
 */
function watchWithReads(outcomes: ReadOutcome[], processed: string[] = []) {
  const handlers = new Map<string, ActionHandler>();
  const cache = new Map<string, unknown>();
  const ttls: Array<number | undefined> = [];
  const reads: string[] = [];
  const service = new ReplyPostWatchService(
    {
      getContentComments: async (_platform: string, postId: string) => {
        reads.push(postId);
        const outcome = outcomes.shift() ?? [];
        if (outcome instanceof Error) throw outcome;
        return outcome.map((comment) => ({
          ...comment,
          authorUsername: 'alice',
        }));
      },
    } as unknown as Constructor[0],
    {
      isProcessed: async (commentId: string) => processed.includes(commentId),
    } as unknown as Constructor[1],
    {
      registerAction: (actionId: string, handler: ActionHandler) => {
        handlers.set(actionId, handler);
      },
      registerWorkflow: () => undefined,
    } as unknown as Constructor[2],
    {} as Constructor[3],
    {
      get: async (key: string) => cache.get(key) ?? null,
      set: async (key: string, value: unknown, options: { ttl?: number }) => {
        cache.set(key, value);
        ttls.push(options.ttl);
        return true;
      },
    } as unknown as Constructor[4],
  );
  service.onModuleInit();

  const run = async (
    actionId: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const handler = handlers.get(actionId);
    if (!handler) throw new Error(`Action not registered: ${actionId}`);
    return handler({ input });
  };
  const attempt = async (request: Record<string, unknown> = {}) => {
    const state = await run(REPLY_INGESTION_ACTION_IDS.FETCH_POST_WATCH, {
      request: {
        attempt: 0,
        brandId: 'brand-1',
        maxAttempts: 7,
        organizationId: 'org-1',
        platform: Platform.TWITTER,
        postId: 'post-1',
        ...request,
      },
    });
    const items = state.items as Array<{ commentId: string }>;
    const result = await run(REPLY_INGESTION_ACTION_IDS.FINALIZE_POST_WATCH, {
      batch: { count: items.length },
      state,
    });
    return { commentIds: items.map((item) => item.commentId), result };
  };
  return { attempt, clearBackoff: () => cache.clear(), reads, ttls };
}

describe('ReplyPostWatchService comment reads', () => {
  it('completes as blocked, not as an empty read, when X credits are depleted', async () => {
    const blocked = await watchWithReads([xError(402)]).attempt();
    const empty = await watchWithReads([[]]).attempt();

    expect(blocked.result).toEqual({
      attempt: 0,
      blockedReason: 'credits_depleted',
      commentsFound: 0,
      enqueued: 0,
      organizationId: 'org-1',
      postId: 'post-1',
    });
    expect(empty.result).toEqual({
      attempt: 0,
      commentsFound: 0,
      enqueued: 0,
      organizationId: 'org-1',
      postId: 'post-1',
    });
  });

  it('leaves X alone for an hour across the brand posts, and only for that brand', async () => {
    const { attempt, reads, ttls } = watchWithReads([xError(402), []]);

    await attempt();
    const next = await attempt({ attempt: 1, postId: 'post-2' });
    await attempt({ brandId: 'brand-2', postId: 'post-3' });

    expect(next.result.blockedReason).toBe('credits_depleted');
    expect(ttls).toEqual([3600]);
    expect(reads).toEqual(['post-1', 'post-3']);
  });

  it('keeps watching YouTube while X is blocked', async () => {
    const { attempt, reads } = watchWithReads([xError(402), []]);

    await attempt();
    const youtube = await attempt({
      platform: Platform.YOUTUBE,
      postId: 'video-1',
    });

    expect(youtube.result).not.toHaveProperty('blockedReason');
    expect(reads).toEqual(['post-1', 'video-1']);
  });

  it('picks up every unprocessed comment once X reads work again', async () => {
    const { attempt, clearBackoff } = watchWithReads(
      [
        xError(402),
        [
          { id: 'c1', text: 'Already answered' },
          { id: 'c2', text: 'Arrived while blocked' },
        ],
      ],
      ['c1'],
    );

    await attempt();
    clearBackoff();
    const recovered = await attempt({ attempt: 3 });

    expect(recovered.commentIds).toEqual(['c2']);
    expect(recovered.result).toEqual({
      attempt: 3,
      commentsFound: 2,
      enqueued: 1,
      organizationId: 'org-1',
      postId: 'post-1',
    });
  });

  it.each([429, 500])('still fails the attempt on an X %i', async (status) => {
    const { attempt, reads } = watchWithReads([xError(status), []]);

    await expect(attempt()).rejects.toMatchObject({ code: status });

    await attempt();
    expect(reads).toHaveLength(2);
  });
});

describe('ReplyPostWatchService YouTube stays inside the Genfeed app', () => {
  const watch = (platform: Platform.TWITTER | Platform.YOUTUBE) => ({
    brandId: 'brand-1',
    organizationId: 'org-1',
    platform,
    postId: 'post-1',
  });

  it.each(OUTSIDE_CALLERS)(
    'queues no YouTube watch for %s',
    async (_name, context) => {
      const { queued, service } = serviceWithRegistry();

      await expect(
        runWithActionOrigin(context, () =>
          service.schedulePostWatch(watch(Platform.YOUTUBE)),
        ),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      expect(queued).toHaveLength(0);
    },
  );

  it.each(OUTSIDE_CALLERS)(
    'still queues an X watch for %s',
    async (_name, context) => {
      const { queued, service } = serviceWithRegistry();

      await runWithActionOrigin(context, () =>
        service.schedulePostWatch(watch(Platform.TWITTER)),
      );

      expect(queued.length).toBeGreaterThan(0);
    },
  );

  it.each(IN_APP_CALLERS)(
    'still queues a YouTube watch for %s',
    async (_name, context) => {
      const { queued, service } = serviceWithRegistry();

      await runWithActionOrigin(context, () =>
        service.schedulePostWatch(watch(Platform.YOUTUBE)),
      );

      expect(queued.length).toBeGreaterThan(0);
    },
  );
});
