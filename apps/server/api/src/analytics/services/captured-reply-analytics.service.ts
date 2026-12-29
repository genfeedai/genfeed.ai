import {
  ANALYTICS_RETRY_DELAY_MS,
  type AnalyticsRetrySchedule,
  computeAnalyticsNextCollectAt,
  computeAnalyticsRetry,
} from '@api/analytics/analytics-next-collect-at';
import {
  mapDailyPostMetrics,
  mapTwitterPostMetrics,
  snapshotEngagementRate,
  type TwitterPostMetrics,
} from '@api/collections/posts/services/post-analytics-platform-metrics';
import { extensionPublicationCaptureAnalyticsAvailability } from '@api/collections/posts/services/post-publication-capture.util';
import type {
  ServerCapturedReplyAnalytics,
  ServerCapturedReplyRef,
} from '@api/server.dependencies';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  CredentialPlatform,
  TargetAnalyticsCollectionState,
} from '@genfeedai/contracts';
import type { AnalyticsCollectionFailure } from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const DUE_LIMIT = 500;
const SAVE_ATTEMPTS = 3;
const NEXT_COLLECT_PATH = ['extensionCapture', 'nextCollectAt'];

/** A captured reply to collect: a comment, with what names it on X. */
export interface CapturedReplyTarget {
  brandId: string;
  credentialId: string;
  externalId: string;
  id: string;
}

export interface CapturedReplyRecord {
  brandId: string | null;
  credentialId: string | null;
  externalId: string | null;
  id: string;
  organizationId: string;
  platform: string;
  source: 'extension';
  targetSettings: Prisma.JsonValue;
}

/**
 * The numbers of a reply the extension captured. The reply is a comment, so its
 * schedule sits with the capture in `metadata.extensionCapture`, on the same
 * age-based cadence as a post. X is the only network that reports them.
 */
