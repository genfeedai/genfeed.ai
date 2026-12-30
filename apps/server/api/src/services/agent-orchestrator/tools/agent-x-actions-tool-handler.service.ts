import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { resolveOptionalProvider } from '@api/helpers/utils/module-ref/resolve-optional-provider.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import {
  isTwitterAuthorizationError,
  isTwitterCreditsDepletedError,
  isTwitterRateLimitError,
  isTwitterScopeOrTierError,
  mapTwitterApiError,
  X_CREDENTIAL_ERROR,
} from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import {
  buildTwitterStatusUrl,
  parseTwitterPostId,
} from '@api/services/integrations/twitter/utils/twitter-post-id.util';
import { CreateManualReviewTurboRunDto } from '@api/services/turbo-run/dto/create-manual-review-turbo-run.dto';
import { TurboRunService } from '@api/services/turbo-run/turbo-run.service';
import type { CuratedActionName } from '@genfeedai/actions';
import {
  ActivitySource,
  CredentialPlatform,
  Platform,
} from '@genfeedai/contracts';
import { X_READ_CREDIT_COST } from '@genfeedai/contracts/constants';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';

import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

const LEADING_AT_SIGN_PATTERN = /^@/;

function readOptionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function readOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;
}

/**
 * X/Twitter agent tools for search, fetch, activity, and approval-gated
 * quote/repost drafts (#2663).
 */
