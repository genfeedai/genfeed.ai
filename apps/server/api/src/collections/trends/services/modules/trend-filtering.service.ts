import { hiddenYoutubePerformanceWhere } from '@api/action-origin/youtube-app-only.policy';
import { TrendEntity } from '@api/collections/trends/entities/trend.entity';
import type {
  TrendData,
  TrendPreferencesFilter,
} from '@api/collections/trends/interfaces/trend.interfaces';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { Trend } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { withPlatformTenantArm } from '@libs/prisma/platform-scope';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const NON_WORD_CHARS_PATTERN = /[^\w\s]/g;
const WHITESPACE_RUN_PATTERN = /\s+/;
const AI_WORD_PATTERN = /\bai\b/;

@Traced()
@Injectable()
export class TrendFilteringService {
  constructor(
    private readonly prisma: PrismaService,
    readonly _loggerService: LoggerService,
  ) {}

  private hydrateTrend(doc: Record<string, unknown>): TrendEntity {
    return new TrendEntity({
      ...doc,
      ...(doc.data as Record<string, unknown>),
    } as unknown as Trend);
  }

  /**
   * Calculate virality score based on mentions, growth rate, and recency
   * Formula: (mentions x 0.5) + (growthRate x 0.3) + (recency x 0.2)
   */
  calculateViralityScore(trend: TrendData): number {
    // Normalize mentions (0-100 scale)
    // Assuming max mentions is 10M for normalization
    const normalizedMentions = Math.min((trend.mentions / 10000000) * 100, 100);

    // Growth rate is already 0-100 scale
    const growthRate = Math.min(trend.growthRate, 100);

    // Recency score (newer trends get higher score)
    // Decay from 100 → 0 over 30 minutes (typical trends TTL)
    const TTL_MINUTES = 30;
    const ageMs = trend.createdAt
      ? Date.now() - new Date(trend.createdAt).getTime()
      : 0;
    const ageMinutes = Math.max(0, ageMs / 60000);
    const recency = Math.max(0, 100 - (ageMinutes / TTL_MINUTES) * 100);

    const viralityScore =
      normalizedMentions * 0.5 + growthRate * 0.3 + recency * 0.2;

    return Math.round(Math.min(viralityScore, 100));
  }

