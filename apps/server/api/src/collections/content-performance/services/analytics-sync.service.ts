import { hiddenYoutubePerformanceWhere } from '@api/action-origin/youtube-app-only.policy';
import { PerformanceSource } from '@api/collections/content-performance/schemas/content-performance.schema';
import { mapPostCategoryToContentType } from '@api/collections/content-performance/utils/content-performance-category.util';
import {
  SERVER_TOKENS,
  type ServerBrandMemorySync,
  type ServerLogger,
  type ServerPrisma,
} from '@api/server.dependencies';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  areDerivedMetricsPermitted,
  engagementExposure,
} from '@genfeedai/contracts/analytics';
import { CredentialPlatform, type Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Inject, Injectable } from '@nestjs/common';

const LINE_BREAK_PATTERN = /\r?\n/;

export interface AnalyticsSyncOptions {
  organizationId: string;
  brandId?: string;
  /** Set for a run an outside caller started. */
  isYoutubeExcluded?: boolean;
  /** Reads records from this date again; a gap before it is still filled. */
  since?: Date;
  /** The last record of the page before this one. */
  after?: AnalyticsSyncCursor;
}

/** A place in the records of a sync, which are read by date, then by id. */
export interface AnalyticsSyncCursor {
  date: string;
  id: string;
}

export interface AnalyticsSyncItem {
  brandId: string;
  /** Absent when the provider did not report clicks; never a fabricated 0. */
  clicks?: number;
  comments: number;
  contentRunId?: string;
  contentType?: ReturnType<typeof mapPostCategoryToContentType>;
  creativeVersion?: string;
  externalPostId?: string;
  generationId?: string;
  hookVersion?: string;
  hookUsed?: string;
  promptUsed?: string;
  /** Absent when the provider did not report impressions. */
  impressions?: number;
  likes: number;
  measuredAt: string;
  organizationId: string;
  personaId?: string;
  platform?: string;
  postId: string;
  publishIntent?: string;
  saves: number;
  scheduleSlot?: string;
  shares: number;
  sourceAnalyticsId: string;
  userId?: string;
  variantId?: string;
  views: number;
  workflowExecutionId?: string;
}

export interface PersistedAnalyticsSyncItem {
  contentPerformanceId: string;
  item: AnalyticsSyncItem;
}

const MAX_DISCOVERY_ITEMS = 500;

@Traced()
@Injectable()
export class AnalyticsSyncService {
  constructor(
    @Inject(SERVER_TOKENS.prisma)
    private readonly prisma: ServerPrisma,
    @Inject(SERVER_TOKENS.brandMemorySync)
    private readonly brandMemorySyncService: ServerBrandMemorySync,
    @Inject(SERVER_TOKENS.logger)
    private readonly logger: ServerLogger,
  ) {}

