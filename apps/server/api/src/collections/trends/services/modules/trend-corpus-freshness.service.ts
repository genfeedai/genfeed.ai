import {
  assertPlatformAvailable,
  hiddenYoutubePerformanceWhere,
  isYoutubeHiddenFrom,
  withoutHiddenYoutube,
} from '@api/action-origin/youtube-app-only.policy';
import type {
  TrendCorpusFreshnessResult,
  TrendCorpusFreshnessSegment,
  TrendCorpusFreshnessStatus,
  TrendProviderFailureSummary,
  TrendSourceClassification,
  TrendSourceIntendedUse,
  TrendSourceKind,
} from '@api/collections/trends/interfaces/trend.interfaces';
import { TrendRefreshHealthService } from '@api/collections/trends/services/modules/trend-refresh-health.service';
import {
  DEFAULT_SOURCE_FRESHNESS_WINDOW_DAYS_BY_KIND as DEFAULT_FRESHNESS_WINDOW_DAYS_BY_SOURCE_KIND,
  normalizeTrendSourceClassification,
} from '@api/collections/trends/utils/trend-source-classification.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { TrendRefreshReason } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { platformOrTenantScope } from '@libs/prisma/platform-scope';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface TrendCorpusFreshnessHealthOptions {
  isPlatformAdmin?: boolean;
  now?: Date;
  organizationId?: string;
  platform?: string;
  sourcePreviewStaleAfterDays?: number;
}

interface ReferenceHealthData {
  authorHandle?: string;
  firstSeenAt?: string;
  lastSeenAt?: string;
  matchedTrendTopics?: string[];
  platform?: string;
  publishedAt?: string;
  sourceClassification?: TrendSourceClassification;
}

interface ReferenceHealthDoc {
  createdAt: Date;
  data: unknown;
  id: string;
  lastSeenAt?: Date | null;
  platform?: string | null;
}

interface TrendHealthDoc {
  expiresAt: Date | null;
  isCurrent: boolean;
  createdAt?: Date;
  data: unknown;
  id: string;
  platform?: string | null;
  updatedAt?: Date;
}

interface FreshnessSegmentAccumulator {
  freshnessWindowDays: number;
  intendedUse: TrendSourceIntendedUse;
  latestSeenAt?: Date;
  oldestSeenAt?: Date;
  platform: string;
  provider: string;
  referenceCount: number;
  sourceKind: TrendSourceKind;
  staleReferenceCount: number;
}

interface ProviderFailureAccumulator {
  affectedTrendCount: number;
  latestObservedAt?: Date;
  message: string;
  platform: string;
  provider: string;
  reason: TrendProviderFailureSummary['reason'];
  retryAction: string;
  severity: TrendProviderFailureSummary['severity'];
}

const DEFAULT_SOURCE_PREVIEW_STALE_AFTER_DAYS = 3;

/**
 * Operator wording for the classified reason a refresh failed. The reason is
 * already a fixed code, so naming it keeps a credential or budget problem from
 * reading like a generic provider outage.
 */
const REFRESH_FAILURE_MESSAGES: Record<TrendRefreshReason, string> = {
  access_required:
    'The most recent refresh was refused: the provider account lacks access to this dataset.',
  actor_unavailable:
    'The most recent refresh failed: the scraper actor is no longer available.',
  authentication_required:
    'The most recent refresh failed: the provider credentials are missing or expired.',
  budget_exhausted:
    'The most recent refresh stopped: the provider budget is exhausted.',
  native_empty:
    'The most recent refresh returned nothing from the native source.',
  native_failed: 'The most recent refresh failed at the native source.',
  native_unavailable:
    'The native source is unavailable for this platform, and the fallback did not complete.',
  persistence_failed:
    'The most recent refresh fetched data but could not save it.',
  provider_failed: 'The most recent refresh failed at the provider.',
  rate_limited: 'The most recent refresh was rate limited by the provider.',
};
const GENERIC_REFRESH_FAILURE_MESSAGE =
  'The most recent provider refresh did not complete successfully.';
const MAX_CORPUS_FRESHNESS_REFERENCE_RECORDS = 5000;
const MAX_CORPUS_FRESHNESS_TREND_RECORDS = 2000;

/**
 * Owns corpus-health queries, tenant scoping, freshness aggregation, and
 * provider-failure projection.
 */
