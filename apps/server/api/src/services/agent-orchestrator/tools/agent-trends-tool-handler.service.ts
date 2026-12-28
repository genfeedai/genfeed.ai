import { withoutHiddenYoutube } from '@api/action-origin/youtube-app-only.policy';
import { OutlierLibraryService } from '@api/collections/outlier-library/services/outlier-library.service';
import {
  type BrandNiche,
  TrendBrandNicheService,
} from '@api/collections/trends/services/modules/trend-brand-niche.service';
import { TREND_REFRESH_DATASETS } from '@api/collections/trends/services/modules/trend-refresh-health.service';
import { TrendsService } from '@api/collections/trends/services/trends.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { toOutlierWorkedItem } from '@api/services/agent-orchestrator/tools/outlier-worked-item.util';
import { formatPlatformLabel } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  DISCOVERY_MARKET_TRENDS_HREF,
  DISCOVERY_TOPICS_HREF,
} from '@genfeedai/contracts/constants';
import {
  type AgentPostListCardAction,
  type AgentToolResult,
  type AgentWhatWorkedItem,
  CAPTION_OPENING_MIN_CREATORS,
  type NicheCaptionOpenings,
  OUTLIER_ACCOUNT_SIZES,
  OUTLIER_FORMAT_MIN_CREATORS,
  OUTLIER_LIBRARY_LISTED_PLATFORMS,
  OUTLIER_NICHES,
  OUTLIER_POST_TYPES,
  OUTLIER_POSTED_BY,
  OUTLIER_VIDEO_FORMATS,
  type OutlierLibraryTier,
  type OutlierNiche,
} from '@genfeedai/contracts/interfaces';
import { classifyOutlierNiche } from '@genfeedai/helpers';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const MAX_TRENDS = 20;
const MAX_OUTLIERS = 10;
/** What one card shows; its link opens the rest. */
const MAX_CARD_POSTS = 5;
const MAX_CARD_TOPICS = 6;
const MAX_CARD_OPENINGS = 3;
const OUTLIER_TIERS: readonly OutlierLibraryTier[] = ['outlier', 'breakout'];
const TIMEFRAME_HOURS = { '24h': 24, '30d': 720, '7d': 168 } as const;
type TrendsTimeframe = keyof typeof TIMEFRAME_HOURS;
const TIMEFRAME_WORDS: Record<TrendsTimeframe, string> = {
  '24h': '24 hours',
  '30d': '30 days',
  '7d': '7 days',
};
const TREND_PLATFORMS = TREND_REFRESH_DATASETS.filter(
  ({ dataset }) => dataset === 'trends',
).map(({ platform }) => platform);

type BrandNicheRead = BrandNiche & {
  trends: Awaited<ReturnType<TrendsService['getTrends']>>;
};

interface TrendsCardInput {
  href: string;
  openings: NicheCaptionOpenings | null;
  platform: string | undefined;
  posts: AgentWhatWorkedItem[];
  timeframe: TrendsTimeframe;
  topics: { platform: string; topic: string }[];
}

type TrendsScope =
  | { read: BrandNicheRead; relevance: 'brand' }
  | { relevance: 'market'; withoutBrand?: true };

function readTrendsTimeframe(value: unknown): TrendsTimeframe {
  return typeof value === 'string' && value in TIMEFRAME_HOURS
    ? (value as TrendsTimeframe)
    : '24h';
}

function toIsoDate(value: Date | string | undefined): string | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/** Highest score first inside each platform, then one per platform in turn. */
function interleaveByPlatform<T extends { platform: string; score?: number }>(
  items: T[],
  limit: number,
): T[] {
  const queues = new Map<string, T[]>();
  for (const item of items) {
    queues.set(item.platform, [...(queues.get(item.platform) ?? []), item]);
  }
  for (const queue of queues.values()) {
    queue.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  }
  const result: T[] = [];
  while (result.length < limit && [...queues.values()].some((q) => q.length)) {
    for (const queue of queues.values()) {
      const next = queue.shift();
      if (next && result.length < limit) result.push(next);
    }
  }
  return result;
}

function readOneOf<Value extends string>(
  value: unknown,
  allowed: readonly Value[],
): Value | undefined {
  return typeof value === 'string'
    ? allowed.find((candidate) => candidate === value.trim().toLowerCase())
    : undefined;
}

