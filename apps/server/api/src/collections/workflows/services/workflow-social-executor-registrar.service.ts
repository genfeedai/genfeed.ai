import { assertYoutubeAvailable } from '@api/action-origin/youtube-app-only.policy';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { SocialInboxService } from '@api/collections/social-inbox/services/social-inbox.service';
import { fillCommenterName } from '@api/collections/social-inbox/services/social-inbox-commenter-name.util';
import { SocialAdapterFactory } from '@api/collections/workflows/services/adapters/social-adapter.factory';
import { YoutubeSocialAdapter } from '@api/collections/workflows/services/adapters/youtube-social.adapter';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { assertSenderPublishesBrand } from '@api/publish-approvals/publish-approval-authorization';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { isTwitterCreditsDepletedError } from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import { buildTwitterStatusUrl } from '@api/services/integrations/twitter/utils/twitter-post-id.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActionOrigin,
  ActivityKey,
  ActivitySource,
  CredentialPlatform,
  Platform,
} from '@genfeedai/contracts';
import {
  CommentTriggerExecutor,
  type DmSender,
  EngagementTriggerExecutor,
  KeywordTriggerExecutor,
  MentionTriggerExecutor,
  NewFollowerTriggerExecutor,
  NewLikeTriggerExecutor,
  NewRepostTriggerExecutor,
  PostReplyExecutor,
  type ReplyPublisher,
  ReportDeliveryExecutor,
  SendDmExecutor,
  SocialReadExecutor,
  type WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

const LEADING_AT_SIGN_PATTERN = /^@/;
const RATE_LIMIT_ERROR_PATTERN = /rate[\s_-]?limit/i;

@Traced()
@Injectable()
export class WorkflowSocialExecutorRegistrarService {
  private readonly logContext = 'WorkflowEngineAdapterService';

  constructor(
    private readonly helper: WorkflowEngineExecutorHelperService,
    private readonly loggerService: LoggerService,
    @Optional() private readonly socialAdapterFactory?: SocialAdapterFactory,
    @Optional() private readonly youtubeSocialAdapter?: YoutubeSocialAdapter,
    @Optional() private readonly socialInboxService?: SocialInboxService,
    @Optional() private readonly twitterService?: TwitterService,
    @Optional() private readonly credentialsService?: CredentialsService,
    @Optional() private readonly activityRecorder?: ActivityRecorderService,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  register(engine: WorkflowEngine): void {
    const platforms = this.socialAdapterFactory?.getSupportedPlatforms() ?? [];
    const postReplyExecutor = new PostReplyExecutor();
    const sendDmExecutor = new SendDmExecutor();
    const followerTriggerExecutor = new NewFollowerTriggerExecutor();
    const mentionTriggerExecutor = new MentionTriggerExecutor();
    const likeTriggerExecutor = new NewLikeTriggerExecutor();
    const repostTriggerExecutor = new NewRepostTriggerExecutor();
    const keywordTriggerExecutor = new KeywordTriggerExecutor();
    const engagementTriggerExecutor = new EngagementTriggerExecutor();
    const commentTriggerExecutor = new CommentTriggerExecutor();
    const socialReadExecutor = new SocialReadExecutor();
    const reportDeliveryExecutor = new ReportDeliveryExecutor();

    if (
      this.socialAdapterFactory ||
      this.youtubeSocialAdapter ||
      this.socialInboxService
    ) {
      this.wireSocialExecutors({
        commentTriggerExecutor,
        engagementTriggerExecutor,
        followerTriggerExecutor,
        keywordTriggerExecutor,
        likeTriggerExecutor,
        mentionTriggerExecutor,
        postReplyExecutor,
        repostTriggerExecutor,
        sendDmExecutor,
      });

      const wiredPlatforms = this.youtubeSocialAdapter
        ? [...new Set([...platforms, 'youtube'])]
        : platforms;
      if (wiredPlatforms.length > 0) {
        this.loggerService.log(
          `${this.logContext} social executors wired for platforms: ${wiredPlatforms.join(', ')}`,
        );
      }
    }

    this.wireSocialReadExecutor(socialReadExecutor);
    this.wireReportDeliveryExecutor(reportDeliveryExecutor);

    for (const executor of [
      postReplyExecutor,
      sendDmExecutor,
      followerTriggerExecutor,
      mentionTriggerExecutor,
      likeTriggerExecutor,
      repostTriggerExecutor,
      keywordTriggerExecutor,
      engagementTriggerExecutor,
      commentTriggerExecutor,
      socialReadExecutor,
      reportDeliveryExecutor,
    ]) {
      engine.registerExecutor(
        executor.nodeType,
        this.helper.wrapEngineExecutor(executor),
      );
    }
  }

  private wireSocialReadExecutor(executor: SocialReadExecutor): void {
    if (!this.twitterService) {
      this.loggerService.warn(
        `${this.logContext} TwitterService unavailable — socialRead node will fail until wired`,
      );
      return;
    }

    const twitterService = this.twitterService;
    const credentialsService = this.credentialsService;

    executor.setProvider(async (params) => {
      if (params.platform !== 'twitter') {
        throw new Error(
          `socialRead does not support platform "${params.platform}" yet`,
        );
      }

      const limit = Math.min(Math.max(params.limit, 1), 50);
      let username = params.username?.replace(LEADING_AT_SIGN_PATTERN, '');
      let accessToken: string | undefined;

      if (params.brandId) {
        accessToken =
          (await twitterService.resolveBrandUserAccessToken(
            params.organizationId,
            params.brandId,
            params.credentialId,
          )) ?? undefined;

        if (!username && credentialsService) {
          // The handle has to come from the same account the token does,
          // otherwise a brand with two X accounts reads one account's timeline
          // through the other account's credentials.
          const credential = await credentialsService.resolveBrandAccount({
            brandId: params.brandId,
            credentialId: params.credentialId,
            organizationId: params.organizationId,
            platform: CredentialPlatform.TWITTER,
          });
          username =
            credential?.username?.replace(LEADING_AT_SIGN_PATTERN, '') ||
            undefined;
        }
      }

      if (params.mode === 'search') {
        const query = params.query?.trim();
        if (!query) {
          throw new Error('query is required for socialRead search mode');
        }
        try {
          const tweets = await twitterService.searchRecentTweets(query, {
            maxResults: Math.min(Math.max(limit, 5), 25),
            sortOrder: 'recency',
          });
          return tweets.map((tweet) => ({
            authorName: tweet.authorName,
            authorUsername: tweet.authorUsername,
            createdAt: tweet.createdAt,
            engagement: tweet.engagement,
            id: tweet.id,
            likes: tweet.likes,
            replies: tweet.replies,
            retweets: tweet.retweets,
            text: tweet.text,
            url: buildTwitterStatusUrl(tweet.id, tweet.authorUsername),
          }));
        } catch (error: unknown) {
          throw formatSocialReadProviderError(error);
        }
      }

      if (params.mode === 'mentions') {
        if (!username) {
          throw new Error(
            'username or a brand with a connected X account is required for mentions mode',
          );
        }
        try {
          const tweets = await twitterService.searchRecentTweets(
            `@${username}`,
            {
              maxResults: Math.min(Math.max(limit, 5), 25),
              sortOrder: 'recency',
            },
          );
          return tweets.map((tweet) => ({
            authorName: tweet.authorName,
            authorUsername: tweet.authorUsername,
            createdAt: tweet.createdAt,
            engagement: tweet.engagement,
            id: tweet.id,
            likes: tweet.likes,
            replies: tweet.replies,
            retweets: tweet.retweets,
            text: tweet.text,
            url: buildTwitterStatusUrl(tweet.id, tweet.authorUsername),
          }));
        } catch (error: unknown) {
          throw formatSocialReadProviderError(error);
        }
      }

      // timeline
      if (!username) {
        throw new Error(
          'username or a brand with a connected X account is required for timeline mode',
        );
      }

      try {
        const posts = await twitterService.getUserTimelineByUsername(username, {
          accessToken,
          maxResults: limit,
        });

        return posts.map((post) => ({
          authorName: post.authorName,
          authorUsername: post.authorUsername ?? username,
          createdAt: post.createdAt?.toISOString?.() ?? undefined,
          id: post.id,
          likes: post.metrics?.likes,
          replies: post.metrics?.comments,
          retweets: post.metrics?.shares,
          text: post.text,
          url: buildTwitterStatusUrl(post.id, post.authorUsername ?? username),
        }));
      } catch (error: unknown) {
        throw formatSocialReadProviderError(error);
      }
    });
  }

  private wireReportDeliveryExecutor(executor: ReportDeliveryExecutor): void {
    const recorder = this.activityRecorder;
    if (!recorder) {
      this.loggerService.warn(
        `${this.logContext} ActivityRecorderService unavailable — reportDelivery node will fail until wired`,
      );
      return;
    }

    executor.setNotificationSender(
      async ({ body, idempotencyKey, organizationId, title, userId }) => {
        try {
          // The report lands in the owner's bell through the alert policy.
          await recorder.record({
            // A preview run has no key; the activity id then dedupes.
            ...(idempotencyKey
              ? {
                  alert: {
                    deduplicationKey: `${ActivityKey.WORKFLOW_REPORT_DELIVERED}/${idempotencyKey}`,
                  },
                }
              : {}),
            data: { body },
            key: ActivityKey.WORKFLOW_REPORT_DELIVERED,
            organizationId,
            source: ActivitySource.WORKFLOW_EXECUTION,
            userId,
            value: title,
          });
        } catch (error: unknown) {
          throw formatReportDeliveryError('notification', error);
        }
      },
    );

    executor.setEmailSender(
      async ({ html, idempotencyKey, organizationId, subject, to }) => {
        try {
          await recorder.dispatch({
            deduplicationKey: `message.workflow-report/${
              idempotencyKey ?? `${organizationId}/${to}/${Date.now()}`
            }`,
            messages: [
              {
                destination: to,
                message: {
                  action: 'send_email',
                  payload: { html, subject, to },
                  type: 'email',
                },
              },
            ],
            organizationId,
            source: { id: to, type: 'workflow_node' },
            topic: 'workflow.status',
          });
        } catch (error: unknown) {
          throw formatReportDeliveryError(`email:${to}`, error);
        }
      },
    );

    executor.setOwnerResolver(async ({ userId }) => {
      // Recipient defaults to the executing user; callers may override email in node config.
      return { email: null, userId };
    });
  }

  private wireSocialExecutors(input: {
    postReplyExecutor: PostReplyExecutor;
    sendDmExecutor: SendDmExecutor;
    followerTriggerExecutor: NewFollowerTriggerExecutor;
    mentionTriggerExecutor: MentionTriggerExecutor;
    likeTriggerExecutor: NewLikeTriggerExecutor;
    repostTriggerExecutor: NewRepostTriggerExecutor;
    keywordTriggerExecutor: KeywordTriggerExecutor;
    engagementTriggerExecutor: EngagementTriggerExecutor;
    commentTriggerExecutor: CommentTriggerExecutor;
  }): void {
    const socialAdapterFactory = this.socialAdapterFactory;
    const youtubeSocialAdapter = this.youtubeSocialAdapter;

    input.postReplyExecutor.setPublisher((params) => this.publishReply(params));
    input.sendDmExecutor.setSender((params) => this.sendDm(params));

    input.followerTriggerExecutor.setChecker((params) => {
      const adapter = requireSocialAdapter(
        socialAdapterFactory,
        params.platform,
      );
      if (!adapter.createFollowerChecker) {
        throw new Error(
          `${params.platform} follower trigger is not supported by the configured social adapter`,
        );
      }
      return adapter.createFollowerChecker()(params);
    });
    input.mentionTriggerExecutor.setChecker((params) => {
      const adapter = requireSocialAdapter(
        socialAdapterFactory,
        params.platform,
      );
      if (!adapter.createMentionChecker) {
        throw new Error(
          `${params.platform} mention trigger is not supported by the configured social adapter`,
        );
      }
      return adapter.createMentionChecker()(params);
    });
    input.likeTriggerExecutor.setChecker((params) => {
      const adapter = requireSocialAdapter(
        socialAdapterFactory,
        params.platform,
      );
      if (!adapter.createLikeChecker) {
        throw new Error(
          `${params.platform} like trigger is not supported by the configured social adapter`,
        );
      }
      return adapter.createLikeChecker()(params);
    });
    input.repostTriggerExecutor.setChecker((params) => {
      const adapter = requireSocialAdapter(
        socialAdapterFactory,
        params.platform,
      );
      if (!adapter.createRepostChecker) {
        throw new Error(
          `${params.platform} repost trigger is not supported by the configured social adapter`,
        );
      }
      return adapter.createRepostChecker()(params);
    });
    input.keywordTriggerExecutor.setChecker((params) => {
      const adapter = requireSocialAdapter(
        socialAdapterFactory,
        params.platform,
      );
      if (!adapter.createKeywordChecker) {
        throw new Error(
          `${params.platform} keyword trigger is not supported by the configured social adapter`,
        );
      }
      return adapter.createKeywordChecker()(params);
    });
    input.engagementTriggerExecutor.setChecker((params) => {
      const adapter = requireSocialAdapter(
        socialAdapterFactory,
        params.platform,
      );
      if (!adapter.createEngagementChecker) {
        throw new Error(
          `${params.platform} engagement trigger is not supported by the configured social adapter`,
        );
      }
      return adapter.createEngagementChecker()(params);
    });
    input.commentTriggerExecutor.setChecker(async (params) => {
      if (params.platform === Platform.YOUTUBE) {
        assertYoutubeAvailable();
        if (!youtubeSocialAdapter) {
          throw new Error('YouTube social adapter is not available');
        }
        return youtubeSocialAdapter.createCommentChecker()(params);
      }

      const adapter = requireSocialAdapter(
        socialAdapterFactory,
        params.platform,
      );
      if (!adapter.createCommentChecker) {
        throw new Error(
          `${params.platform} comment trigger is not supported by the configured social adapter`,
        );
      }
      return adapter.createCommentChecker()(params);
    });
  }

  private async publishReply(
    params: Parameters<ReplyPublisher>[0],
  ): ReturnType<ReplyPublisher> {
    if (params.conversationId) {
      return this.publishSocialInboxReply(params, params.conversationId);
    }

    // YouTube replies go through the inbox, which answers each commenter
    // once. The channel poller names only the comment, so find the
    // conversation the inbox sweep filed it in; until the sweep has seen it,
    // the sweep's own trigger answers it instead.
    if (params.platform === Platform.YOUTUBE) {
      const conversationId =
        await this.requireSocialInbox().findCommentConversationId(
          {
            brandId: params.brandId,
            organizationId: params.organizationId,
            userId: params.userId,
          },
          Platform.YOUTUBE,
          params.postId,
        );
      if (!conversationId) {
        return {
          reason: 'comment_not_in_inbox',
          replyId: '',
          replyUrl: '',
          status: 'skipped' as const,
        };
      }
      return this.publishSocialInboxReply(params, conversationId);
    }

    await assertSenderPublishesBrand(this.prisma, {
      actorUserId: params.userId,
      brandId: params.brandId,
      organizationId: params.organizationId,
    });
    // Outside the Inbox no commenter is known, so {{name}} is left out.
    return requireSocialAdapter(
      this.socialAdapterFactory,
      params.platform,
    ).createReplyPublisher()({
      ...params,
      text: fillCommenterName(params.text),
    });
  }

  private async sendDm(params: Parameters<DmSender>[0]): ReturnType<DmSender> {
    if (params.conversationId) {
      return this.sendSocialInboxDm(params);
    }

    await assertSenderPublishesBrand(this.prisma, {
      actorUserId: params.userId,
      brandId: params.brandId,
      organizationId: params.organizationId,
    });
    return requireSocialAdapter(
      this.socialAdapterFactory,
      params.platform,
    ).createDmSender()({ ...params, text: fillCommenterName(params.text) });
  }

  private requireSocialInbox(): SocialInboxService {
    if (!this.socialInboxService) {
      throw new Error('Social inbox action service is not available');
    }
    return this.socialInboxService;
  }

  private async publishSocialInboxReply(
    params: Parameters<ReplyPublisher>[0],
    conversationId: string,
  ): ReturnType<ReplyPublisher> {
    const result = await this.requireSocialInbox().postWorkflowReply(
      {
        brandId: params.brandId,
        organizationId: params.organizationId,
        userId: params.userId,
      },
      conversationId,
      {
        hasMemberConsent: await this.isMemberSavedVersion(params),
        idempotencyKey: params.idempotencyKey,
        isAutoSendEnabled: params.isAutoSendEnabled,
        text: params.text,
        workflowRunId: params.workflowRunId,
      },
    );

    const message = result.message;
    return {
      ...(result.reason ? { reason: result.reason } : {}),
      replyId: message ? (message.externalMessageId ?? message.id) : '',
      replyUrl: message?.sourceUrl ?? '',
      status: result.status,
    };
  }

  /**
   * A member who saves a workflow in the app has asked it to act for them,
   * the same yes a reply typed in the Inbox gives. A version saved by an
   * agent, MCP, the API or the system carries no such request.
   */
  private async isMemberSavedVersion(
    params: Parameters<ReplyPublisher>[0],
  ): Promise<boolean> {
    if (params.platform !== Platform.YOUTUBE || !this.prisma) {
      return false;
    }
    const version = await this.prisma.workflowVersion.findFirst({
      select: { createdOrigin: true },
      where: {
        id: params.workflowVersionId,
        organizationId: params.organizationId,
        workflowId: params.workflowId,
      },
    });
    return version?.createdOrigin === ActionOrigin.UI;
  }

  private async sendSocialInboxDm(
    params: Parameters<DmSender>[0],
  ): Promise<{ messageId: string }> {
    if (!this.socialInboxService) {
      throw new Error('Social inbox action service is not available');
    }
    if (!params.conversationId) {
      throw new Error('conversationId is required for social inbox DMs');
    }

    const message = await this.socialInboxService.sendDm(
      {
        brandId: params.brandId,
        organizationId: params.organizationId,
        userId: params.userId,
      },
      params.conversationId,
      {
        idempotencyKey: params.idempotencyKey,
        recipientId: params.recipientId,
        text: params.text,
        workflowRunId: params.workflowRunId,
      },
    );

    return { messageId: message.externalMessageId ?? message.id };
  }
}

function requireSocialAdapter(
  socialAdapterFactory: SocialAdapterFactory | undefined,
  platform: string,
) {
  if (!socialAdapterFactory) {
    throw new Error(`${platform} social adapter factory is not available`);
  }

  return socialAdapterFactory.getAdapter(platform);
}

interface TwitterProviderErrorShape {
  code?: number;
  message?: string;
  rateLimit?: { reset?: string | number };
  rateLimitReset?: Date | string;
}

function readProviderErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof (error as TwitterProviderErrorShape).message === 'string'
  ) {
    return (error as TwitterProviderErrorShape).message ?? String(error);
  }
  return String(error);
}

