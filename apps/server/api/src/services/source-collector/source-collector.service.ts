import { randomUUID } from 'node:crypto';
import { ApifySocialProvider } from '@api/services/source-collector/providers/apify-social.provider';
import { InstagramBusinessDiscoveryProvider } from '@api/services/source-collector/providers/instagram-business-discovery.provider';
import { InstagramOfficialProvider } from '@api/services/source-collector/providers/instagram-official.provider';
import { LinkedinOfficialProvider } from '@api/services/source-collector/providers/linkedin-official.provider';
import { ThreadsKeywordSearchProvider } from '@api/services/source-collector/providers/threads-keyword-search.provider';
import { TiktokOfficialProvider } from '@api/services/source-collector/providers/tiktok-official.provider';
import {
  TwitterAppBearerProvider,
  TwitterBrandOAuthProvider,
} from '@api/services/source-collector/providers/twitter-official.provider';
import { YoutubeOfficialProvider } from '@api/services/source-collector/providers/youtube-official.provider';
import { YoutubePublicProvider } from '@api/services/source-collector/providers/youtube-public.provider';
import {
  classifySourceCollectorFailure,
  SourceCollectionFailedException,
} from '@api/services/source-collector/source-collection-failed.exception';
import type { SourceTimelineProvider } from '@api/services/source-collector/source-collector.interface';
import type {
  CollectedSourcePost,
  SourceCollectContext,
  SourceCollectorFailure,
  SourceCollectResult,
} from '@api/services/source-collector/source-collector.types';
import type { SocialPostUrlReference } from '@genfeedai/contracts';
import { isPlatform, SocialSourcePlatform } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

function hasExternalPostId(
  post: CollectedSourcePost,
): post is CollectedSourcePost & { id: string } {
  return typeof post.id === 'string' && post.id.trim().length > 0;
}

/**
 * SourceCollector — ordered provider chain for Following / social-source sync.
 *
 * X: brand OAuth → app bearer → Apify
 * IG: brand OAuth (own account, needs `credentialId`) → Business Discovery
 *     (competitor accounts, via the brand's own credential) → Apify
 * TikTok: brand OAuth (own account only, needs `credentialId`) → Apify
 * YouTube: brand OAuth (own account history) → public API key (public channel,
 *     `YOUTUBE_API_KEY`). No Apify fallback: YouTube's API policy bars scraped
 *     data, so a read the API cannot serve fails with the provider's own error.
 * LinkedIn: brand OAuth (own account history) → Apify (public feed)
 * X Lists: app bearer only (see {@link SourceCollectorService.collectList})
 * Threads keyword search: brand OAuth only (see
 *     {@link SourceCollectorService.collectSearch})
 *
 * A successful native result — including an empty upload list — ends the
 * chain; Apify is never started after a native provider already succeeded.
 * Throws {@link SourceCollectionFailedException} when every provider fails
 * (no silent empty success), naming each provider's failure class.
 */
@Traced()
@Injectable()
export class SourceCollectorService {
  private readonly providers: SourceTimelineProvider[];

  constructor(
    private readonly logger: LoggerService,
    private readonly twitterBrandOAuth: TwitterBrandOAuthProvider,
    private readonly twitterAppBearer: TwitterAppBearerProvider,
    private readonly instagramOfficial: InstagramOfficialProvider,
    private readonly instagramBusinessDiscovery: InstagramBusinessDiscoveryProvider,
    private readonly tiktokOfficial: TiktokOfficialProvider,
    private readonly youtubeOfficial: YoutubeOfficialProvider,
    private readonly youtubePublic: YoutubePublicProvider,
    private readonly linkedinOfficial: LinkedinOfficialProvider,
    private readonly apifySocial: ApifySocialProvider,
    private readonly threadsKeywordSearch: ThreadsKeywordSearchProvider,
  ) {
    // Priority order matters.
    this.providers = [
      this.twitterBrandOAuth,
      this.twitterAppBearer,
      this.instagramOfficial,
      this.instagramBusinessDiscovery,
      this.tiktokOfficial,
      this.youtubeOfficial,
      this.youtubePublic,
      this.linkedinOfficial,
      this.apifySocial,
    ];
  }

  async collectTimeline(
    platform: SocialSourcePlatform,
    handle: string,
    context: SourceCollectContext = {},
  ): Promise<SourceCollectResult> {
    const candidates = this.providers.filter((provider) =>
      provider.platforms.includes(platform),
    );

    if (candidates.length === 0) {
      throw new Error(`No source collectors registered for ${platform}`);
    }

    const failures: SourceCollectorFailure[] = [];

    for (const provider of candidates) {
      try {
        const can = await provider.canCollect(platform, context);
        if (!can) {
          continue;
        }
        const captureScope =
          context.captureBreakoutEvidence &&
          context.organizationId &&
          context.brandId &&
          context.credentialId &&
          isPlatform(platform)
            ? {
                organizationId: context.organizationId,
                brandId: context.brandId,
                credentialId: context.credentialId,
                platform,
              }
            : null;
        const sourceAttemptId = captureScope ? randomUUID() : null;
        const requestStartedAt = new Date();
        const result = await provider.collectTimeline(
          platform,
          handle,
          context,
        );
        const receivedAt = new Date();
        const validPosts = result.posts.filter(hasExternalPostId);
        const discardedCount = result.posts.length - validPosts.length;
        if (discardedCount > 0) {
          this.logger.warn('SourceCollector discarded posts without ids', {
            discardedCount,
            handle,
            platform,
            provider: result.provider,
          });
        }
        this.logger.log('SourceCollector collected timeline', {
          count: validPosts.length,
          handle,
          platform,
          provider: result.provider,
        });
        return {
          handle: result.handle,
          platform: result.platform,
          provider: result.provider,
          posts: validPosts,
          ...(sourceAttemptId && captureScope
            ? {
                breakoutAttempt: {
                  sourceAttemptId,
                  requestStartedAt,
                  receivedAt,
                  provider: provider.name,
                  ...captureScope,
                },
              }
            : {}),
        };
      } catch (error: unknown) {
        if (
          provider.name === 'apify' &&
          error instanceof ServiceUnavailableException
        )
          throw error;
        const failure = classifySourceCollectorFailure(provider.name, error);
        failures.push(failure);
        this.logger.warn('SourceCollector provider failed', {
          error: (error as Error)?.message ?? 'unknown error',
          handle,
          platform,
          provider: provider.name,
          reason: failure.reason,
          status: failure.status,
        });
      }
    }

    throw new SourceCollectionFailedException(
      `All source collectors failed for ${platform}/@${handle}`,
      failures,
    );
  }