function readOutlierPlatform(
  platform: string | undefined,
): (typeof OUTLIER_LIBRARY_LISTED_PLATFORMS)[number] | undefined {
  return OUTLIER_LIBRARY_LISTED_PLATFORMS.find((value) => value === platform);
}

/** The niche asked for, else the brand's own; `all` asks for every niche. */
function readOutlierNiche(
  value: unknown,
  brandTerms: string[],
): OutlierNiche | undefined {
  if (value === 'all') return undefined;
  return (
    readOneOf(value, OUTLIER_NICHES) ??
    classifyOutlierNiche(brandTerms, { minMatches: 1 }) ??
    undefined
  );
}

function readPage(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : 1;
}

/**
 * Trends listing tool and its card: outlier posts first, then live topics.
 * Extracted from AgentToolExecutorService per #519.
 */
@Traced()
@Injectable()
export class AgentTrendsToolHandler {
  constructor(
    private readonly trendsService: TrendsService,
    private readonly brandNiche: TrendBrandNicheService,
    private readonly outlierLibrary: OutlierLibraryService,
  ) {}

  async getTrends(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const platform =
      typeof params.platform === 'string' && params.platform.trim()
        ? params.platform.trim().toLowerCase()
        : undefined;
    const timeframe = readTrendsTimeframe(params.timeframe);
    const platforms = platform
      ? [platform]
      : withoutHiddenYoutube(TREND_PLATFORMS, (value) => value);

    const scope = await this.resolveRelevance(params, ctx, platforms);
    if ('error' in scope) {
      return { creditsUsed: 0, error: scope.error, success: false };
    }

    // Without a platform the cached corpus is read per platform. One merged
    // read ranks by virality score, which is not comparable across platforms,
    // so a single platform could fill the whole answer.
    const cached =
      scope.relevance === 'brand'
        ? scope.read.trends
        : (
            await Promise.all(
              platforms.map((value) =>
                this.trendsService.getTrends(undefined, undefined, value, {
                  allowFetchIfMissing: false,
                }),
              ),
            )
          ).flat();

    const windowStart = Date.now() - TIMEFRAME_HOURS[timeframe] * 3_600_000;
    const dated = cached.map((trend) => ({
      growthRate: trend.growthRate,
      hashtags: trend.metadata?.hashtags?.slice(0, 10),
      source: trend.metadata?.source,
      id: String(trend.id),
      mentions: trend.mentions,
      platform: trend.platform,
      sampleContent:
        !trend.requiresAuth && typeof trend.metadata?.sampleContent === 'string'
          ? trend.metadata.sampleContent.slice(0, 140)
          : undefined,
      score: trend.viralityScore,
      topic: trend.topic,
      trendType: trend.metadata?.trendType,
      updatedAt: toIsoDate(trend.updatedAt ?? trend.createdAt),
    }));
    const inWindow = dated.filter(
      (trend) =>
        trend.updatedAt !== null && Date.parse(trend.updatedAt) >= windowStart,
    );
    const trends = interleaveByPlatform(inWindow, MAX_TRENDS);
    const newestUpdatedAt =
      dated
        .map((trend) => trend.updatedAt)
        .filter((value): value is string => value !== null)
        .sort()
        .at(-1) ?? null;

    const { cardPosts, outlierHref, ...outliers } = await this.listOutliers(
      platform,
      params,
      scope.relevance === 'brand' ? scope.read.matchTerms : [],
    );
    const note = this.describeRelevance(scope, inWindow.length, timeframe);

    return {
      creditsUsed: 0,
      data: {
        ...(scope.relevance === 'brand'
          ? { brand: scope.read.brand, nicheTerms: scope.read.terms }
          : {}),
        count: inWindow.length,
        newestUpdatedAt,
        ...(note ? { note } : {}),
        ...outliers,
        relevance: scope.relevance,
        timeframe,
        topicScope:
          scope.relevance === 'brand'
            ? 'Cached live topics refreshed within the window, not a historical archive.'
            : 'Cached market topics refreshed within the window, including last-good results.',
        trends,
      },
      nextActions: [
        this.buildTrendsCard({
          href: outlierHref
            ? outlierHref
            : scope.relevance === 'market'
              ? DISCOVERY_MARKET_TRENDS_HREF
              : DISCOVERY_TOPICS_HREF,
          openings: outliers.captionOpenings,
          platform,
          posts: cardPosts,
          timeframe,
          topics: trends,
        }),
      ],
      success: true,
    };
  }