  /**
   * Filter trends by brand description keywords
   */
  filterTrendsByBrandDescription<
    T extends Pick<TrendEntity, 'topic' | 'viralityScore'>,
  >(trends: T[], brandDescription: string, isMatchRequired = false): T[] {
    if (!brandDescription?.trim()) {
      return isMatchRequired ? [] : trends;
    }

    // Extract keywords from brand description (remove common words)
    const commonWords = new Set([
      'the',
      'a',
      'an',
      'and',
      'or',
      'but',
      'in',
      'on',
      'at',
      'to',
      'for',
      'of',
      'with',
      'by',
      'from',
      'as',
      'is',
      'was',
      'are',
      'were',
      'be',
      'been',
      'being',
      'have',
      'has',
      'had',
      'do',
      'does',
      'did',
      'will',
      'would',
      'should',
      'could',
      'may',
      'might',
      'must',
      'can',
      'this',
      'that',
      'these',
      'those',
      'it',
      'its',
    ]);

    const keywords = brandDescription
      .toLowerCase()
      .replace(NON_WORD_CHARS_PATTERN, ' ')
      .split(WHITESPACE_RUN_PATTERN)
      .filter(
        (word) => (word.length > 2 || word === 'ai') && !commonWords.has(word),
      );

    if (keywords.length === 0) {
      return isMatchRequired ? [] : trends;
    }

    // Score trends by keyword matches
    const scoredTrends = trends.map((trend) => {
      const trendText = trend.topic.toLowerCase();
      let score = 0;

      for (const keyword of keywords) {
        if (
          keyword === 'ai'
            ? AI_WORD_PATTERN.test(trendText)
            : trendText.includes(keyword)
        ) {
          score += 1;
        }
      }

      return { score, trend };
    });

    // Sort by score (highest first), then by virality score
    scoredTrends.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return b.trend.viralityScore - a.trend.viralityScore;
    });

    // Return top-scored trends (at least show top 5 even if no matches)
    const matchingTrends = scoredTrends
      .filter((item) => item.score > 0)
      .map((item) => item.trend);

    // If we have matches, return them (up to original limit)
    // Otherwise return original trends sorted by virality
    if (matchingTrends.length > 0) {
      return matchingTrends.slice(0, trends.length);
    }

    return isMatchRequired ? [] : trends;
  }

  /**
   * Filter trends by preferences (keywords, categories, hashtags, platforms)
   */
  filterTrendsByPreferences(
    trends: TrendEntity[],
    preferences: TrendPreferencesFilter,
  ): TrendEntity[] {
    if (!preferences) {
      return trends;
    }

    const { keywords, categories, hashtags, platforms } = preferences;

    // If no preferences set, return all trends
    const hasAnyPreferences =
      (keywords && keywords.length > 0) ||
      (categories && categories.length > 0) ||
      (hashtags && hashtags.length > 0) ||
      (platforms && platforms.length > 0);

    if (!hasAnyPreferences) {
      return trends;
    }

    // Score trends by preference matches
    const scoredTrends = trends.map((trend) => {
      let score = 0;
      const trendText = trend.topic.toLowerCase();
      const trendHashtags = (trend.metadata?.hashtags || []).map((h: string) =>
        h.toLowerCase().replace('#', ''),
      );

      // Match keywords
      if (keywords && keywords.length > 0) {
        for (const keyword of keywords) {
          const keywordLower = keyword.toLowerCase();
          if (trendText.includes(keywordLower)) {
            score += 2; // Keywords are weighted higher
          }
        }
      }

      // Match categories (trend topic might contain category-related terms)
      if (categories && categories.length > 0) {
        for (const category of categories) {
          const categoryLower = category.toLowerCase();
          if (trendText.includes(categoryLower)) {
            score += 1;
          }
        }
      }

      // Match hashtags
      if (hashtags && hashtags.length > 0) {
        for (const hashtag of hashtags) {
          const hashtagClean = hashtag.toLowerCase().replace('#', '');
          if (trendHashtags.includes(hashtagClean)) {
            score += 3; // Exact hashtag match is highest priority
          } else if (trendText.includes(hashtagClean)) {
            score += 2;
          }
        }
      }

      // Filter by platform (if preferences specify platforms)
      if (platforms && platforms.length > 0) {
        if (!platforms.includes(trend.platform)) {
          score = -1; // Exclude trends from non-preferred platforms
        }
      }

      return { score, trend };
    });

    // Filter out excluded trends (score < 0), sort by score, then by virality
    const filteredScored = scoredTrends.filter((item) => item.score >= 0);
    filteredScored.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return b.trend.viralityScore - a.trend.viralityScore;
    });

    const matchingTrends = filteredScored
      .filter((item) => item.score > 0)
      .map((item) => item.trend);

    // If we have matches, return them. Otherwise return top trends by virality
    if (matchingTrends.length > 0) {
      return matchingTrends.slice(0, trends.length);
    }

    // If platforms specified but no matches, return filtered by platform only
    if (platforms && platforms.length > 0) {
      return trends
        .filter((t) => platforms.includes(t.platform))
        .sort((a, b) => b.viralityScore - a.viralityScore)
        .slice(0, trends.length);
    }

    // Fallback: return original trends sorted by virality
    return trends;
  }

  /**
   * Get related trends (same topic, different platforms)
   */
  async getRelatedTrends(
    topic: string,
    excludePlatform: string,
    organizationId?: string,
    limit: number = 10,
  ): Promise<TrendEntity[]> {
    // Extract keywords from topic for matching
    const keywords = topic
      .toLowerCase()
      .replace(NON_WORD_CHARS_PATTERN, ' ')
      .split(WHITESPACE_RUN_PATTERN)
      .filter((word) => word.length > 2);

    if (keywords.length === 0) {
      return [];
    }

    // Prisma doesn't support regex directly; fetch current trends and filter in-memory
    const where: Record<string, unknown> = {
      isCurrent: true,
      isDeleted: false,
      platform: { not: excludePlatform },
      AND: [hiddenYoutubePerformanceWhere()],
    };

    if (organizationId) {
      const [orgTrends, globalTrends] = await Promise.all([
        this.prisma.trend.findMany({
          orderBy: { createdAt: 'desc' },
          take: limit * 5,
          where: { ...where, organizationId },
        }),
        // tenant-scope-ignore: platform trends: organizationId null with the tenant proof from withPlatformTenantArm; isDeleted is false
        this.prisma.trend.findMany({
          orderBy: { createdAt: 'desc' },
          take: limit * 5,
          where: withPlatformTenantArm({ ...where, organizationId: null }),
        }),
      ]);
      const allTrends = [...orgTrends, ...globalTrends].map((doc) =>
        this.hydrateTrend(doc as unknown as Record<string, unknown>),
      );
      return allTrends
        .filter((trend) =>
          keywords.some((kw) => trend.topic.toLowerCase().includes(kw)),
        )
        .sort((a, b) => (b.viralityScore ?? 0) - (a.viralityScore ?? 0))
        .slice(0, limit)
        .map((trend) => trend);
    }

    // tenant-scope-ignore: platform trends: organizationId null with the tenant proof from withPlatformTenantArm; isDeleted is false
    const docs = await this.prisma.trend.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit * 5,
      where: withPlatformTenantArm({ ...where, organizationId: null }),
    });

    return docs
      .map((doc) =>
        this.hydrateTrend(doc as unknown as Record<string, unknown>),
      )
      .filter((trend) =>
        keywords.some((kw) => trend.topic.toLowerCase().includes(kw)),
      )
      .slice(0, limit)
      .map((trend) => trend);
  }
}
