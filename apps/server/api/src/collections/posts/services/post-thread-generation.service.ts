import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import { ExpandToThreadDto } from '@api/collections/posts/dto/expand-thread.dto';
import { TweetTone } from '@api/collections/posts/dto/generate-tweets.dto';
import type { PostDocument } from '@api/collections/posts/post.schema';
import {
  extractPostGenerationLabel,
  parsePostGenerationSlots,
} from '@api/collections/posts/services/post-generation-text.util';
import { PostsService } from '@api/collections/posts/services/posts.service';
import type { TextDispatch } from '@api/collections/posts/services/text-dispatch.types';
import { TemplatesService } from '@api/collections/templates/services/templates.service';
import { TEXT_GENERATION_LIMITS } from '@api/constants/text-generation-limits.constant';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { BRAND_CONTEXT_CHARACTER_BUDGET } from '@api/services/agent-context-assembly/brand-context-budget.util';
import { briefFallbackNotice } from '@api/services/harness/harness-brief.util';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import {
  ActivityKey,
  ActivitySource,
  ModelCategory,
  PromptTemplateKey,
  Status,
  SystemPromptKey,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  GENFEED_YOUTUBE_LINK_RULE,
  stripHtmlTags,
} from '@genfeedai/contracts/constants';
import type { AccountPublishingConstraints } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

type ThreadGenerationMetadata = Pick<
  AuthenticatedUser,
  'brandId' | 'organizationId' | 'userId'
>;

const THREAD_BRAND_CONTEXT_UNAVAILABLE =
  'Brand context is unavailable for this thread. Please retry.';

export interface ThreadLines {
  lines: Array<string | null>;
  /** Set when the replies were written from the default packs. */
  notice?: string;
}

const TWITTER_THREAD_CONSTRAINTS: AccountPublishingConstraints = {
  maxWeightedCharacters: 280,
  notes: ['Standard X posts use the 280 weighted-character limit.'],
  supportsDirectPublishing: true,
  supportsRichArticleCopy: false,
  supportsThreads: true,
  usesWeightedCharacters: true,
};

/** Owns the X/Twitter thread-expansion state machine and terminal cleanup. */
@Traced()
@Injectable()
export class PostThreadGenerationService {
  constructor(
    private readonly activityRecorder: ActivityRecorderService,
    private readonly harness: HarnessGenerationService,
    private readonly logger: LoggerService,
    private readonly postsService: PostsService,
    private readonly promptBuilderService: PromptBuilderService,
    private readonly replicateService: ReplicateService,
    private readonly templatesService: TemplatesService,
    private readonly websocketService: NotificationsPublisherService,
  ) {}

  async expandThread(
    originalPost: PostDocument,
    childPosts: PostDocument[],
    dto: ExpandToThreadDto,
    identity: ThreadGenerationMetadata,
    dispatch: TextDispatch,
  ): Promise<void> {
    let activity: ActivityDocument | undefined;

    try {
      activity = await this.activityRecorder.record({
        brandId: identity.brandId,
        key: ActivityKey.POST_PROCESSING,
        organizationId: identity.organizationId,
        source: ActivitySource.POST_GENERATION,
        userId: identity.userId,
        value: JSON.stringify({
          count: dto.count,
          originalPostId: String(originalPost.id),
          type: 'thread-expansion',
        }),
      });

      const { lines: tweetLines, notice } = await this.generateThreadLines(
        originalPost,
        dto,
        identity,
        dispatch,
      );

      const completedCount = await this.completeGeneratedChildren(
        childPosts,
        tweetLines,
        identity.organizationId,
        notice,
      );
      try {
        await this.activityRecorder.update(activity, {
          alert: { channels: ['in_app'] },
          key:
            completedCount === childPosts.length
              ? ActivityKey.POST_GENERATED
              : ActivityKey.POST_FAILED,
          isRead: false,
          value: JSON.stringify({
            originalPostId: String(originalPost.id),
            resultId: String(originalPost.id),
            completedCount,
            totalCount: childPosts.length,
            ...(notice ? { notice } : {}),
            ...(completedCount < childPosts.length
              ? { error: 'Some posts could not be generated' }
              : {}),
          }),
        });
      } catch (activityError) {
        this.logger.error(
          'Failed to finalize thread generation activity',
          activityError,
        );
      }
    } catch (error) {
      this.logger.error('Failed to expand thread asynchronously', error);
      await this.markActivityFailed(activity, error);

      for (const child of childPosts) {
        await this.markChildFailed(child, identity.organizationId, error);
      }
    }
  }