@Traced()
@Injectable()
export class AgentXActionsToolHandler {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    @Optional() private readonly twitterService: TwitterService | undefined,
    private readonly credentialsService: CredentialsService,
    @Optional()
    private readonly turboRunService?: TurboRunService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly creditsUtilsService?: CreditsUtilsService,
  ) {}

  private async chargeRead(
    ctx: ToolExecutionContext,
    description: string,
    brandId?: string,
  ): Promise<Pick<AgentToolResult, 'creditsUsed' | 'isBillingDelegated'>> {
    if (this.creditsUtilsService) {
      await this.creditsUtilsService.deductCreditsFromOrganization(
        ctx.organizationId,
        ctx.userId,
        X_READ_CREDIT_COST,
        description,
        ActivitySource.SCRIPT,
        brandId ? { brandId } : undefined,
      );
      return {
        creditsUsed: X_READ_CREDIT_COST,
        isBillingDelegated: true,
      };
    }
    return { creditsUsed: X_READ_CREDIT_COST };
  }

  /**
   * Refuses a read before X is called when the organization cannot pay for it
   * (an ended free trial included). Charging happens after the read, so
   * without this the read ran and the agent got a billing error for a result
   * it never saw.
   */
  private async creditsBlocker(
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult | null> {
    if (!this.creditsUtilsService) return null;
    const canPay =
      await this.creditsUtilsService.checkOrganizationCreditsAvailable(
        ctx.organizationId,
        X_READ_CREDIT_COST,
      );
    return canPay
      ? null
      : {
          creditsUsed: 0,
          error:
            'Not enough credits to read X. Buy credits or choose a plan to keep creating.',
          success: false,
        };
  }

  handles(toolName: CuratedActionName): boolean {
    return (
      toolName === 'fetch_x_posts' ||
      toolName === 'fetch_x_account_activity' ||
      toolName === 'draft_x_quote' ||
      toolName === 'draft_x_repost'
    );
  }

  execute(
    toolName: CuratedActionName,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    switch (toolName) {
      case 'fetch_x_posts':
        return this.getXPosts(params, ctx);
      case 'fetch_x_account_activity':
        return this.listXAccountActivity(params, ctx);
      case 'draft_x_quote':
        return this.draftXEngagement(params, ctx, 'quote');
      case 'draft_x_repost':
        return this.draftXEngagement(params, ctx, 'repost');
      default:
        throw new Error(`Unsupported X action tool: ${toolName}`);
    }
  }

  /** One post by `postIdOrUrl`, or a search by `query` — exactly one. */
  async getXPosts(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const hasPost = Boolean(readOptionalString(params.postIdOrUrl));
    const hasQuery = Boolean(readOptionalString(params.query));
    if (hasPost === hasQuery) {
      return {
        creditsUsed: 0,
        error: 'Pass exactly one of postIdOrUrl or query',
        success: false,
      };
    }
    if (hasPost) {
      // Not brandId: the API adds it to a brand-limited key's call that names none.
      const searchOnly = ['limit', 'sortOrder'].filter(
        (key) => params[key] !== undefined && params[key] !== null,
      );
      if (searchOnly.length > 0) {
        return {
          creditsUsed: 0,
          error: `${searchOnly.join(', ')} apply only to a query search`,
          success: false,
        };
      }
      return this.fetchXPost(params, ctx);
    }
    return this.searchXPosts(params, ctx);
  }

  async searchXPosts(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const query = readOptionalString(params.query);
    if (!query) {
      return {
        creditsUsed: 0,
        error: 'query is required',
        success: false,
      };
    }

    const brandId = readOptionalString(params.brandId) ?? ctx.brandId;
    if (!brandId) {
      return {
        creditsUsed: 0,
        error:
          "Pass brandId from get_brands. Search uses that brand's connected X account.",
        success: false,
      };
    }

    const limit = Math.min(
      Math.max(readOptionalNumber(params.limit) ?? 10, 1),
      25,
    );
    const sortOrder = params.sortOrder === 'recency' ? 'recency' : 'relevancy';
    const twitterService = this.resolveTwitterService();
    if (!twitterService) {
      return this.unavailableResult();
    }

    const blocked = await this.creditsBlocker(ctx);
    if (blocked) return blocked;

    const accessToken = await twitterService.resolveBrandUserAccessToken(
      ctx.organizationId,
      brandId,
      readOptionalString(params.credentialId),
    );
    if (!accessToken) {
      return {
        creditsUsed: 0,
        error: X_CREDENTIAL_ERROR,
        success: false,
      };
    }

    try {
      const tweets = await twitterService.searchRecentTweets(query, {
        accessToken,
        maxResults: limit,
        sortOrder,
      });

      return {
        ...(await this.chargeRead(ctx, 'Read X posts', brandId)),
        data: {
          count: tweets.length,
          posts: tweets.map((tweet) => ({
            author: tweet.authorUsername,
            authorName: tweet.authorName,
            content: tweet.text,
            createdAt: tweet.createdAt,
            engagement: tweet.engagement,
            id: tweet.id,
            likes: tweet.likes,
            replies: tweet.replies,
            retweets: tweet.retweets,
            url: buildTwitterStatusUrl(tweet.id, tweet.authorUsername),
          })),
          query,
          sortOrder,
        },
        success: true,
      };
    } catch (error: unknown) {
      this.logReadFailure('searchXPosts', error, { query });
      return {
        creditsUsed: 0,
        error: mapTwitterApiError(error),
        success: false,
      };
    }
  }

  async fetchXPost(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const raw = readOptionalString(params.postIdOrUrl);
    if (!raw) {
      return {
        creditsUsed: 0,
        error: 'postIdOrUrl is required',
        success: false,
      };
    }

    const postId = parseTwitterPostId(raw);
    if (!postId) {
      return {
        creditsUsed: 0,
        error: 'That does not look like an X post link or id.',
        success: false,
      };
    }
    const twitterService = this.resolveTwitterService();
    if (!twitterService) {
      return this.unavailableResult();
    }
    const blocked = await this.creditsBlocker(ctx);
    if (blocked) return blocked;

    try {
      const brandId = readOptionalString(params.brandId) ?? ctx.brandId;
      const tweet = await twitterService.getTweetById(postId, {
        brandId,
        credentialId: readOptionalString(params.credentialId),
        organizationId: ctx.organizationId,
      });

      return {
        ...(await this.chargeRead(
          ctx,
          'Read X post',
          readOptionalString(params.brandId) ?? ctx.brandId,
        )),
        data: {
          author: tweet.authorUsername,
          authorId: tweet.authorId,
          content: tweet.text,
          createdAt: tweet.createdAt,
          id: tweet.id,
          likes: tweet.likeCount,
          replies: tweet.replyCount,
          retweets: tweet.retweetCount,
          url: tweet.url,
        },
        success: true,
      };
    } catch (error: unknown) {
      this.logReadFailure('fetchXPost', error, { postId });
      return {
        creditsUsed: 0,
        error: mapTwitterApiError(error),
        success: false,
      };
    }
  }

  async listXAccountActivity(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const brandId = readOptionalString(params.brandId) ?? ctx.brandId;
    // A brand may hold several X accounts; an explicit id reads as that one,
    // otherwise the resolver picks the brand default and logs the rest.
    const credentialId = readOptionalString(params.credentialId);
    let username = readOptionalString(params.username)?.replace(
      LEADING_AT_SIGN_PATTERN,
      '',
    );
    let accessToken: string | undefined;
    const twitterService = this.resolveTwitterService();
    if (!twitterService) {
      return this.unavailableResult();
    }
    const blocked = await this.creditsBlocker(ctx);
    if (blocked) return blocked;

    try {
      if (!username) {
        if (!brandId) {
          return {
            creditsUsed: 0,
            error: 'Add a username, or connect X for this brand first.',
            success: false,
          };
        }

        const credential = await this.credentialsService.resolveBrandAccount({
          brandId,
          credentialId,
          organizationId: ctx.organizationId,
          platform: CredentialPlatform.TWITTER,
        });

        username = readOptionalString(credential?.username)?.replace(
          LEADING_AT_SIGN_PATTERN,
          '',
        );
        if (!username) {
          return {
            creditsUsed: 0,
            error: 'Connect X for this brand, or enter a username.',
            success: false,
          };
        }

        accessToken =
          (await twitterService.resolveBrandUserAccessToken(
            ctx.organizationId,
            brandId,
            credentialId,
          )) ?? undefined;
      } else if (brandId) {
        accessToken =
          (await twitterService.resolveBrandUserAccessToken(
            ctx.organizationId,
            brandId,
            credentialId,
          )) ?? undefined;
      }
    } catch (error: unknown) {
      // A token refresh or credential lookup that throws is an X account state
      // the agent can report, not an API fault.
      this.logReadFailure('listXAccountActivity', error, {
        username: username ?? '',
      });
      return {
        creditsUsed: 0,
        error: mapTwitterApiError(error),
        success: false,
      };
    }

    const limit = Math.min(
      Math.max(readOptionalNumber(params.limit) ?? 20, 5),
      50,
    );

    try {
      const posts = await twitterService.getUserTimelineByUsername(username, {
        accessToken,
        excludeReplies: params.excludeReplies === true,
        excludeRetweets: params.excludeRetweets === true,
        maxResults: limit,
      });

      return {
        ...(await this.chargeRead(ctx, 'Read X account activity', brandId)),
        data: {
          count: posts.length,
          posts: posts.map((post) => ({
            author: post.authorUsername ?? username,
            authorName: post.authorName,
            content: post.text,
            createdAt: post.createdAt?.toISOString?.() ?? post.createdAt,
            id: post.id,
            isRetweet: post.isRetweet,
            likes: post.metrics?.likes,
            replies: post.metrics?.comments,
            retweets: post.metrics?.shares,
            url: buildTwitterStatusUrl(
              post.id,
              post.authorUsername ?? username,
            ),
          })),
          username,
        },
        success: true,
      };
    } catch (error: unknown) {
      this.logReadFailure('listXAccountActivity', error, { username });
      return {
        creditsUsed: 0,
        error: mapTwitterApiError(error),
        success: false,
      };
    }
  }

  /**
   * A read X refused for a reason the caller can act on (plan tier, rate limit,
   * expired or missing credentials) is returned to the agent as the tool error
   * and is not an API fault, so it logs as a warning. Anything else, and an
   * out-of-credits X account (the operator's recharge alert), stays an error.
   */
  private logReadFailure(
    operation: string,
    error: unknown,
    context: Record<string, string>,
  ): void {
    const isExpected =
      error instanceof BusinessLogicException ||
      (!isTwitterCreditsDepletedError(error) &&
        (isTwitterScopeOrTierError(error) ||
          isTwitterRateLimitError(error) ||
          isTwitterAuthorizationError(error)));
    const log = isExpected
      ? this.loggerService.warn.bind(this.loggerService)
      : this.loggerService.error.bind(this.loggerService);
    log(`${this.constructorName} ${operation} failed`, {
      ...context,
      error: mapTwitterApiError(error),
    });
  }

  private resolveTwitterService(): TwitterService | undefined {
    if (this.twitterService) {
      return this.twitterService;
    }
    return resolveOptionalProvider(this.moduleRef, TwitterService);
  }

  private unavailableResult(): AgentToolResult {
    return {
      creditsUsed: 0,
      error: 'X integration is unavailable right now.',
      success: false,
    };
  }

  private async draftXEngagement(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
    action: 'quote' | 'repost',
  ): Promise<AgentToolResult> {
    if (!this.turboRunService) {
      return {
        creditsUsed: 0,
        error: 'Batch generation service not available',
        success: false,
      };
    }

    const rawTarget = readOptionalString(params.targetPostIdOrUrl);
    if (!rawTarget) {
      return {
        creditsUsed: 0,
        error: 'targetPostIdOrUrl is required',
        success: false,
      };
    }

    const targetPostId = parseTwitterPostId(rawTarget);
    if (!targetPostId) {
      return {
        creditsUsed: 0,
        error: 'That does not look like an X post link or id.',
        success: false,
      };
    }

    const quoteContent = readOptionalString(params.quoteContent);
    if (action === 'quote' && !quoteContent) {
      return {
        creditsUsed: 0,
        error: 'Add text for the quote.',
        success: false,
      };
    }

    const brandId = readOptionalString(params.brandId) ?? ctx.brandId;
    if (!brandId) {
      return {
        creditsUsed: 0,
        error: 'Brand is required for repost and quote.',
        success: false,
      };
    }
    const caption =
      action === 'quote' ? (quoteContent as string) : `Repost ${targetPostId}`;
    const targetAuthor = readOptionalString(params.targetAuthor);
    const targetPostContent = readOptionalString(params.targetPostContent);
    const targetPostUrl = buildTwitterStatusUrl(targetPostId, targetAuthor);

    const dto: CreateManualReviewTurboRunDto = {
      brandId,
      items: [
        {
          caption,
          engagementAction: action,
          format: 'post',
          platform: Platform.TWITTER,
          targetAuthor,
          targetPostContent,
          targetPostId,
          targetPostUrl,
          type: 'engagement',
        },
      ],
    };

    try {
      const turboRun = await this.turboRunService.createManualReviewTurboRun(
        dto,
        ctx.userId,
        ctx.organizationId,
      );

      return {
        creditsUsed: 1,
        data: {
          action,
          turboRunId: turboRun.id,
          message:
            action === 'quote'
              ? 'Quote draft is ready for review. Nothing posts until you approve it.'
              : 'Repost draft is ready for review. Nothing posts until you approve it.',
          targetPostId,
          targetPostUrl,
        },
        requiresConfirmation: true,
        riskLevel: 'medium',
        success: true,
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.loggerService.error(
        `${this.constructorName} draftXEngagement failed`,
        { action, error: message, targetPostId },
      );
      return {
        creditsUsed: 0,
        error: message,
        success: false,
      };
    }
  }
}