  /**
   * Brand relevance is the default: the trends of the brand's own niche, read
   * through the filter the Trends page uses. The brand is the one named, the
   * one of the thread, or the organization's only brand. `relevance: market`
   * asks for the shared feed.
   */
  private async resolveRelevance(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
    platforms: string[],
  ): Promise<TrendsScope | { error: string }> {
    if (params.relevance === 'market') return { relevance: 'market' };

    const named =
      (typeof params.brandId === 'string' && params.brandId.trim()) ||
      ctx.brandId;
    let brandId = named || undefined;
    if (!brandId) {
      const brands = await this.brandNiche.listChoices(ctx.organizationId);
      if (brands.length > 1) {
        return {
          error: `Trends follow a brand's niche. Pass brandId: ${brands
            .map((brand) => `${brand.label} (${brand.id})`)
            .join('; ')}. Pass relevance=market for the shared market feed.`,
        };
      }
      brandId = brands[0]?.id;
    }
    if (!brandId) return { relevance: 'market', withoutBrand: true };

    const scopedBrandId: string = brandId;
    const niche = await this.brandNiche.read(ctx.organizationId, scopedBrandId);
    if (!niche) return { error: 'Brand not found in this organization.' };

    // The Trends page's own read: matches the brand's niche or returns
    // nothing, never the global chart. Nothing to match means nothing to read.
    const reads =
      niche.terms.length === 0
        ? []
        : await Promise.all(
            platforms.map((platform) =>
              this.trendsService.getTrendsWithAccessControl(
                ctx.organizationId,
                scopedBrandId,
                platform,
                { allowFetchIfMissing: false, relevance: 'brand' },
              ),
            ),
          );
    const read = { ...niche, trends: reads.flatMap((result) => result.trends) };
    return { read, relevance: 'brand' };
  }

  private describeRelevance(
    scope: TrendsScope,
    inWindow: number,
    timeframe: TrendsTimeframe,
  ): string | undefined {
    if (scope.relevance === 'market') {
      return scope.withoutBrand
        ? 'The organization has no brand, so this is the shared market feed, not a niche.'
        : 'Shared market feed, the same for every brand. Leave relevance out for the brand niche.';
    }
    const { brand, terms } = scope.read;
    if (terms.length === 0) {
      return `${brand.label} has no niche to match. Add keywords, hashtags or categories in its Trends preferences (or a brand description), or pass relevance=market for the shared market feed.`;
    }
    if (inWindow === 0) {
      return `No cached trend in the last ${timeframe} matches ${brand.label}'s niche (${terms.join(', ')}). Add or change its keywords, hashtags or categories in its Trends preferences to widen the niche, or pass relevance=market for the shared market feed.`;
    }
    return undefined;
  }