  async discoverItems(
    options: AnalyticsSyncOptions,
  ): Promise<{ items: AnalyticsSyncItem[]; next?: AnalyticsSyncCursor }> {
    const where: Prisma.PostAnalyticsWhereInput = {
      organizationId: options.organizationId,
      ...(options.brandId ? { brandId: options.brandId } : {}),
      ...(options.isYoutubeExcluded ? { platform: { not: 'YOUTUBE' } } : {}),
      AND: [await this.unsyncedFilter(options), this.pageFilter(options.after)],
      post: { isDeleted: false, organizationId: options.organizationId },
    };
    const found = await this.prisma.postAnalytics.findMany({
      orderBy: [{ date: 'asc' }, { id: 'asc' }],
      take: MAX_DISCOVERY_ITEMS + 1,
      where: scopedWhere(options.organizationId, where),
      select: {
        brandId: true,
        clicks: true,
        date: true,
        id: true,
        impressions: true,
        platform: true,
        postId: true,
        totalComments: true,
        totalLikes: true,
        totalSaves: true,
        totalShares: true,
        totalViews: true,
        userId: true,
      },
    });
    const analytics = found.slice(0, MAX_DISCOVERY_ITEMS);
    const last = analytics.at(-1);
    const next =
      last && found.length > analytics.length
        ? { date: new Date(last.date).toISOString(), id: last.id }
        : undefined;

    const postIds = [...new Set(analytics.map((row) => String(row.postId)))];
    const posts =
      postIds.length === 0
        ? []
        : await this.prisma.post.findMany({
            where: scopedWhere(options.organizationId, {
              id: { in: postIds },
            }),
          });
    const postById = new Map(posts.map((post) => [post.id, post]));

    return {
      items: analytics.map((row) => {
        const postId = String(row.postId);
        const post = postById.get(postId);
        const brandId = row.brandId ?? post?.brandId;
        if (!post || !brandId) {
          throw new Error(
            `Analytics record ${row.id} requires a tenant-scoped post and brand`,
          );
        }
        const contentType = mapPostCategoryToContentType(post.category);
        const description = post.description?.trim();
        const hookUsed = description
          ?.split(LINE_BREAK_PATTERN)
          .find((line) => line.trim())
          ?.trim();
        const promptUsed = post.promptUsed?.trim() || description;
        return {
          brandId,
          ...(typeof row.clicks === 'number' ? { clicks: row.clicks } : {}),
          comments: row.totalComments ?? 0,
          ...(post.contentRunId ? { contentRunId: post.contentRunId } : {}),
          ...(contentType ? { contentType } : {}),
          ...(post.creativeVersion
            ? { creativeVersion: post.creativeVersion }
            : {}),
          ...(post.externalId ? { externalPostId: post.externalId } : {}),
          ...(post.generationId ? { generationId: post.generationId } : {}),
          ...(post.hookVersion ? { hookVersion: post.hookVersion } : {}),
          ...(hookUsed ? { hookUsed } : {}),
          ...(promptUsed ? { promptUsed } : {}),
          ...(typeof row.impressions === 'number'
            ? { impressions: row.impressions }
            : {}),
          likes: row.totalLikes ?? 0,
          measuredAt: new Date(row.date).toISOString(),
          organizationId: options.organizationId,
          ...(post.personaId ? { personaId: post.personaId } : {}),
          ...(row.platform ? { platform: row.platform } : {}),
          postId,
          ...(post.publishIntent ? { publishIntent: post.publishIntent } : {}),
          saves: row.totalSaves ?? 0,
          ...(post.scheduleSlot ? { scheduleSlot: post.scheduleSlot } : {}),
          shares: row.totalShares ?? 0,
          sourceAnalyticsId: row.id,
          ...(row.userId ? { userId: row.userId } : {}),
          ...(post.variantId ? { variantId: post.variantId } : {}),
          views: row.totalViews ?? 0,
          ...(post.workflowExecutionId
            ? { workflowExecutionId: post.workflowExecutionId }
            : {}),
        } satisfies AnalyticsSyncItem;
      }),
      ...(next ? { next } : {}),
    };
  }

  async persistItem(
    organizationId: string,
    value: unknown,
  ): Promise<PersistedAnalyticsSyncItem> {
    const item = this.readItem(value);
    this.assertScope(item, organizationId);
    const measuredAt = new Date(item.measuredAt);
    if (Number.isNaN(measuredAt.getTime())) {
      throw new Error('Analytics item measuredAt must be an ISO timestamp');
    }
    const metrics = {
      comments: item.comments,
      likes: item.likes,
      saves: item.saves,
      shares: item.shares,
      views: item.views,
    };
    const isDerivable = areDerivedMetricsPermitted(item.platform);
    const engagementRate = isDerivable
      ? this.computeEngagementRate(metrics, engagementExposure(item))
      : null;
    const data = {
      brandId: item.brandId,
      comments: item.comments,
      contentRunId: item.contentRunId,
      contentType: item.contentType,
      data: {
        ...metrics,
        engagementRate,
        measuredAt: item.measuredAt,
        platform: item.platform,
        contentType: item.contentType,
        hookUsed: item.hookUsed,
        promptUsed: item.promptUsed,
        contentRunId: item.contentRunId,
        generationId: item.generationId,
        variantId: item.variantId,
        workflowExecutionId: item.workflowExecutionId,
        clicks: item.clicks,
        creativeVersion: item.creativeVersion,
        hookVersion: item.hookVersion,
        personaId: item.personaId,
        publishIntent: item.publishIntent,
        scheduleSlot: item.scheduleSlot,
      },
      engagementRate,
      externalPostId: item.externalPostId,
      generationId: item.generationId,
      isDeleted: false,
      likes: item.likes,
      measuredAt,
      organizationId,
      performanceScore: isDerivable
        ? this.computePerformanceScore({
            ...metrics,
            clicks: item.clicks ?? 0,
          })
        : null,
      platform: item.platform,
      postId: item.postId,
      saves: item.saves,
      shares: item.shares,
      source: PerformanceSource.API,
      userId: item.userId,
      variantId: item.variantId,
      views: item.views,
      workflowExecutionId: item.workflowExecutionId,
    };
    const contentPerformanceId = `analytics-sync:${item.sourceAnalyticsId}`;
    await this.prisma.contentPerformance.upsert({
      where: { id: contentPerformanceId, organizationId, isDeleted: false },
      create: { ...data, id: contentPerformanceId },
      update: data,
    });
    return { contentPerformanceId, item };
  }

