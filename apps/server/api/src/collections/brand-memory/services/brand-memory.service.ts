import { isYoutubeHiddenFrom } from '@api/action-origin/youtube-app-only.policy';
import {
  findPostIdsKnownOffYoutube,
  hasHiddenYoutubeHistory,
} from '@api/action-origin/youtube-app-only.records';
import type {
  BrandMemoryDocument,
  BrandMemoryInsight,
} from '@api/collections/brand-memory/schemas/brand-memory.schema';
import {
  changeDailyMemory,
  type DailyMemoryAudience,
  type DailyMemoryBody,
  readDailyBody,
  readDailyBodyWithoutYoutube,
  readEntryPostId,
} from '@api/collections/brand-memory/utils/daily-memory.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  type Prisma,
  type BrandMemory as PrismaBrandMemory,
  toPrismaJson,
} from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface BrandMemoryEntryInput {
  type: string;
  content: string;
  /**
   * Replay identity: an entry with the same key in the day's row is replaced
   * instead of appended, so re-running a sync never duplicates it.
   */
  key?: string;
  metadata?: Record<string, unknown>;
  timestamp?: Date;
}

/**
 * Insight sources written by analytics replays. One insight per source per
 * day: a replay replaces the earlier copy instead of appending a duplicate.
 */
const REPLAY_KEYED_INSIGHT_SOURCE_PREFIXES = [
  'analytics-threshold:',
  'analytics-winner:',
] as const;

function readSource(value: unknown): unknown {
  return value && typeof value === 'object' && 'source' in value
    ? value.source
    : undefined;
}

function readKey(value: unknown): unknown {
  return value && typeof value === 'object' && 'key' in value
    ? value.key
    : undefined;
}

/** One daily row per brand per day: a year of days bounds every daily read. */
const MAX_DAILY_ROWS = 366;

/**
 * The `type` of the one row per brand and day that holds the day's entries,
 * insights and metrics. Typed rows (`upsertTypedEntry`) keep their own `type`
 * and never mix with it.
 */
const DAILY_MEMORY_TYPE = 'daily';

/** A daily row as the document consumers read: entries, insights and metrics up front. */
function toDailyDocument(
  row: PrismaBrandMemory,
  body: DailyMemoryBody,
): BrandMemoryDocument {
  return {
    ...row,
    ...body,
    metadata: body,
  } as unknown as BrandMemoryDocument;
}

export interface BrandMemoryInsightInput {
  category: string;
  insight: string;
  confidence: number;
  source: string;
  createdAt?: Date;
}

export interface BrandMemoryMetricsInput {
  postsPublished?: number;
  totalEngagement?: number;
  avgEngagementRate?: number;
  topPerformingFormat?: string;
  topPerformingTime?: string;
}

/**
 * One durable row per `(organizationId, brandId, type)` — e.g. an Expert Path
 * positioning answer stored as `positioning.originStory`.
 */
export interface BrandMemoryTypedEntryInput {
  type: string;
  content: string;
  metadata?: Record<string, unknown>;
}

export interface BrandMemoryDateRange {
  from?: Date;
  to?: Date;
}

@Traced()
@Injectable()
export class BrandMemoryService extends BaseService<
  BrandMemoryDocument,
  Partial<BrandMemoryDocument>,
  Partial<BrandMemoryDocument>,
  Prisma.BrandMemoryWhereInput
