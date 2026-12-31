import type {
  ApifyInstagramComment,
  ApifyInstagramPost,
  ApifyNormalizedInstagramComment,
  ApifyTrendData,
  TrendOptions,
} from '@api/services/integrations/apify/interfaces/apify.interfaces';
import { ApifyBaseService } from '@api/services/integrations/apify/services/modules/apify-base.service';
import { ResearchCollectionRunner } from '@api/services/research-access/research-collection-runner.service';
import type { SocialSourceResearchContext } from '@api/services/source-collector/source-collector.types';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const LEADING_HASH_PATTERN = /^#/;
const LEADING_AT_SIGN_PATTERN = /^@/;
/** Each returned mention is billed, so old ones are not bought again. */
const MENTIONS_MAX_AGE = '7 days';
const TREND_POSTS_RUN_KEY = 'instagram-trend-posts';
/** Four seeds at five posts each: the 20 posts the global trends read. */
const TREND_POSTS_PER_SEED = 5;
/**
 * Seed tags and ubiquitous discovery spam tags carry no signal about what is
 * actually trending and would otherwise consume the entire trend limit before
 * real co-occurring hashtags are emitted.
 */
const IGNORED_INSTAGRAM_TREND_HASHTAGS: ReadonlySet<string> = new Set([
  'explore',
  'explorepage',
  'follow',
  'foryou',
  'foryoupage',
  'funny',
  'fyp',
  'instadaily',
  'instagood',
  'instagram',
  'like',
  'likeforlike',
  'love',
  'photooftheday',
  'reel',
  'reelkarofeelkaro',
  'reels',
  'reelsinstagram',
  'trending',
  'trendingreels',
  'viral',
  'viralreels',
  'viralvideos',
]);

/** The scraper takes profile URLs only: a bare username is refused. */
function instagramProfileUrl(username: string): string {
  return `https://www.instagram.com/${username.trim().replace(LEADING_AT_SIGN_PATTERN, '')}/`;
}

/**
 * An empty read comes back as one error row without an id, and a hidden like
 * count as -1. Neither is a post or a number to add up.
 */
function readInstagramPosts(rows: ApifyInstagramPost[]): ApifyInstagramPost[] {
  return rows
    .filter((row) => Boolean(row.id))
    .map((row) =>
      row.likesCount !== undefined && row.likesCount < 0
        ? { ...row, likesCount: undefined }
        : row,
    );
}

/**
 * ApifyInstagramService
 *
 * Handles all Instagram-related Apify scraping operations:
 * trends, videos, comments, user posts, and hashtag search.
 */
@Traced()
@Injectable()
export class ApifyInstagramService {
  private readonly constructorName: string = String(this.constructor.name);
  private readonly TREND_SEED_HASHTAGS = [
    'viral',
    'reels',
    'trending',
    'explorepage',
  ] as const;

  constructor(
    private readonly baseService: ApifyBaseService,
    private readonly runner: ResearchCollectionRunner,
  ) {}

  /**
   * The posts behind both the Instagram trends and the Instagram hashtags
   * dataset: one billed run per refresh instead of one for each.
   */
  private pullTrendPosts(): Promise<ApifyInstagramPost[]> {
    return this.baseService.shareRun(TREND_POSTS_RUN_KEY, async () =>
      readInstagramPosts(
        await this.baseService.runActor<ApifyInstagramPost>(
          this.baseService.ACTORS.INSTAGRAM_HASHTAG,
          {
            hashtags: this.TREND_SEED_HASHTAGS,
            resultsLimit: TREND_POSTS_PER_SEED,
          },
        ),
      ),
    );
  }

  /**
   * Get Instagram trending hashtags.
   *
   * The hashtag scraper returns posts, not hashtag summaries, so the trends
   * are the hashtags those posts carry, ranked by how many posts use them.
   */
  async getInstagramTrends(options?: TrendOptions): Promise<ApifyTrendData[]> {
    try {
      const requestedLimit = Math.max(1, options?.limit || 5);
      const posts = await this.pullTrendPosts();

      return this.normalizeInstagramTrends(posts).slice(0, requestedLimit);
    } catch (error: unknown) {
      this.baseService.logFailure(
        `${this.constructorName}.getInstagramTrends failed`,
        error,
      );
      throw error;
    }
  }