  async syncItemMemory(
    organizationId: string,
    value: unknown,
  ): Promise<PersistedAnalyticsSyncItem> {
    const persisted = this.readPersisted(value);
    this.assertScope(persisted.item, organizationId);
    await this.brandMemorySyncService.syncPostPerformance(
      organizationId,
      persisted.item.brandId,
      persisted.item.postId,
    );
    return persisted;
  }

  async detectItemAlerts(
    organizationId: string,
    value: unknown,
  ): Promise<{ alerts: number; contentPerformanceId: string }> {
    const persisted = this.readPersisted(value);
    this.assertScope(persisted.item, organizationId);
    const alerts = await this.brandMemorySyncService.detectThresholdAlerts(
      organizationId,
      persisted.item.brandId,
    );
    for (const alert of alerts) {
      this.logger.warn(
        `Engagement ${alert.type} detected for brand=${persisted.item.brandId}`,
        alert,
      );
    }
    return {
      alerts: alerts.length,
      contentPerformanceId: persisted.contentPerformanceId,
    };
  }

  async getLastSyncDate(
    organizationId: string,
    brandId?: string,
  ): Promise<Date | null> {
    const latest = await this.prisma.contentPerformance.findFirst({
      orderBy: { createdAt: 'desc' },
      where: scopedWhere(organizationId, {
        ...(brandId ? { brandId } : {}),
        source: PerformanceSource.API,
        ...hiddenYoutubePerformanceWhere(),
      }) as Prisma.ContentPerformanceWhereInput,
    });
    if (!latest) {
      return null;
    }
    return this.readMeasuredAt(latest);
  }

  /**
   * The records no sync has saved yet. Every channel of a brand resumes from
   * its own newest saved record: a sync of one brand, or one without YouTube,
   * must not move the others past records they still have to read.
   */
  private async unsyncedFilter(
    options: AnalyticsSyncOptions,
  ): Promise<Prisma.PostAnalyticsWhereInput> {
    const saved = await this.prisma.contentPerformance.groupBy({
      _max: { createdAt: true, measuredAt: true },
      by: ['brandId', 'platform'],
      where: scopedWhere(options.organizationId, {
        ...(options.brandId ? { brandId: options.brandId } : {}),
        source: PerformanceSource.API,
      }) as Prisma.ContentPerformanceWhereInput,
    });
    const resumeByBrand = new Map<string, Map<CredentialPlatform, Date>>();
    for (const { _max, brandId, platform: stored } of saved) {
      const platform = this.readPlatform(stored);
      const savedUntil = _max.measuredAt ?? _max.createdAt;
      if (!brandId || !platform || !savedUntil) continue;
      const channels = resumeByBrand.get(brandId) ?? new Map();
      const known = channels.get(platform);
      if (!known || known < savedUntil) channels.set(platform, savedUntil);
      resumeByBrand.set(brandId, channels);
    }
    if (resumeByBrand.size === 0) return {};
    return {
      OR: [
        { brandId: { notIn: [...resumeByBrand.keys()] } },
        ...[...resumeByBrand].flatMap(([brandId, channels]) => [
          { brandId, platform: { notIn: [...channels.keys()] } },
          ...[...channels].map(([platform, savedUntil]) => ({
            brandId,
            date: {
              gte:
                options.since && options.since < savedUntil
                  ? options.since
                  : savedUntil,
            },
            platform,
          })),
        ]),
      ],
    };
  }

  private pageFilter(
    after: AnalyticsSyncCursor | undefined,
  ): Prisma.PostAnalyticsWhereInput {
    if (!after) return {};
    const date = new Date(after.date);
    return {
      OR: [{ date: { gt: date } }, { date, id: { gt: after.id } }],
    };
  }