  /**
   * Fetch exactly one post through the same provider chain (single-post import).
   * Throws when every capable provider fails — no silent empty success.
   */
  async collectPost(
    reference: SocialPostUrlReference,
    context: SourceCollectContext = {},
  ): Promise<SourceCollectResult> {
    const candidates = this.providers.filter(
      (
        provider,
      ): provider is SourceTimelineProvider &
        Required<Pick<SourceTimelineProvider, 'collectPost'>> =>
        provider.platforms.includes(reference.platform) &&
        typeof provider.collectPost === 'function',
    );

    if (candidates.length === 0) {
      throw new Error(
        `No single-post collectors registered for ${reference.platform}`,
      );
    }

    const failures: SourceCollectorFailure[] = [];

    for (const provider of candidates) {
      try {
        const can = await provider.canCollect(reference.platform, context);
        if (!can) {
          continue;
        }
        const result = await provider.collectPost(reference, context);
        const validPosts = result.posts.filter(hasExternalPostId);
        if (!validPosts.length) {
          throw new Error('post not found');
        }
        this.logger.log('SourceCollector collected post', {
          platform: reference.platform,
          postId: reference.postId,
          provider: result.provider,
        });
        return { ...result, posts: validPosts };
      } catch (error: unknown) {
        if (
          provider.name === 'apify' &&
          error instanceof ServiceUnavailableException
        )
          throw error;
        const failure = classifySourceCollectorFailure(provider.name, error);
        failures.push(failure);
        this.logger.warn('SourceCollector post provider failed', {
          error: (error as Error)?.message ?? 'unknown error',
          platform: reference.platform,
          postId: reference.postId,
          provider: provider.name,
          reason: failure.reason,
          status: failure.status,
        });
      }
    }

    throw new SourceCollectionFailedException(
      `All single-post collectors failed for ${reference.platform} post ${reference.postId}`,
      failures,
    );
  }

  /**
   * Newest posts by the members of one public X List. Only the app bearer
   * reads lists, so there is no provider chain and no scraper fallback. An
   * empty result means the list has nothing newer than `sinceId`.
   */
  async collectList(
    listId: string,
    context: SourceCollectContext = {},
  ): Promise<SourceCollectResult> {
    const result = await this.readXList(listId, () =>
      this.twitterAppBearer.collectList(listId, context),
    );
    this.logger.log('SourceCollector collected list', {
      count: result.posts.length,
      listId,
      provider: result.provider,
    });
    return result;
  }

  /** The list's own name, or null when X does not show the list publicly. */
  async resolveListName(listId: string): Promise<string | null> {
    return this.readXList(listId, () =>
      this.twitterAppBearer.resolveListName(listId),
    );
  }

  /**
   * Newest public Threads posts that contain a phrase. Only the brand's own
   * Threads account can search, so there is no provider chain and no scraper
   * fallback. An empty result means nothing newer than `sinceId` matched. A
   * missing account or permission keeps its own message, which tells the user
   * what to connect.
   */
  async collectSearch(
    phrase: string,
    context: SourceCollectContext = {},
  ): Promise<SourceCollectResult> {
    try {
      const result = await this.threadsKeywordSearch.search(phrase, context);
      this.logger.log('SourceCollector collected search', {
        count: result.posts.length,
        phrase,
        provider: result.provider,
      });
      return result;
    } catch (error: unknown) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      const failure = classifySourceCollectorFailure(
        this.threadsKeywordSearch.name,
        error,
      );
      this.logger.warn('SourceCollector search failed', {
        error: (error as Error)?.message ?? 'unknown error',
        phrase,
        reason: failure.reason,
        status: failure.status,
      });
      throw new SourceCollectionFailedException(
        `Threads search "${phrase}" could not be read`,
        [failure],
      );
    }
  }

  private async readXList<T>(
    listId: string,
    read: () => Promise<T>,
  ): Promise<T> {
    const subject = `X List ${listId} could not be read`;
    if (
      !(await this.twitterAppBearer.canCollect(SocialSourcePlatform.TWITTER))
    ) {
      throw new SourceCollectionFailedException(subject, []);
    }
    try {
      return await read();
    } catch (error: unknown) {
      const failure = classifySourceCollectorFailure(
        this.twitterAppBearer.name,
        error,
      );
      this.logger.warn('SourceCollector list read failed', {
        error: (error as Error)?.message ?? 'unknown error',
        listId,
        reason: failure.reason,
        status: failure.status,
      });
      throw new SourceCollectionFailedException(subject, [failure]);
    }
  }
}