  /**
   * Proposes the replies for a thread without creating or changing any post.
   * The caller shows them for review and saves only the ones the user adds.
   */
  async draftThread(
    originalPost: PostDocument,
    dto: ExpandToThreadDto,
    identity: ThreadGenerationMetadata,
    dispatch: TextDispatch,
  ): Promise<{ notice?: string; posts: string[] }> {
    const { lines, notice } = await this.generateThreadLines(
      originalPost,
      dto,
      identity,
      dispatch,
    );
    return {
      ...(notice ? { notice } : {}),
      posts: lines.filter((line): line is string => Boolean(line)),
    };
  }

  /** One slot per reply after the original; invalid replies stay `null`. */
  private async generateThreadLines(
    originalPost: PostDocument,
    dto: ExpandToThreadDto,
    identity: ThreadGenerationMetadata,
    dispatch: TextDispatch,
  ): Promise<ThreadLines> {
    const additionalCount = dto.count - 1;
    const originalContent = stripHtmlTags(
      originalPost.description ?? '',
      ' ',
    ).trim();
    const [template, brief] = await Promise.all([
      this.templatesService.getRenderedPrompt(
        PromptTemplateKey.THREAD_EXPAND,
        {
          additionalCount,
          count: dto.count,
          originalContent,
          tone: dto.tone || TweetTone.PROFESSIONAL,
        },
        identity.organizationId,
      ),
      this.resolveThreadBrief(originalPost, originalContent, identity),
    ]);
    const prompt = [
      template,
      `Brand brief for this thread. Write every reply in this voice and follow its X thread craft and guardrails:\n${brief.text}`,
      GENFEED_YOUTUBE_LINK_RULE,
      'Keep the output format asked for above.',
    ].join('\n\n');
    const { input } = await this.promptBuilderService.buildPrompt(
      dispatch.modelKey,
      {
        maxTokens: TEXT_GENERATION_LIMITS.postThreadExpansion,
        modelCategory: ModelCategory.TEXT,
        prompt,
        systemPromptTemplate: SystemPromptKey.TWITTER,
        temperature: 0.8,
        useTemplate: false,
      },
      identity.organizationId,
    );
    const content = await this.replicateService.generateTextCompletionSync(
      dispatch.modelKey,
      input,
      dispatch.byokApiKey,
    );

    if (!content) {
      throw new Error('No content generated from AI service');
    }

    return {
      lines: parsePostGenerationSlots(content, additionalCount, {
        constraints: TWITTER_THREAD_CONSTRAINTS,
      }),
      ...(brief.notice ? { notice: brief.notice } : {}),
    };
  }

  /**
   * Replies are written against the composed harness brief (brand voice, X
   * thread craft, guardrails), like posts, scripts and newsletters. A thread is
   * never expanded without one: when the brand's own rules cannot be read the
   * default packs are used and the replies are marked as needing review.
   */
  private async resolveThreadBrief(
    originalPost: PostDocument,
    originalContent: string,
    identity: ThreadGenerationMetadata,
  ): Promise<{ notice?: string; text: string }> {
    const brandId = originalPost.brandId
      ? String(originalPost.brandId)
      : identity.brandId;
    const brief = await this.harness.resolveTextBrief({
      brandId,
      contentType: 'thread',
      includeContentMemory: true,
      objective: 'engagement',
      organizationId: identity.organizationId,
      platform: 'twitter',
      topic: originalContent.slice(0, 200),
      userId: identity.userId,
    });
    const formatted = this.harness
      .formatBriefWithinBudget(brief, BRAND_CONTEXT_CHARACTER_BUDGET)
      .trim();
    if (
      !brief ||
      !formatted ||
      formatted.length > BRAND_CONTEXT_CHARACTER_BUDGET
    ) {
      this.logger.warn(`${this.constructor.name} harness brief unavailable`, {
        brandId,
        organizationId: identity.organizationId,
      });
      throw new ServiceUnavailableException(THREAD_BRAND_CONTEXT_UNAVAILABLE);
    }
    const notice = briefFallbackNotice(brief);
    return { ...(notice ? { notice } : {}), text: formatted };
  }

