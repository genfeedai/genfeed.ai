import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import { ProcessedTweetsService } from '@api/collections/processed-tweets/services/processed-tweets.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import {
  type SystemWorkflowActionRequest,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { CacheService } from '@api/services/cache/cache.service';
import {
  getTwitterRetryAfterMs,
  isTwitterCreditsDepletedError,
} from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import {
  buildReplyPostWatchWorkflowDefinition,
  REPLY_INGESTION_ACTION_IDS,
  type ReplyInboundWorkflowInput,
  type ReplyPostWatchBlockedReason,
  type ReplyPostWatchWorkflowInput,
  type ReplyPostWatchWorkflowResult,
} from '@api/services/reply-bot/reply-ingestion-workflow-definition';
import {
  REPLY_POST_WATCH_BACKOFF_FALLBACK_MS,
  REPLY_POST_WATCH_BACKOFF_MAX_MS,
  REPLY_POST_WATCH_DELAYS_MINUTES,
  REPLY_POST_WATCH_MAX_ATTEMPTS,
  replyPostWatchBackoffKey,
} from '@api/services/reply-bot/reply-post-watch.constants';
import {
  type SocialContentData,
  SocialMonitorService,
} from '@api/services/reply-bot/social-monitor.service';
import {
  Platform,
  ReplyBotPlatform,
  ReplyBotType,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { Traced } from '@libs/tracing/traced';
import { Injectable, type OnModuleInit } from '@nestjs/common';

type WatchFetchResult = ReplyPostWatchWorkflowInput & {
  blockedReason?: ReplyPostWatchBlockedReason;
  commentsFound: number;
  items: ReplyInboundWorkflowInput[];
};

@Traced()
@Injectable()
export class ReplyPostWatchService implements OnModuleInit {
  constructor(
    private readonly socialMonitorService: SocialMonitorService,
    private readonly processedTweetsService: ProcessedTweetsService,
    private readonly workflowRunner: SystemWorkflowRunnerService,
    private readonly workflowQueue: WorkflowExecutionQueueService,
    private readonly cacheService: CacheService,
  ) {}

  onModuleInit(): void {
    this.workflowRunner.registerWorkflow(
      buildReplyPostWatchWorkflowDefinition(),
    );
    this.workflowRunner.registerAction(
      REPLY_INGESTION_ACTION_IDS.FETCH_POST_WATCH,
      (request) => this.fetchAction(request),
    );
    this.workflowRunner.registerAction(
      REPLY_INGESTION_ACTION_IDS.FINALIZE_POST_WATCH,
      (request) => this.finalizeAction(request),
    );
  }

  async schedulePostWatch(params: {
    brandId: string;
    organizationId: string;
    platform?: Platform.TWITTER | Platform.YOUTUBE | 'twitter' | 'youtube';
    postId: string;
    postPreview?: string;
  }): Promise<{ scheduled: number }> {
    assertPlatformAvailable(params.platform);
    const platform =
      String(params.platform) === 'youtube'
        ? Platform.YOUTUBE
        : Platform.TWITTER;
    const definition = buildReplyPostWatchWorkflowDefinition();
    const jobs = await Promise.all(
      REPLY_POST_WATCH_DELAYS_MINUTES.map((delayMinutes, attempt) => {
        const request: ReplyPostWatchWorkflowInput = {
          attempt,
          brandId: params.brandId,
          maxAttempts: REPLY_POST_WATCH_MAX_ATTEMPTS,
          organizationId: params.organizationId,
          platform,
          postId: params.postId,
          ...(params.postPreview === undefined
            ? {}
            : { postPreview: params.postPreview }),
        };
        return this.workflowQueue.queueSystemWorkflow(
          {
            actionType: definition.canonicalId,
            canonicalId: definition.canonicalId,
            inputValues: { request },
            metadata: { attempt, postId: params.postId },
            organizationId: params.organizationId,
            source: 'reply-post-watch-series',
            trigger: WorkflowExecutionTrigger.SCHEDULED,
          },
          `reply-post-watch-${params.organizationId}-${platform}-${params.postId}-${attempt}`,
          {
            delayMs: delayMinutes * 60 * 1000,
            dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
          },
        );
      }),
    );
    return { scheduled: jobs.length };
  }

  async runWatchAttempt(
    data: ReplyPostWatchWorkflowInput,
  ): Promise<ReplyPostWatchWorkflowResult> {
    const definition = buildReplyPostWatchWorkflowDefinition();
    const request: ReplyPostWatchWorkflowInput = {
      attempt: data.attempt,
      brandId: data.brandId,
      maxAttempts: data.maxAttempts,
      organizationId: data.organizationId,
      platform: data.platform,
      postId: data.postId,
      ...(data.postPreview === undefined
        ? {}
        : { postPreview: data.postPreview }),
    };
    const { result } =
      await this.workflowRunner.runWorkflow<ReplyPostWatchWorkflowResult>({
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: { request },
        organizationId: data.organizationId,
        source: 'ReplyPostWatchService.runWatchAttempt',
        trigger: WorkflowExecutionTrigger.SCHEDULED,
      });
    return result;
  }

  private async fetchAction(
    action: SystemWorkflowActionRequest,
  ): Promise<WatchFetchResult> {
    const request = this.readInput(action.input.request);
    const watchPlatform =
      request.platform === Platform.YOUTUBE
        ? ReplyBotPlatform.YOUTUBE
        : ReplyBotPlatform.TWITTER;
    const wirePlatform =
      watchPlatform === ReplyBotPlatform.YOUTUBE
        ? Platform.YOUTUBE
        : Platform.TWITTER;
    const comments = await this.readComments(watchPlatform, request);
    if (comments === 'credits_depleted') {
      return {
        ...request,
        blockedReason: comments,
        commentsFound: 0,
        items: [],
      };
    }
    const items: ReplyInboundWorkflowInput[] = [];
    for (const comment of comments) {
      const already = await this.processedTweetsService.isProcessed(
        comment.id,
        request.organizationId,
        ReplyBotType.COMMENT_RESPONDER,
      );
      if (!already) {
        items.push({
          brandId: request.brandId,
          ...(comment.authorId === undefined
            ? {}
            : { commentAuthorId: comment.authorId }),
          commentAuthorUsername: comment.authorUsername,
          commentId: comment.id,
          commentText: comment.text,
          organizationId: request.organizationId,
          parentPostId: request.postId,
          ...(request.postPreview === undefined
            ? {}
            : { parentPostPreview: request.postPreview }),
          platform: wirePlatform,
          receivedAt: new Date().toISOString(),
          source: 'post-watch',
        });
      }
    }
    return { ...request, commentsFound: comments.length, items };
  }

  /**
   * The post's comments, or why X could not be read. Out of credits is not a
   * failed attempt: a retry cannot help, so X is left alone for the brand until
   * the backoff ends and a later attempt of the series reads the post again.
   */
  private async readComments(
    platform: ReplyBotPlatform,
    request: ReplyPostWatchWorkflowInput,
  ): Promise<SocialContentData[] | ReplyPostWatchBlockedReason> {
    const backoffKey = replyPostWatchBackoffKey(
      request.organizationId,
      request.brandId,
    );
    const isX = platform === ReplyBotPlatform.TWITTER;
    if (isX && (await this.cacheService.get(backoffKey))) {
      return 'credits_depleted';
    }
    try {
      return await this.socialMonitorService.getContentComments(
        platform,
        request.postId,
        {
          brandId: request.brandId,
          limit: 40,
          organizationId: request.organizationId,
        },
      );
    } catch (error: unknown) {
      if (!isX || !isTwitterCreditsDepletedError(error)) throw error;
      const backoffMs = getTwitterRetryAfterMs(
        error,
        REPLY_POST_WATCH_BACKOFF_FALLBACK_MS,
        REPLY_POST_WATCH_BACKOFF_MAX_MS,
      );
      await this.cacheService.set(
        backoffKey,
        { until: new Date(Date.now() + backoffMs).toISOString() },
        { ttl: Math.max(60, Math.ceil(backoffMs / 1000)) },
      );
      return 'credits_depleted';
    }
  }

  private async finalizeAction(
    action: SystemWorkflowActionRequest,
  ): Promise<ReplyPostWatchWorkflowResult> {
    const state = this.readRecord(
      action.input.state,
    ) as unknown as WatchFetchResult;
    const batch = this.readRecord(action.input.batch);
    return {
      attempt: state.attempt,
      ...(state.blockedReason === undefined
        ? {}
        : { blockedReason: state.blockedReason }),
      commentsFound: state.commentsFound,
      enqueued: typeof batch.count === 'number' ? batch.count : 0,
      organizationId: state.organizationId,
      postId: state.postId,
    };
  }

  private readInput(value: unknown): ReplyPostWatchWorkflowInput {
    return this.readRecord(value) as unknown as ReplyPostWatchWorkflowInput;
  }

  private readRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }
}