  /**
   * Posts for a hashtag that this refresh's shared pull already holds, so a
   * source preview for that hashtag does not buy them again. Starts no run.
   */
  async getHeldHashtagPosts(
    hashtag: string,
    limit: number,
  ): Promise<ApifyInstagramPost[]> {
    const held =
      await this.baseService.readSharedRun<ApifyInstagramPost>(
        TREND_POSTS_RUN_KEY,
      );
    const wanted = hashtag.replace(LEADING_HASH_PATTERN, '').toLowerCase();
    return (held ?? [])
      .filter((post) =>
        (post.hashtags ?? []).some(
          (tag) =>
            tag.replace(LEADING_HASH_PATTERN, '').toLowerCase() === wanted,
        ),
      )
      .slice(0, limit);
  }

  /**
   * Get comments on an Instagram post
   * Used to find comments to reply to
   */
  async getInstagramPostComments(
    postUrl: string,
    options?: { limit?: number },
  ): Promise<ApifyNormalizedInstagramComment[]> {
    try {
      const input = {
        directUrls: [postUrl],
        resultsLimit: options?.limit || 50,
      };

      const rawComments =
        await this.baseService.runActor<ApifyInstagramComment>(
          this.baseService.ACTORS.INSTAGRAM_COMMENT_SCRAPER,
          input,
        );

      return this.normalizeInstagramComments(rawComments);
    } catch (error: unknown) {
      this.baseService.logFailure(
        `${this.constructorName}.getInstagramPostComments failed`,
        error,
      );
      return [];
    }
  }

  /**
   * Get recent posts from an Instagram user
   * Used to monitor accounts
   */
  async getInstagramUserPosts(
    username: string,
    options?: { limit?: number },
    researchContext?: SocialSourceResearchContext,
  ): Promise<ApifyInstagramPost[]> {
    // Hard-fail when Apify is not configured so Following sync cannot look
    // "successful" with zero posts after a silent skip.
    const token = researchContext ? undefined : this.baseService.getApiToken();
    if (!researchContext && !token) {
      throw new Error(
        'APIFY_API_TOKEN is not configured — cannot scrape Instagram timelines',
      );
    }

    try {
      const input = {
        directUrls: [instagramProfileUrl(username)],
        resultsLimit: options?.limit || 20,
        resultsType: 'posts',
      };

      const rawPosts = await (researchContext
        ? this.runner.run<ApifyInstagramPost>(
            researchContext.organizationId,
            this.baseService.ACTORS.INSTAGRAM_SCRAPER,
            input,
            { tokenMode: 'hosted-only', requestScope: 'social-source-hosted' },
          )
        : this.baseService.runActor<ApifyInstagramPost>(
            this.baseService.ACTORS.INSTAGRAM_SCRAPER,
            input,
          ));

      return readInstagramPosts(rawPosts);
    } catch (error: unknown) {
      this.baseService.logFailure(
        `${this.constructorName}.getInstagramUserPosts failed for @${username}`,
        error,
      );
      throw error;
    }
  }

  /**
   * Fetch one Instagram post/reel by its canonical URL (single-post import).
   * Hard-fails without a token or when the post cannot be resolved so the
   * import flow never reports an empty success.
   */
  async getInstagramPostByUrl(
    postUrl: string,
    researchContext?: SocialSourceResearchContext,
  ): Promise<ApifyInstagramPost> {
    const token = researchContext ? undefined : this.baseService.getApiToken();
    if (!researchContext && !token) {
      throw new Error(
        'APIFY_API_TOKEN is not configured — cannot scrape Instagram posts',
      );
    }

    const input = {
      directUrls: [postUrl],
      resultsLimit: 1,
      resultsType: 'posts',
    };

    const rawPosts = await (researchContext
      ? this.runner.run<ApifyInstagramPost>(
          researchContext.organizationId,
          this.baseService.ACTORS.INSTAGRAM_SCRAPER,
          input,
          { tokenMode: 'hosted-only', requestScope: 'social-source-hosted' },
        )
      : this.baseService.runActor<ApifyInstagramPost>(
          this.baseService.ACTORS.INSTAGRAM_SCRAPER,
          input,
        ));

    const post = readInstagramPosts(rawPosts)[0];
    if (!post) {
      throw new Error(
        'Instagram post not found via Apify — it may be deleted or private',
      );
    }
    return post;
  }