  private async completeGeneratedChildren(
    childPosts: PostDocument[],
    tweetLines: Array<string | null>,
    organizationId: string,
    notice?: string,
  ): Promise<number> {
    let completedCount = 0;
    for (let index = 0; index < childPosts.length; index++) {
      const child = childPosts[index];
      const tweetText = tweetLines[index];
      const childId = String(child.id);

      if (!tweetText) {
        await this.markChildFailed(
          child,
          organizationId,
          new Error('Insufficient tweets generated'),
        );
        continue;
      }

      try {
        // PostsService owns collection/list/single cache-tag invalidation for
        // every status write.
        const updatedPost = await this.postsService.finishGenerationPlaceholder(
          childId,
          organizationId,
          {
            description: tweetText,
            label: extractPostGenerationLabel(tweetText),
            targetExecutionState: TargetExecutionState.DRAFT,
            ...(notice ? { brandedReceiptState: 'needs_review' as const } : {}),
          },
          [
            { path: 'ingredients', select: ['id', 'cdnUrl'] },
            {
              path: 'credential',
              select: ['id', 'label', 'externalHandle'],
            },
          ],
        );
        if (!updatedPost) {
          this.warnNotPlaceholder(childId);
          continue;
        }

        await this.websocketService.emit(
          WebSocketPaths.post(childId),
          {
            ...(notice ? { notice } : {}),
            result: updatedPost,
            status: Status.COMPLETED,
          },
          { brandId: child.brandId, organizationId, startedBy: child.userId },
        );
        completedCount++;
      } catch (error) {
        this.logger.error(
          `Failed to update expanded thread post ${childId}`,
          error,
        );
        await this.markChildFailed(child, organizationId, error);
      }
    }
    return completedCount;
  }

  private async markActivityFailed(
    activity: ActivityDocument | undefined,
    error: unknown,
  ): Promise<void> {
    if (!activity) {
      return;
    }

    try {
      await this.activityRecorder.update(activity, {
        alert: { channels: ['in_app'] },
        key: ActivityKey.POST_FAILED,
        value: JSON.stringify({
          error: (error as Error)?.message || 'Thread expansion failed',
        }),
      });
    } catch (activityError) {
      this.logger.error(
        'Failed to mark activity as failed during thread expansion cleanup',
        activityError,
      );
    }
  }

  /** Removed, or no longer waiting for this run: its state is not ours to set. */
  private warnNotPlaceholder(postId: string): void {
    this.logger.warn('Thread reply is no longer a placeholder', { postId });
  }

  private async markChildFailed(
    child: PostDocument,
    organizationId: string,
    error: unknown,
  ): Promise<void> {
    const postId = String(child.id);
    try {
      const failed = await this.postsService.finishGenerationPlaceholder(
        postId,
        organizationId,
        { targetExecutionState: TargetExecutionState.FAILED },
      );
      if (!failed) {
        this.warnNotPlaceholder(postId);
        return;
      }
      await this.websocketService.emit(
        WebSocketPaths.post(postId),
        {
          error: (error as Error)?.message || 'Generation failed',
          status: Status.FAILED,
        },
        { brandId: child.brandId, organizationId, startedBy: child.userId },
      );
    } catch (patchError) {
      this.logger.error(
        `Failed to update post ${postId} to FAILED status`,
        patchError,
      );
    }
  }
}