@Traced()
@Injectable()
export class TrendCorpusFreshnessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refreshHealth: TrendRefreshHealthService,
  ) {}

  async getCorpusFreshnessHealth(
    options: TrendCorpusFreshnessHealthOptions = {},
  ): Promise<TrendCorpusFreshnessResult> {
    assertPlatformAvailable(options.platform);
    const now = options.now ?? new Date();
    const sourcePreviewStaleAfterDays =
      options.sourcePreviewStaleAfterDays ??
      DEFAULT_SOURCE_PREVIEW_STALE_AFTER_DAYS;

    const [referenceDocs, trendDocs, allRefreshHealth] = await Promise.all([
      // Durable evidence only; this service has no provider/queue dependency.
      this.prisma.trendSourceReference.findMany({
        orderBy: [{ platform: 'asc' }, { lastSeenAt: 'asc' }],
        select: {
          createdAt: true,
          data: true,
          id: true,
          lastSeenAt: true,
          platform: true,
        },
        take: MAX_CORPUS_FRESHNESS_REFERENCE_RECORDS,
        where: {
          ...(options.platform ? { platform: options.platform } : {}),
          ...hiddenYoutubePerformanceWhere(),
          isDeleted: false,
        },
      }) as Promise<ReferenceHealthDoc[]>,
      this.readFreshnessTrends(options),
      this.refreshHealth.getHealth(options),
    ]);

    const refreshHealth = withoutHiddenYoutube(
      allRefreshHealth,
      (refresh) => refresh.platform,
    );
    const segments = this.buildFreshnessSegments(referenceDocs, now);
    const providerFailures = [
      ...this.buildProviderFailures(
        trendDocs,
        now,
        sourcePreviewStaleAfterDays,
      ),
      ...refreshHealth
        .filter((refresh) => refresh.outcome.endsWith('failed'))
        .map(
          (refresh): TrendProviderFailureSummary => ({
            affectedTrendCount: 0,
            latestObservedAt: refresh.lastAttemptAt,
            message: refresh.reason
              ? REFRESH_FAILURE_MESSAGES[refresh.reason]
              : GENERIC_REFRESH_FAILURE_MESSAGE,
            platform: refresh.platform,
            provider:
              refresh.scope === 'scoped'
                ? 'connected-provider'
                : 'global-provider',
            reason: 'refresh_failed',
            retryAction: `Inspect ${refresh.platform} ${refresh.dataset} refresh logs, credentials and rate limits, then retry.`,
            severity: 'error',
          }),
        ),
    ];
    const activeTrends = trendDocs.filter((doc) =>
      this.isCurrentTrend(doc, now),
    ).length;
    const status = this.resolveCorpusFreshnessStatus(
      referenceDocs.length,
      segments,
      providerFailures,
    );
    const platforms = Array.from(
      new Set(
        [
          ...segments.map((segment) => segment.platform),
          ...refreshHealth.map((refresh) => refresh.platform),
          ...providerFailures.map((failure) => failure.platform),
        ].filter(Boolean),
      ),
    ).sort();

    return {
      generatedAt: now.toISOString(),
      providerFailures,
      refreshHealth,
      segments,
      status,
      summary: {
        activeTrends,
        failingProviders: providerFailures.length,
        freshSegments: segments.filter(
          (segment) => segment.status === 'healthy',
        ).length,
        platforms,
        referenceRecords: referenceDocs.length,
        staleSegments: segments.filter(
          (segment) =>
            segment.status === 'stale' || segment.status === 'degraded',
        ).length,
        totalSegments: segments.length,
      },
      thresholds: {
        defaultFreshnessWindowDaysBySourceKind:
          DEFAULT_FRESHNESS_WINDOW_DAYS_BY_SOURCE_KIND,
        recordLimits: {
          referenceRecords: MAX_CORPUS_FRESHNESS_REFERENCE_RECORDS,
          trends: MAX_CORPUS_FRESHNESS_TREND_RECORDS,
        },
        sourcePreviewStaleAfterDays,
      },
    };
  }

  private readFreshnessTrends(
    options: TrendCorpusFreshnessHealthOptions,
  ): Promise<TrendHealthDoc[]> {
    const readTrends = async (): Promise<TrendHealthDoc[]> =>
      // tenant-scope-ignore: buildFreshnessTrendWhere excludes deleted rows and limits non-admin reads to the current organization plus the public corpus; platform admins inspect all organizations
      (await this.prisma.trend.findMany({
        orderBy: [{ platform: 'asc' }, { updatedAt: 'asc' }],
        select: {
          createdAt: true,
          data: true,
          expiresAt: true,
          isCurrent: true,
          id: true,
          platform: true,
          updatedAt: true,
        },
        take: MAX_CORPUS_FRESHNESS_TREND_RECORDS,
        where: this.buildFreshnessTrendWhere(options),
      })) as TrendHealthDoc[];

    // Platform admins inspect every organization's trend corpus.
    return options.isPlatformAdmin
      ? crossOrgUnsafe(async () => await readTrends())
      : readTrends();
  }

  /**
   * Trend rows are organization-scoped or global. Platform admins receive the
   * cross-organization pipeline view; other callers receive their organization
   * plus the global baseline.
   */
  private buildFreshnessTrendWhere(
    options: TrendCorpusFreshnessHealthOptions,
  ): Prisma.TrendWhereInput {
    const where: Prisma.TrendWhereInput = {
      // In AND: the tenant scope below owns the top-level OR.
      ...(isYoutubeHiddenFrom()
        ? { AND: [hiddenYoutubePerformanceWhere()] }
        : {}),
      ...(options.platform ? { platform: options.platform } : {}),
      isDeleted: false,
    };

    if (options.isPlatformAdmin) {
      return where;
    }

    return { ...where, ...platformOrTenantScope(options.organizationId) };
  }

  private buildFreshnessSegments(
    referenceDocs: ReferenceHealthDoc[],
    now: Date,
  ): TrendCorpusFreshnessSegment[] {
    const bySegment = new Map<string, FreshnessSegmentAccumulator>();

    for (const doc of referenceDocs) {
      const data = this.asRecord(doc.data) as ReferenceHealthData;
      const classification = this.resolveSourceClassification(
        data.sourceClassification,
        {
          capturedAt: data.firstSeenAt,
          platform:
            this.readString(doc.platform) ?? this.readString(data.platform),
          sourceAuthor: data.authorHandle,
          sourceTimestamp: data.publishedAt ?? data.lastSeenAt,
          sourceTopic: data.matchedTrendTopics?.[0],
        },
      );
      const platform =
        this.readString(doc.platform) ??
        this.readString(data.platform) ??
        'unknown';
      const sourceKind =
        classification?.sourceKind ?? 'public_platform_reference';
      const intendedUse =
        classification?.intendedUse ?? 'organic_trend_discovery';
      const provider = classification?.sourceLabel ?? platform;
      const freshnessWindowDays =
        classification?.freshnessWindowDays ??
        DEFAULT_FRESHNESS_WINDOW_DAYS_BY_SOURCE_KIND[sourceKind];
      const segmentId = [
        'reference-corpus',
        sourceKind,
        intendedUse,
        platform,
        provider,
      ].join(':');
      const seenAt =
        this.readDate(doc.lastSeenAt) ??
        this.readDate(data.lastSeenAt) ??
        this.readDate(doc.createdAt) ??
        now;
      const stale = this.calculateAgeDays(now, seenAt) > freshnessWindowDays;
      const accumulator = bySegment.get(segmentId) ?? {
        freshnessWindowDays,
        intendedUse,
        platform,
        provider,
        referenceCount: 0,
        sourceKind,
        staleReferenceCount: 0,
      };

      accumulator.referenceCount += 1;
      accumulator.staleReferenceCount += stale ? 1 : 0;
      accumulator.latestSeenAt =
        accumulator.latestSeenAt == null || seenAt > accumulator.latestSeenAt
          ? seenAt
          : accumulator.latestSeenAt;
      accumulator.oldestSeenAt =
        accumulator.oldestSeenAt == null || seenAt < accumulator.oldestSeenAt
          ? seenAt
          : accumulator.oldestSeenAt;
      bySegment.set(segmentId, accumulator);
    }

    return Array.from(bySegment.entries())
      .map(([id, segment]) => ({
        freshnessWindowDays: segment.freshnessWindowDays,
        id,
        intendedUse: segment.intendedUse,
        latestSeenAt: segment.latestSeenAt?.toISOString(),
        oldestSeenAt: segment.oldestSeenAt?.toISOString(),
        platform: segment.platform,
        provider: segment.provider,
        referenceCount: segment.referenceCount,
        sourceKind: segment.sourceKind,
        staleReferenceCount: segment.staleReferenceCount,
        status: this.resolveSegmentStatus(
          segment.referenceCount,
          segment.staleReferenceCount,
        ),
      }))
      .sort((left, right) => left.id.localeCompare(right.id));
  }

  private buildProviderFailures(
    trendDocs: TrendHealthDoc[],
    now: Date,
    sourcePreviewStaleAfterDays: number,
  ): TrendProviderFailureSummary[] {
    const failures = new Map<string, ProviderFailureAccumulator>();

    for (const doc of trendDocs) {
      if (!this.isCurrentTrend(doc, now)) {
        continue;
      }

      const data = this.asRecord(doc.data);
      const metadata = this.asRecord(data.metadata);
      if (metadata.prelaunchCorpus === true) {
        continue;
      }

      const sourcePreviewState = this.readString(metadata.sourcePreviewState);
      const cachedAt = this.readDate(metadata.sourcePreviewCachedAt);
      const observedAt =
        cachedAt ??
        this.readDate(doc.updatedAt) ??
        this.readDate(doc.createdAt);
      const platform =
        this.readString(doc.platform) ??
        this.readString(data.platform) ??
        'unknown';
      const provider =
        this.readString(metadata.source) ??
        this.readString(metadata.sourceProvider) ??
        platform;

      if (sourcePreviewState === 'empty') {
        this.recordProviderFailure(failures, {
          message:
            'The trend source preview produced no usable source references.',
          observedAt,
          platform,
          provider,
          reason: 'empty_source_preview',
          retryAction: `Refresh ${platform} trends and inspect provider fetch logs.`,
          severity: 'error',
        });
        continue;
      }

      if (sourcePreviewState === 'fallback') {
        this.recordProviderFailure(failures, {
          message:
            'The trend source preview is using fallback references instead of live provider data.',
          observedAt,
          platform,
          provider,
          reason: 'fallback_source_preview',
          retryAction: `Refresh ${platform} trends and verify provider credentials or rate limits.`,
          severity: 'warning',
        });
      }

      if (
        cachedAt &&
        this.calculateAgeDays(now, cachedAt) > sourcePreviewStaleAfterDays
      ) {
        this.recordProviderFailure(failures, {
          message:
            'The cached trend source preview is older than the freshness threshold.',
          observedAt: cachedAt,
          platform,
          provider,
          reason: 'stale_source_preview',
          retryAction: `Run source-preview precompute or refresh ${platform} trends.`,
          severity: 'warning',
        });
      }
    }

    return Array.from(failures.values())
      .map((failure) => ({
        affectedTrendCount: failure.affectedTrendCount,
        latestObservedAt: failure.latestObservedAt?.toISOString(),
        message: failure.message,
        platform: failure.platform,
        provider: failure.provider,
        reason: failure.reason,
        retryAction: failure.retryAction,
        severity: failure.severity,
      }))
      .sort((left, right) =>
        `${left.platform}:${left.provider}:${left.reason}`.localeCompare(
          `${right.platform}:${right.provider}:${right.reason}`,
        ),
      );
  }

  private recordProviderFailure(
    failures: Map<string, ProviderFailureAccumulator>,
    input: {
      message: string;
      observedAt?: Date;
      platform: string;
      provider: string;
      reason: TrendProviderFailureSummary['reason'];
      retryAction: string;
      severity: TrendProviderFailureSummary['severity'];
    },
  ): void {
    const key = [input.platform, input.provider, input.reason].join(':');
    const existing = failures.get(key) ?? {
      affectedTrendCount: 0,
      message: input.message,
      platform: input.platform,
      provider: input.provider,
      reason: input.reason,
      retryAction: input.retryAction,
      severity: input.severity,
    };

    existing.affectedTrendCount += 1;
    existing.latestObservedAt =
      input.observedAt != null &&
      (existing.latestObservedAt == null ||
        input.observedAt > existing.latestObservedAt)
        ? input.observedAt
        : existing.latestObservedAt;
    failures.set(key, existing);
  }

  private resolveSegmentStatus(
    referenceCount: number,
    staleReferenceCount: number,
  ): TrendCorpusFreshnessStatus {
    if (referenceCount === 0) {
      return 'empty';
    }

    if (staleReferenceCount === 0) {
      return 'healthy';
    }

    return staleReferenceCount === referenceCount ? 'stale' : 'degraded';
  }

  private resolveCorpusFreshnessStatus(
    referenceCount: number,
    segments: TrendCorpusFreshnessSegment[],
    providerFailures: TrendProviderFailureSummary[],
  ): TrendCorpusFreshnessStatus {
    if (referenceCount === 0) {
      return 'empty';
    }

    if (
      providerFailures.some((failure) => failure.severity === 'error') ||
      segments.some((segment) => segment.status === 'stale')
    ) {
      return 'stale';
    }

    if (
      providerFailures.length > 0 ||
      segments.some((segment) => segment.status === 'degraded')
    ) {
      return 'degraded';
    }

    return 'healthy';
  }

  private resolveSourceClassification(
    value: unknown,
    defaults: {
      capturedAt?: Date | string;
      platform?: string;
      sourceAuthor?: string;
      sourceTimestamp?: Date | string;
      sourceTopic?: string;
    } = {},
  ): TrendSourceClassification | undefined {
    return normalizeTrendSourceClassification({
      ...defaults,
      value,
    });
  }

  private isCurrentTrend(doc: TrendHealthDoc, now: Date): boolean {
    const expiresAt = this.readDate(doc.expiresAt);
    return doc.isCurrent && (!expiresAt || expiresAt > now);
  }

  private calculateAgeDays(now: Date, date: Date): number {
    return (now.getTime() - date.getTime()) / (24 * 60 * 60 * 1000);
  }

  private asRecord(value: unknown): Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private readDate(value: unknown): Date | undefined {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return value;
    }

    if (typeof value !== 'string' || value.length === 0) {
      return undefined;
    }

    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }

  private readString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
      ? value
      : undefined;
  }
}