  /** Older rows spell the platform in lower case. */
  private readPlatform(value: string | null): CredentialPlatform | undefined {
    return Object.values(CredentialPlatform).find(
      (platform) => platform === value?.toUpperCase(),
    );
  }

  private assertScope(item: AnalyticsSyncItem, organizationId: string): void {
    if (item.organizationId !== organizationId) {
      throw new Error(
        'Analytics item organization does not match workflow scope',
      );
    }
  }

  private readItem(value: unknown): AnalyticsSyncItem {
    const item = this.readRecord(value, 'item');
    const optionalString = (key: keyof AnalyticsSyncItem) => {
      const candidate = item[key];
      return typeof candidate === 'string' && candidate.length > 0
        ? candidate
        : undefined;
    };
    const requiredString = (key: keyof AnalyticsSyncItem) => {
      const candidate = optionalString(key);
      if (!candidate) {
        throw new Error(`Analytics item ${key} is required`);
      }
      return candidate;
    };
    const optionalNumber = (key: keyof AnalyticsSyncItem) => {
      const candidate = item[key];
      if (candidate === undefined || candidate === null) {
        return undefined;
      }
      if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
        throw new Error(`Analytics item ${key} must be a finite number`);
      }
      return candidate;
    };
    const requiredNumber = (key: keyof AnalyticsSyncItem) => {
      const candidate = optionalNumber(key);
      if (candidate === undefined) {
        throw new Error(`Analytics item ${key} must be a finite number`);
      }
      return candidate;
    };
    return {
      brandId: requiredString('brandId'),
      clicks: optionalNumber('clicks'),
      comments: requiredNumber('comments'),
      contentRunId: optionalString('contentRunId'),
      contentType: optionalString(
        'contentType',
      ) as AnalyticsSyncItem['contentType'],
      creativeVersion: optionalString('creativeVersion'),
      externalPostId: optionalString('externalPostId'),
      generationId: optionalString('generationId'),
      hookVersion: optionalString('hookVersion'),
      hookUsed: optionalString('hookUsed'),
      promptUsed: optionalString('promptUsed'),
      impressions: optionalNumber('impressions'),
      likes: requiredNumber('likes'),
      measuredAt: requiredString('measuredAt'),
      organizationId: requiredString('organizationId'),
      personaId: optionalString('personaId'),
      platform: optionalString('platform'),
      postId: requiredString('postId'),
      publishIntent: optionalString('publishIntent'),
      saves: requiredNumber('saves'),
      scheduleSlot: optionalString('scheduleSlot'),
      shares: requiredNumber('shares'),
      sourceAnalyticsId: requiredString('sourceAnalyticsId'),
      userId: optionalString('userId'),
      variantId: optionalString('variantId'),
      views: requiredNumber('views'),
      workflowExecutionId: optionalString('workflowExecutionId'),
    };
  }

  private readPersisted(value: unknown): PersistedAnalyticsSyncItem {
    const persisted = this.readRecord(value, 'persisted');
    const contentPerformanceId = persisted.contentPerformanceId;
    if (
      typeof contentPerformanceId !== 'string' ||
      contentPerformanceId.length === 0
    ) {
      throw new Error('Persisted analytics contentPerformanceId is required');
    }
    return {
      contentPerformanceId,
      item: this.readItem(persisted.item),
    };
  }

  private readRecord(value: unknown, name: string): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`Analytics ${name} must be an object`);
    }
    return value as Record<string, unknown>;
  }

  private readMeasuredAt(value: {
    createdAt: Date;
    measuredAt?: Date | null;
  }): Date {
    return value.measuredAt ?? value.createdAt;
  }

  private computeEngagementRate(
    metrics: {
      comments: number;
      likes: number;
      saves: number;
      shares: number;
    },
    exposure: number,
  ): number {
    if (exposure === 0) {
      return 0;
    }
    return Number(
      (
        ((metrics.likes + metrics.comments + metrics.shares + metrics.saves) /
          exposure) *
        100
      ).toFixed(2),
    );
  }

  private computePerformanceScore(metrics: {
    clicks: number;
    comments: number;
    likes: number;
    saves: number;
    shares: number;
    views: number;
  }): number {
    if (metrics.views === 0) {
      return 0;
    }
    const engagements =
      metrics.likes +
      metrics.comments +
      metrics.shares +
      metrics.saves +
      metrics.clicks;
    return Math.min(100, Math.round((engagements / metrics.views) * 1000));
  }
}