  /**
   * Recent posts that tag an Instagram account.
   */
  async getInstagramMentions(
    username: string,
    options?: { limit?: number },
  ): Promise<ApifyInstagramPost[]> {
    try {
      const rawPosts = await this.baseService.runActor<ApifyInstagramPost>(
        this.baseService.ACTORS.INSTAGRAM_SCRAPER,
        {
          directUrls: [instagramProfileUrl(username)],
          onlyPostsNewerThan: MENTIONS_MAX_AGE,
          resultsLimit: options?.limit || 50,
          resultsType: 'mentions',
        },
      );

      return readInstagramPosts(rawPosts);
    } catch (error: unknown) {
      this.baseService.logFailure(
        `${this.constructorName}.getInstagramMentions failed for @${username}`,
        error,
      );
      return [];
    }
  }

  /**
   * Search Instagram posts by hashtag
   */
  async searchInstagramByHashtag(
    hashtag: string,
    options?: { limit?: number },
  ): Promise<ApifyInstagramPost[]> {
    try {
      const input = {
        hashtags: [hashtag.replace(LEADING_HASH_PATTERN, '')],
        resultsLimit: options?.limit || 50,
      };

      const rawPosts = await this.baseService.runActor<ApifyInstagramPost>(
        this.baseService.ACTORS.INSTAGRAM_HASHTAG,
        input,
      );

      return readInstagramPosts(rawPosts);
    } catch (error: unknown) {
      this.baseService.logFailure(
        `${this.constructorName}.searchInstagramByHashtag failed for #${hashtag}`,
        error,
      );
      return [];
    }
  }

  private normalizeInstagramTrends(
    posts: ApifyInstagramPost[],
  ): ApifyTrendData[] {
    const hashtagStats = new Map<
      string,
      {
        engagement: number;
        postCount: number;
        sampleContent?: string;
        urls: string[];
        views: number;
      }
    >();

    for (const post of posts) {
      const hashtags = new Set(
        (post.hashtags ?? [])
          .map((hashtag) =>
            hashtag.replace(LEADING_HASH_PATTERN, '').trim().toLowerCase(),
          )
          .filter(
            (hashtag) =>
              Boolean(hashtag) &&
              !IGNORED_INSTAGRAM_TREND_HASHTAGS.has(hashtag),
          ),
      );

      // A post without hashtags carries no hashtag trend.
      for (const hashtag of hashtags) {
        const stats = hashtagStats.get(hashtag) ?? {
          engagement: 0,
          postCount: 0,
          urls: [],
          views: 0,
        };
        stats.engagement += (post.likesCount || 0) + (post.commentsCount || 0);
        stats.postCount += 1;
        stats.sampleContent ??= post.caption?.substring(0, 280);
        stats.views += post.videoPlayCount || 0;
        if (post.url) {
          stats.urls.push(post.url);
        }
        hashtagStats.set(hashtag, stats);
      }
    }

    return Array.from(hashtagStats)
      .sort(
        ([, left], [, right]) =>
          right.postCount - left.postCount ||
          right.engagement - left.engagement,
      )
      .map(([hashtag, stats]) => ({
        growthRate: this.baseService.calculateGrowthRate(stats.engagement),
        mentions: stats.postCount,
        metadata: {
          engagement: stats.engagement,
          hashtags: [hashtag],
          postCount: stats.postCount,
          sampleContent: stats.sampleContent,
          source: 'apify' as const,
          trendType: 'hashtag' as const,
          urls: stats.urls,
        },
        platform: 'instagram',
        topic: hashtag,
        viralityScore: this.baseService.calculateViralityScore(
          stats.views,
          stats.engagement,
        ),
      }));
  }

  private normalizeInstagramComments(
    comments: ApifyInstagramComment[],
  ): ApifyNormalizedInstagramComment[] {
    return comments
      .filter((comment) => Boolean(comment.id))
      .map((comment) => ({
        authorAvatarUrl: comment.ownerProfilePicUrl,
        authorId: comment.owner?.id || '',
        authorUsername: comment.ownerUsername || '',
        createdAt: comment.timestamp ? new Date(comment.timestamp) : new Date(),
        id: comment.id,
        metrics: {
          likes: comment.likesCount || 0,
          replies: comment.repliesCount || 0,
        },
        text: comment.text,
      }));
  }
}
