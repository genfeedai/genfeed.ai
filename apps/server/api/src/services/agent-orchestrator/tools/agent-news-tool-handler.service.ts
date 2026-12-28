import type { NewsTimeframe } from '@api/collections/news-radar/interfaces/news-radar.interfaces';
import { NewsRadarService } from '@api/collections/news-radar/services/news-radar.service';
import { TrendBrandNicheService } from '@api/collections/trends/services/modules/trend-brand-niche.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { Timeframe } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  AgentToolResult,
  INewsRadar,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const MAX_STORIES = 20;
const CARD_STORIES = 5;
const NEWS_TIMEFRAMES: readonly NewsTimeframe[] = [
  Timeframe.H24,
  Timeframe.H72,
  Timeframe.D7,
];

const TIMEFRAME_WORDS: Record<NewsTimeframe, string> = {
  [Timeframe.H24]: '24 hours',
  [Timeframe.H72]: '3 days',
  [Timeframe.D7]: '7 days',
};

/** The Discovery > News list for an agent or an MCP client. Read-only. */
@Traced()
@Injectable()
export class AgentNewsToolHandler {
  constructor(
    private readonly newsRadar: NewsRadarService,
    private readonly brandNiche: TrendBrandNicheService,
  ) {}

  async getNews(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const brands = await this.brandNiche.listChoices(ctx.organizationId);
    const named =
      (typeof params.brandId === 'string' && params.brandId.trim()) ||
      ctx.brandId;
    if (!named && brands.length > 1) {
      return this.fail(
        `News follows a brand's niche. Pass brandId: ${brands
          .map(({ id, label }) => `${label} (${id})`)
          .join('; ')}.`,
      );
    }
    const brand = named ? brands.find(({ id }) => id === named) : brands[0];
    if (!brand) {
      return this.fail(
        named
          ? 'Brand not found in this organization.'
          : 'The organization has no brand to read news for.',
      );
    }

    const timeframe =
      NEWS_TIMEFRAMES.find((value) => value === params.timeframe) ??
      Timeframe.D7;
    const radar = await this.newsRadar.read({
      brandId: brand.id,
      includeBuiltInFeeds: true,
      organizationId: ctx.organizationId,
      timeframe,
    });
    const note = this.describeGap(radar, brand.label);
    return {
      creditsUsed: 0,
      data: {
        brand,
        count: radar.summary.totalItems,
        feedCount: radar.summary.feedCount,
        items: radar.items.slice(0, MAX_STORIES),
        nicheTerms: radar.summary.nicheTerms,
        ...(note ? { note } : {}),
        timeframe,
      },
      nextActions: [this.buildCard(radar, brand, timeframe)],
      success: true,
    };
  }

  private fail(error: string): AgentToolResult {
    return { creditsUsed: 0, error, success: false };
  }

  private describeGap(radar: INewsRadar, label: string): string | undefined {
    const { feedCount, nicheTerms } = radar.summary;
    if (nicheTerms.length === 0) {
      return `${label} has no niche to rank news on, so stories are listed by date. Add keywords, hashtags or categories in its Trends preferences, or a brand description.`;
    }
    if (radar.items.length === 0 && feedCount === 0) {
      return `${label} follows no RSS feed, and no story was found for its niche (${nicheTerms.join(', ')}) in this window. Try a longer one, or add RSS feeds to its sources.`;
    }
    return undefined;
  }

  private buildCard(
    radar: INewsRadar,
    brand: { id: string; label: string },
    timeframe: NewsTimeframe,
  ) {
    const { totalItems } = radar.summary;
    return {
      id: `news-${brand.id}-${timeframe}`,
      items: radar.items
        .slice(0, CARD_STORIES)
        .map(({ id, imageUrl, publishedAt, sourceName, title, url }) => ({
          ...(publishedAt ? { date: publishedAt } : {}),
          details: sourceName ? [sourceName] : [],
          href: url,
          id,
          ...(imageUrl ? { imageUrl } : {}),
          title,
        })),
      primaryCta: { href: APP_ROUTES.DISCOVERY.NEWS, label: 'Open news' },
      status: 'completed' as const,
      summaryText:
        totalItems === 0
          ? `No story in the last ${TIMEFRAME_WORDS[timeframe]}. Open news to check the niche and feeds it reads.`
          : `${totalItems} ${totalItems === 1 ? 'story' : 'stories'} in the last ${TIMEFRAME_WORDS[timeframe]}. Open news to draft from one.`,
      title: `News for ${brand.label}`,
      type: 'completion_summary_card' as const,
    };
  }
}