@Traced()
@Injectable()
export class CapturedReplyAnalyticsService
  implements ServerCapturedReplyAnalytics
{
  constructor(private readonly prisma: PrismaService) {}

  /** A captured reply by its comment's id, in the shape of a captured post. */
  async find(
    scope: { brandId: string; organizationId: string },
    id: string,
  ): Promise<CapturedReplyRecord | null> {
    const row = await this.prisma.socialMessage.findFirst({
      select: {
        brandId: true,
        credentialId: true,
        externalMessageId: true,
        id: true,
        metadata: true,
        organizationId: true,
        platform: true,
      },
      where: scopedWhere(scope.organizationId, {
        brandId: scope.brandId,
        id,
        metadata: { equals: 1, path: ['extensionCapture', 'version'] },
      }),
    });
    if (!row) return null;
    const { externalMessageId, metadata, ...reply } = row;
    return {
      ...reply,
      externalId: externalMessageId,
      source: 'extension',
      targetSettings: metadata,
    };
  }

  /**
   * The replies due now, and pushes their next time ahead: a run that overlaps
   * this one must not pay for the same read again. With a reply's id: that one,
   * due or not, because someone asked for it.
   */
  async claimDue(
    organizationId: string,
    replyId?: string,
  ): Promise<CapturedReplyTarget[]> {
    const now = new Date();
    const rows = await this.prisma.socialMessage.findMany({
      orderBy: { id: 'asc' },
      select: {
        brandId: true,
        credentialId: true,
        externalMessageId: true,
        id: true,
        metadata: true,
        platform: true,
      },
      take: DUE_LIMIT,
      where: scopedWhere(organizationId, {
        AND: [
          { metadata: { equals: 1, path: ['extensionCapture', 'version'] } },
          replyId
            ? { id: replyId }
            : {
                OR: [
                  {
                    metadata: {
                      equals: Prisma.AnyNull,
                      path: NEXT_COLLECT_PATH,
                    },
                  },
                  {
                    metadata: {
                      lte: now.toISOString(),
                      path: NEXT_COLLECT_PATH,
                    },
                  },
                ],
              },
        ],
        credentialId: { not: null },
        externalMessageId: { not: null },
        platform: CredentialPlatform.TWITTER,
      }),
    });
    const claimed: CapturedReplyTarget[] = [];
    for (const row of rows) {
      const { brandId, credentialId, externalMessageId: externalId, id } = row;
      if (!brandId || !credentialId || !externalId) continue;
      const availability = extensionPublicationCaptureAnalyticsAvailability({
        credentialId,
        externalId,
        platform: row.platform,
        source: 'extension',
        targetSettings: row.metadata,
      });
      if (availability !== 'eligible') continue;
      const isClaimed = await this.saveSchedule(
        { brandId, id, organizationId },
        (capture) =>
          !replyId && readDate(capture.nextCollectAt) > now
            ? null
            : {
                nextCollectAt: new Date(
                  now.getTime() + ANALYTICS_RETRY_DELAY_MS,
                ).toISOString(),
              },
      );
      if (isClaimed) claimed.push({ brandId, credentialId, externalId, id });
    }
    return claimed;
  }

  /** Stores today's numbers, one row per reply and day. */
  async record(
    reply: ServerCapturedReplyRef & { credentialId: string },
    analytics: TwitterPostMetrics,
  ): Promise<void> {
    const collectedAt = new Date();
    const today = new Date(collectedAt);
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const before = await this.prisma.socialMessageAnalytics.findFirst({
      where: scopedWhere(reply.organizationId, {
        brandId: reply.brandId,
        date: yesterday,
        socialMessageId: reply.id,
      }),
    });
    const metrics = mapTwitterPostMetrics(analytics);
    const totals = {
      totalComments: metrics.totalComments,
      totalLikes: metrics.totalLikes,
      totalSaves: metrics.totalSaves ?? 0,
      totalShares: metrics.totalShares ?? 0,
      totalViews: metrics.totalViews,
    };
    const sample = {
      ...totals,
      credentialId: reply.credentialId,
      engagementRate: snapshotEngagementRate(metrics, 'TWITTER'),
      impressions: metrics.impressions,
      metricAvailability: mapDailyPostMetrics(metrics, reply.credentialId)
        .metricAvailability,
      totalCommentsIncrement:
        totals.totalComments - (before?.totalComments ?? 0),
      totalLikesIncrement: totals.totalLikes - (before?.totalLikes ?? 0),
      totalSavesIncrement: totals.totalSaves - (before?.totalSaves ?? 0),
      totalSharesIncrement: totals.totalShares - (before?.totalShares ?? 0),
      totalViewsIncrement: totals.totalViews - (before?.totalViews ?? 0),
    };
    await this.prisma.socialMessageAnalytics.upsert({
      create: {
        ...sample,
        brandId: reply.brandId,
        date: today,
        organizationId: reply.organizationId,
        platform: CredentialPlatform.TWITTER,
        socialMessageId: reply.id,
      },
      update: sample,
      where: scopedWhere(reply.organizationId, {
        socialMessageId_date: { date: today, socialMessageId: reply.id },
      }),
    });
    await this.saveSchedule(reply, (_capture, publishedAt) => ({
      collectionState: TargetAnalyticsCollectionState.READY,
      failureCount: 0,
      nextCollectAt: computeAnalyticsNextCollectAt(
        collectedAt,
        publishedAt,
      ).toISOString(),
    }));
  }

  /** Plans the next try like a failed post; the last numbers stay. */
  async recordFailure(
    reply: ServerCapturedReplyRef,
    failure: AnalyticsCollectionFailure,
  ): Promise<void> {
    const failedAt = new Date();
    await this.saveSchedule(reply, (capture) => {
      const current: AnalyticsRetrySchedule = {
        analyticsFailureCount:
          typeof capture.failureCount === 'number' ? capture.failureCount : 0,
        // The claim moved the stored time ahead; this try was due.
        analyticsNextCollectAt: failedAt,
      };
      const next = computeAnalyticsRetry(current, failedAt, failure);
      return {
        collectionState: TargetAnalyticsCollectionState.FAILED,
        failureCount: next.analyticsFailureCount,
        nextCollectAt: next.analyticsNextCollectAt.toISOString(),
      };
    });
  }

  /**
   * Changes the capture's schedule and keeps the rest of the metadata, which a
   * sync can write at the same moment: a changed row is read again.
   */
  private async saveSchedule(
    reply: ServerCapturedReplyRef,
    change: (
      capture: Record<string, unknown>,
      publishedAt: Date | null,
    ) => Prisma.JsonObject | null,
  ): Promise<boolean> {
    const where = { brandId: reply.brandId, id: reply.id };
    for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
      const row = await this.prisma.socialMessage.findFirst({
        select: { metadata: true, publishedAt: true, updatedAt: true },
        where: scopedWhere(reply.organizationId, where),
      });
      if (!row) return false;
      const metadata = readRecord(row.metadata);
      const capture = readRecord(metadata.extensionCapture);
      const changed = change(capture, row.publishedAt);
      if (!changed) return false;
      const { count } = await this.prisma.socialMessage.updateMany({
        data: {
          metadata: {
            ...metadata,
            extensionCapture: { ...capture, ...changed },
          } as Prisma.InputJsonObject,
        },
        where: scopedWhere(reply.organizationId, {
          ...where,
          updatedAt: row.updatedAt,
        }),
      });
      if (count > 0) return true;
    }
    return false;
  }
}

function readDate(value: unknown): Date {
  return new Date(typeof value === 'string' ? value : 0);
}