function readRateLimitResetIso(
  error: TwitterProviderErrorShape,
): string | undefined {
  const resetRaw = error.rateLimitReset ?? error.rateLimit?.reset;
  if (resetRaw instanceof Date) {
    return resetRaw.toISOString();
  }
  if (typeof resetRaw === 'number' || typeof resetRaw === 'string') {
    const numeric = Number(resetRaw);
    if (Number.isFinite(numeric) && numeric > 0) {
      const millis = numeric > 1e12 ? numeric : numeric * 1000;
      return new Date(millis).toISOString();
    }
    if (typeof resetRaw === 'string') {
      const parsed = new Date(resetRaw);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed.toISOString();
      }
    }
  }
  return undefined;
}

/** Diagnosable socialRead provider failure (#2664 phase 3). */
export function formatSocialReadProviderError(error: unknown): Error {
  const shape = (
    typeof error === 'object' && error !== null ? error : {}
  ) as TwitterProviderErrorShape;
  const message = readProviderErrorMessage(error);
  const isRateLimit =
    !isTwitterCreditsDepletedError(error) &&
    (shape.code === 429 ||
      Boolean(shape.rateLimit) ||
      RATE_LIMIT_ERROR_PATTERN.test(message));

  if (isRateLimit) {
    const resetIso = readRateLimitResetIso(shape);
    return new Error(
      resetIso
        ? `socialRead twitter rate limited; reset at ${resetIso}`
        : 'socialRead twitter rate limited',
    );
  }

  return new Error(`socialRead twitter provider failed: ${message}`);
}

/** Diagnosable reportDelivery failure with destination (#2664 phase 3). */
export function formatReportDeliveryError(
  destination: string,
  error: unknown,
): Error {
  return new Error(
    `reportDelivery ${destination} failed: ${readProviderErrorMessage(error)}`,
  );
}