  /**
   * The outlier library: public posts of the last 45 days that beat their
   * creator's typical post, post evidence first. The list is the same for every
   * organization and is not limited by the timeframe; with brand relevance it
   * opens on the brand's own niche, as the Outliers page does. Numbers and
   * links only, never the media.
   */
  private async listOutliers(
    platform: string | undefined,
    params: Record<string, unknown>,
    brandTerms: string[],
  ) {
    if (platform && !readOutlierPlatform(platform)) {
      return {
        cardPosts: [],
        captionOpenings: null,
        captionOpeningsNote:
          'The outlier library does not cover this platform.',
        formats: null,
        outlierHref: null,
        outliers: [],
      };
    }
    const niche = readOutlierNiche(params.outlierNiche, brandTerms);
    const tier = readOneOf(params.outlierTier, OUTLIER_TIERS);
    const type = readOneOf(params.outlierType, OUTLIER_POST_TYPES);
    const videoFormat = readOneOf(params.outlierFormat, OUTLIER_VIDEO_FORMATS);
    const postedBy = readOneOf(params.outlierPostedBy, OUTLIER_POSTED_BY);
    const accountSize = readOneOf(
      params.outlierAccountSize,
      OUTLIER_ACCOUNT_SIZES,
    );
    const result = await this.outlierLibrary.listOutlierPage({
      ...(accountSize ? { accountSize: [accountSize] } : {}),
      limit: MAX_OUTLIERS,
      ...(niche ? { niche: [niche] } : {}),
      page: readPage(params.outlierPage),
      platform: readOutlierPlatform(platform),
      ...(postedBy ? { postedBy } : {}),
      ...(tier ? { tier } : {}),
      ...(type ? { type: [type] } : {}),
      ...(videoFormat ? { videoFormat: [videoFormat] } : {}),
    });
    const outliers = result.docs.map((post) => ({
      breakdown: post.breakdown,
      caption: post.captionExcerpt,
      countsReadAt: post.countsReadAt.toISOString(),
      creator: post.creator.handle,
      id: post.id,
      multiple: post.outlierRatio,
      niche: post.matchedNiche ?? post.creator.nicheTags[0] ?? null,
      nicheMatch: post.nicheMatch,
      platform: post.platform,
      postedBy: post.creator.postedBy,
      publishedAt: post.publishedAt.toISOString(),
      tier: post.outlierTier,
      typicalViews: post.medianViews,
      url: post.url,
      views: post.views,
    }));
    const captionOpenings = result.captionOpenings;
    const filters = new URLSearchParams({ source: 'outliers' });
    if (niche || params.outlierNiche === 'all')
      filters.set('niche', niche ?? 'all');
    if (platform) filters.set('platform', platform);
    if (tier) filters.set('tier', tier);
    if (type) filters.set('type', type);
    if (videoFormat) filters.set('videoFormat', videoFormat);
    if (accountSize) filters.set('size', accountSize);
    if (postedBy) filters.set('postedBy', postedBy);
    return {
      cardPosts: result.docs.slice(0, MAX_CARD_POSTS).map(toOutlierWorkedItem),
      // Without a filter or a post to show, Trends opens on the live topics.
      outlierHref:
        result.docs.length > 0 ||
        niche ||
        params.outlierNiche === 'all' ||
        tier ||
        type ||
        videoFormat ||
        accountSize ||
        postedBy
          ? `${APP_ROUTES.DISCOVERY.TRENDS}?${filters}`
          : null,
      captionOpenings,
      captionOpeningsNote: !captionOpenings
        ? 'Select one outlierNiche to compare caption openings.'
        : captionOpenings.groups.length === 0
          ? `Not enough data. No caption opening type matches at least ${CAPTION_OPENING_MIN_CREATORS} distinct creators in this niche.`
          : 'First words of caption excerpts only. Creator-only matches are excluded. Read dates cover all matching posts per type.',
      formats: result.formats,
      formatsNote: `Formats and breakdowns come from an AI that watched the top Instagram and X videos. seen is what the video shows; guess is the AI's opinion, never a measured cause. A null breakdown was not watched, and not_analysed could not be read. ${
        result.formats.groups.length === 0
          ? `Not enough data: no format appears across ${OUTLIER_FORMAT_MIN_CREATORS} distinct creators here.`
          : `Each format has at least ${OUTLIER_FORMAT_MIN_CREATORS} distinct creators.`
      }`,
      outlierPaging: {
        niche: niche ?? null,
        page: result.page,
        pageSize: result.limit,
        total: result.totalDocs,
      },
      outliers,
    };
  }

  private buildTrendsCard({
    href,
    openings,
    platform,
    posts,
    timeframe,
    topics,
  }: TrendsCardInput): AgentPostListCardAction {
    const platformLabel = formatPlatformLabel(platform);
    const niche = openings?.niche;
    const subject = [
      niche ? ` in ${niche === 'ai' ? 'AI' : niche}` : '',
      platformLabel ? ` on ${platformLabel}` : '',
    ].join('');
    return {
      description:
        'Posts from the last 45 days that did far better than usual for the person who made them.',
      emptyText:
        topics.length > 0
          ? `No post to show yet. These topics are moving${platformLabel ? ` on ${platformLabel}` : ''} now.`
          : `Nothing new in the last ${TIMEFRAME_WORDS[timeframe]}. Open trends to change the niche or the platform.`,
      id: `trends-${platform ?? 'all'}-${Date.now()}`,
      openings: (openings?.groups ?? [])
        .slice(0, MAX_CARD_OPENINGS)
        .map(({ creatorCount, formula, medianMultiple }) => ({
          creatorCount,
          formula,
          multiple: medianMultiple,
        })),
      posts,
      primaryCta: { href, label: 'Open trends' },
      title: `Trends${subject}`,
      topics: topics.slice(0, MAX_CARD_TOPICS).map((topic) => ({
        label: topic.topic,
        platform: topic.platform,
      })),
      type: 'post_list_card',
    };
  }
}