> {
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
  ) {
    super(prisma, 'brandMemory', logger);
  }

  async logEntry(
    organizationId: string,
    brandId: string,
    entry: BrandMemoryEntryInput,
    audience: DailyMemoryAudience = this.callerAudience(),
  ): Promise<BrandMemoryDocument | null> {
    const newEntry = {
      content: entry.content,
      ...(entry.key ? { key: entry.key } : {}),
      metadata: entry.metadata,
      timestamp: entry.timestamp ?? new Date(),
      type: entry.type,
    };

    return this.writeDailyBody(organizationId, brandId, audience, (body) => ({
      ...body,
      entries: [
        ...(entry.key
          ? body.entries.filter((current) => readKey(current) !== entry.key)
          : body.entries),
        newEntry,
      ],
    }));
  }

  async addInsight(
    organizationId: string,
    brandId: string,
    insight: BrandMemoryInsightInput,
    audience: DailyMemoryAudience = this.callerAudience(),
  ): Promise<BrandMemoryDocument | null> {
    const newInsight = {
      category: insight.category,
      confidence: insight.confidence,
      createdAt: insight.createdAt ?? new Date(),
      insight: insight.insight,
      source: insight.source,
    };
    const isReplayKeyed = REPLAY_KEYED_INSIGHT_SOURCE_PREFIXES.some((prefix) =>
      insight.source.startsWith(prefix),
    );

    return this.writeDailyBody(organizationId, brandId, audience, (body) => ({
      ...body,
      insights: [
        ...(isReplayKeyed
          ? body.insights.filter(
              (current) => readSource(current) !== insight.source,
            )
          : body.insights),
        newInsight,
      ],
    }));
  }

  async updateMetrics(
    organizationId: string,
    brandId: string,
    metrics: BrandMemoryMetricsInput,
    audience: DailyMemoryAudience = this.callerAudience(),
  ): Promise<BrandMemoryDocument | null> {
    const changes = Object.fromEntries(
      Object.entries(metrics).filter(([, value]) => value !== undefined),
    );

    return this.writeDailyBody(organizationId, brandId, audience, (body) => ({
      ...body,
      metrics: { ...body.metrics, ...changes },
    }));
  }

  /**
   * Applies `change` to today's daily row, creating the row when the brand has
   * none yet. Returns the day as its audience reads it.
   */
  private async writeDailyBody(
    organizationId: string,
    brandId: string,
    audience: DailyMemoryAudience,
    change: (body: DailyMemoryBody) => DailyMemoryBody,
  ): Promise<BrandMemoryDocument> {
    const now = new Date();
    const existing = await this.prisma.brandMemory.findFirst({
      orderBy: { updatedAt: 'desc' },
      where: scopedWhere(organizationId, {
        brandId,
        date: { gte: this.startOfDay(now), lt: this.endOfDay(now) },
        type: DAILY_MEMORY_TYPE,
      }),
    });
    const metadata = toPrismaJson(
      changeDailyMemory(existing?.metadata, audience, change),
    );

    const row = existing
      ? await this.prisma.brandMemory.update({
          data: { metadata },
          where: scopedWhere(organizationId, { brandId, id: existing.id }),
        })
      : await this.prisma.brandMemory.create({
          data: {
            brandId,
            date: this.startOfDay(now),
            isDeleted: false,
            metadata,
            organizationId,
            type: DAILY_MEMORY_TYPE,
          },
        });
    const [document] = await this.readDailyRows(organizationId, brandId, [row]);
    return document;
  }

  /** What an outside caller writes holds no YouTube, so the app reads it too. */
  private callerAudience(): DailyMemoryAudience {
    return isYoutubeHiddenFrom() ? 'everyone' : 'app';
  }

  /** The rows as the caller may see them: YouTube stays in the Genfeed app. */
  private async readDailyRows(
    organizationId: string,
    brandId: string,
    rows: PrismaBrandMemory[],
  ): Promise<BrandMemoryDocument[]> {
    if (!isYoutubeHiddenFrom()) {
      return rows.map((row) =>
        toDailyDocument(row, readDailyBody(row.metadata)),
      );
    }
    const postIds = rows.flatMap((row) =>
      readDailyBody(row.metadata).entries.flatMap(
        (entry) => readEntryPostId(entry) ?? [],
      ),
    );
    const [hasYoutubeHistory, postIdsOffYoutube] = await Promise.all([
      hasHiddenYoutubeHistory(this.prisma, organizationId, brandId),
      findPostIdsKnownOffYoutube(this.prisma, organizationId, postIds),
    ]);
    const proof = { hasYoutubeHistory, postIdsOffYoutube };
    return rows.map((row) =>
      toDailyDocument(row, readDailyBodyWithoutYoutube(row.metadata, proof)),
    );
  }

  /**
   * Upsert a typed memory row on the model's own `type`/`content`/`metadata`
   * columns. Re-answering overwrites the same row instead of appending.
   */
  async upsertTypedEntry(
    organizationId: string,
    brandId: string,
    entry: BrandMemoryTypedEntryInput,
  ): Promise<PrismaBrandMemory> {
    const existing = await this.prisma.brandMemory.findFirst({
      orderBy: { updatedAt: 'desc' },
      where: scopedWhere(organizationId, { brandId, type: entry.type }),
      select: { id: true },
    });

    const data = {
      content: entry.content,
      date: new Date(),
      ...(entry.metadata ? { metadata: toPrismaJson(entry.metadata) } : {}),
    };

    if (existing) {
      return this.prisma.brandMemory.update({
        data,
        where: scopedWhere(organizationId, { id: existing.id }),
      });
    }

    return this.prisma.brandMemory.create({
      data: {
        ...data,
        brandId,
        isDeleted: false,
        organizationId,
        type: entry.type,
      },
    });
  }

  /** Typed rows whose `type` starts with `typePrefix`, newest first. */
  listTypedEntries(
    organizationId: string,
    brandId: string,
    typePrefix: string,
  ): Promise<PrismaBrandMemory[]> {
    return this.prisma.brandMemory.findMany({
      orderBy: { updatedAt: 'desc' },
      where: scopedWhere(organizationId, {
        brandId,
        type: { startsWith: typePrefix },
      }),
    });
  }

  async getMemory(
    organizationId: string,
    brandId: string,
    dateRange?: BrandMemoryDateRange,
  ): Promise<BrandMemoryDocument[]> {
    const rows = await this.prisma.brandMemory.findMany({
      orderBy: { date: 'desc' },
      take: MAX_DAILY_ROWS,
      where: scopedWhere(organizationId, {
        brandId,
        type: DAILY_MEMORY_TYPE,
        ...(dateRange?.from || dateRange?.to
          ? {
              date: {
                ...(dateRange.from && { gte: dateRange.from }),
                ...(dateRange.to && { lte: dateRange.to }),
              },
            }
          : {}),
      }),
    });
    return this.readDailyRows(organizationId, brandId, rows);
  }

  async getInsights(
    organizationId: string,
    brandId: string,
    limit: number = 20,
  ): Promise<BrandMemoryInsight[]> {
    const rows = await this.prisma.brandMemory.findMany({
      orderBy: { date: 'desc' },
      // Days whose insights an outside caller may not see must not use up the limit.
      take: isYoutubeHiddenFrom() ? MAX_DAILY_ROWS : Math.max(1, limit),
      where: scopedWhere(organizationId, { brandId, type: DAILY_MEMORY_TYPE }),
    });

    const days = await this.readDailyRows(organizationId, brandId, rows);
    const insights = days.flatMap((day) => day.insights ?? []);

    return insights
      .sort((left, right) => {
        const leftTime = left.createdAt
          ? new Date(left.createdAt).getTime()
          : 0;
        const rightTime = right.createdAt
          ? new Date(right.createdAt).getTime()
          : 0;
        return rightTime - leftTime;
      })
      .slice(0, limit);
  }

  async distillLongTermMemory(
    organizationId: string,
    brandId: string,
  ): Promise<BrandMemoryInsight[]> {
    const now = new Date();
    const fromDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const rows = await this.prisma.brandMemory.findMany({
      take: MAX_DAILY_ROWS,
      where: scopedWhere(organizationId, {
        brandId,
        date: { gte: fromDate, lte: now },
        type: DAILY_MEMORY_TYPE,
      }),
    });

    const formatMap = new Map<
      string,
      { totalEngagement: number; count: number }
    >();
    for (const { metrics } of await this.readDailyRows(
      organizationId,
      brandId,
      rows,
    )) {
      const fmt = metrics?.topPerformingFormat;
      const eng = metrics?.avgEngagementRate ?? 0;
      if (fmt) {
        const existing = formatMap.get(fmt) ?? { count: 0, totalEngagement: 0 };
        existing.count += 1;
        existing.totalEngagement += eng;
        formatMap.set(fmt, existing);
      }
    }

    const topFormats = Array.from(formatMap.entries())
      .map(([fmt, data]) => ({
        avgEngagementRate:
          data.count > 0 ? data.totalEngagement / data.count : 0,
        count: data.count,
        format: fmt,
      }))
      .sort(
        (a, b) =>
          b.avgEngagementRate - a.avgEngagementRate || b.count - a.count,
      )
      .slice(0, 3);

    const distilledInsights: BrandMemoryInsight[] = topFormats.map(
      (format) => ({
        category: 'format',
        confidence: Math.min(1, 0.4 + format.count / 30),
        createdAt: now,
        insight: `${format.format} drives the strongest engagement (${format.avgEngagementRate.toFixed(2)}% avg over ${format.count} days).`,
        source: 'memory_distiller_30d',
      }),
    );

    // Figures without YouTube would misstate the brand to the app.
    const audience = (await hasHiddenYoutubeHistory(
      this.prisma,
      organizationId,
      brandId,
    ))
      ? 'outside'
      : this.callerAudience();
    for (const insight of distilledInsights) {
      await this.addInsight(
        organizationId,
        brandId,
        { ...insight, createdAt: now },
        audience,
      );
    }

    return distilledInsights;
  }

  private startOfDay(date: Date): Date {
    const result = new Date(date);
    result.setHours(0, 0, 0, 0);
    return result;
  }

  private endOfDay(date: Date): Date {
    const result = new Date(date);
    result.setHours(24, 0, 0, 0);
    return result;
  }
}
