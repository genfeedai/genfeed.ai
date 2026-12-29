import {
  assertPlatformAvailable,
  hiddenYoutubeWhere,
  isYoutubeHiddenFrom,
} from '@api/action-origin/youtube-app-only.policy';
import {
  analyticsAccountPeriodSeriesSql,
  analyticsAccountTopPostsSql,
  analyticsPostPeriodSql,
} from '@api/endpoints/analytics/analytics-period-sql';
import { assertAnalyticsBrandInScope } from '@api/endpoints/analytics/analytics-tenant-scope';
import type { AccountAnalyticsQueryDto } from '@api/endpoints/analytics/dto/account-analytics-query.dto';
import { DateRangeUtil } from '@api/helpers/utils/date-range/date-range.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  AnalyticsMetric,
  AnalyticsMetricAvailability,
  fromPrismaCredentialPlatform,
  Platform,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import {
  classifyAccountEvaluation,
  isFleetEvaluationMetric,
  periodMetricGain,
} from '@genfeedai/contracts/analytics';
import { getSettingsLandingPath } from '@genfeedai/contracts/constants';
import type {
  IAccountAnalytics,
  IAccountAnalyticsDetail,
  IAccountAnalyticsList,
  IAccountAnalyticsSeriesPoint,
  IAccountMetricValue,
  IFleetEvaluationPolicy,
  ITopContent,
} from '@genfeedai/contracts/interfaces';
import { Prisma, toPrismaJson } from '@genfeedai/prisma';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { brandLimitSql } from '@libs/prisma/brand-limit.sql';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

type PeriodRow = {
  comments: number | null;
  credentialId: string;
  likes: number | null;
  lifetimeViews?: number | null;
  lifetimeLikes?: number | null;
  posts: number;
  prevComments: number | null;
  prevLikes: number | null;
  prevSaves: number | null;
  prevShares: number | null;
  prevViews: number | null;
  saves: number | null;
  shares: number | null;
  views: number | null;
};

type SnapshotRow = {
  credentialId: string;
  date: Date;
  followers: number | null;
  subscribers: number | null;
};

type SeriesRow = {
  comments: number | null;
  day: string;
  likes: number | null;
  saves: number | null;
  shares: number | null;
  views: number | null;
};

type TopPostRow = {
  comments: number | null;
  description: string | null;
  engagement_rate: number | null;
  likes: number | null;
  platform: string | null;
  post_id: string;
  publish_date: Date | null;
  shares: number | null;
  title: string | null;
  url: string | null;
  views: number | null;
  impressions: number | null;
};

const DEFAULT_POLICY_VERSION = 1;

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'bigint') {
    return Number(value);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

@Traced()
@Injectable()
export class AccountAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  public async assertBrandInScope(
    brandId: string | undefined,
    organizationId: string | undefined,
  ): Promise<void> {
    await assertAnalyticsBrandInScope(
      async (where) => {
        // tenant-scope-ignore: assertAnalyticsBrandInScope always sets id and isDeleted
        return this.prisma.brand.findFirst({ select: { id: true }, where });
      },
      brandId,
      organizationId,
    );
  }

  public async listAccounts(
    organizationId: string,
    query: AccountAnalyticsQueryDto,
  ): Promise<IAccountAnalyticsList> {
    const accounts = await this.loadAccounts(organizationId, query);
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const start = (page - 1) * limit;
    return {
      accounts: accounts.slice(start, start + limit),
      audienceTotal: accounts.reduce<number | null>((total, account) => {
        const value =
          account.metrics.find(
            (item) => item.metric === AnalyticsMetric.FOLLOWERS,
          )?.lifetime ??
          account.metrics.find(
            (item) => item.metric === AnalyticsMetric.SUBSCRIBERS,
          )?.lifetime;
        return value == null ? total : (total ?? 0) + value;
      }, null),
      limit,
      page,
      total: accounts.length,
      totalPages: Math.max(1, Math.ceil(accounts.length / limit)),
      unattributedPostCount: await this.countUnattributed(
        organizationId,
        query.brandId,
      ),
    };
  }

  public async topAccounts(
    organizationId: string,
    query: AccountAnalyticsQueryDto,
  ): Promise<IAccountAnalytics[]> {
    const metric = query.metric ?? AnalyticsMetric.VIEWS;
    const accounts = (await this.loadAccounts(organizationId, query)).filter(
      (account) =>
        account.metrics.some(
          (item) =>
            item.metric === metric &&
            item.availability === AnalyticsMetricAvailability.OBSERVED &&
            item.change !== null,
        ),
    );
    return accounts.slice(0, query.limit ?? 5);
  }

  public async getAccount(
    organizationId: string,
    credentialId: string,
    query: AccountAnalyticsQueryDto,
  ): Promise<IAccountAnalyticsDetail | null> {
    await this.assertCredentialAvailable(organizationId, credentialId);
    const accounts = await this.loadAccounts(organizationId, {
      ...query,
      search: undefined,
      status: 'all',
    });
    const account = accounts.find(
      (item) => item.identity.credentialId === credentialId,
    );
    if (!account) {
      return null;
    }

    const { startDate, endDate } = DateRangeUtil.parseDateRange(
      query.startDate,
      query.endDate,
    );
    const [series, topPosts] = await Promise.all([
      this.loadSeries(organizationId, credentialId, startDate, endDate),
      this.loadTopPosts(organizationId, credentialId, startDate, endDate),
    ]);

    return {
      ...account,
      growth: account.metrics.filter((metric) =>
        [AnalyticsMetric.FOLLOWERS, AnalyticsMetric.SUBSCRIBERS].includes(
          metric.metric,
        ),
      ),
      series,
      topPosts,
    };
  }

  public async getPolicy(
    organizationId: string,
    brandId?: string,
  ): Promise<IFleetEvaluationPolicy | null> {
    const settings = await this.prisma.organizationSetting.findFirst({
      select: { fleetEvaluationPolicy: true },
      where: { organizationId },
    });
    return this.readPolicy(settings?.fleetEvaluationPolicy, brandId);
  }

  public async savePolicy(
    organizationId: string,
    policy: IFleetEvaluationPolicy,
    brandId?: string,
  ): Promise<IFleetEvaluationPolicy> {
    if (policy.watchMin > policy.healthyMin) {
      throw new BadRequestException(
        'watchMin must be less than or equal to healthyMin',
      );
    }
    if (!isFleetEvaluationMetric(policy.metric)) {
      throw new BadRequestException('Unsupported fleet evaluation metric');
    }

    const existing = await this.prisma.organizationSetting.findFirst({
      where: { organizationId },
      select: { fleetEvaluationPolicy: true, id: true },
    });
    const current = this.readPolicy(existing?.fleetEvaluationPolicy) ?? {
      ...policy,
      version: DEFAULT_POLICY_VERSION,
    };
    const next: IFleetEvaluationPolicy = brandId
      ? {
          ...current,
          brandOverrides: {
            ...(current.brandOverrides ?? {}),
            [brandId]: policy,
          },
          version: current.version + 1,
        }
      : { ...policy, version: current.version + 1 };

    if (existing) {
      await this.prisma.organizationSetting.update({
        data: {
          fleetEvaluationPolicy: toPrismaJson(next),
        },
        where: { id: existing.id, organizationId },
      });
    } else {
      await this.prisma.organizationSetting.create({
        data: {
          fleetEvaluationPolicy: toPrismaJson(next),
          organizationId,
        },
      });
    }

    return this.readPolicy(next, brandId) ?? next;
  }

  /** Refuses an outside caller the analytics of a YouTube account by id. */
  private async assertCredentialAvailable(
    organizationId: string,
    credentialId: string,
  ): Promise<void> {
    if (!isYoutubeHiddenFrom()) {
      return;
    }
    const credential = await this.prisma.credential.findFirst({
      select: { platform: true },
      where: scopedWhere(organizationId, { id: credentialId }),
    });
    assertPlatformAvailable(credential?.platform);
  }

  private loadCredentials(
    organizationId: string,
    query: AccountAnalyticsQueryDto,
  ) {
    assertPlatformAvailable(query.platform);
    if (query.platform && !toPrismaCredentialPlatform(query.platform)) {
      return Promise.resolve([]);
    }
    return this.prisma.credential.findMany({
      select: {
        brand: { select: { label: true } },
        brandId: true,
        createdAt: true,
        externalAvatar: true,
        externalHandle: true,
        externalId: true,
        externalName: true,
        id: true,
        isConnected: true,
        label: true,
        platform: true,
      },
      where: scopedWhere(organizationId, {
        ...(query.brandId ? { brandId: query.brandId } : {}),
        ...(query.platform
          ? { platform: toPrismaCredentialPlatform(query.platform) }
          : hiddenYoutubeWhere('YOUTUBE')),
        ...(query.status !== 'all' && query.status !== 'disconnected'
          ? { isConnected: true }
          : {}),
        ...(query.status === 'disconnected' ? { isConnected: false } : {}),
        externalId: { not: null },
      }),
    });
  }

  private async loadAccounts(
    organizationId: string,
    query: AccountAnalyticsQueryDto,
  ): Promise<IAccountAnalytics[]> {
    const { startDate, endDate } = DateRangeUtil.parseDateRange(
      query.startDate,
      query.endDate,
    );
    const credentials = await this.loadCredentials(organizationId, query);

    const credentialIds = credentials.map((row) => row.id);
    const [periodRows, startSnapshots, endSnapshots, publishedSummary, policy] =
      await Promise.all([
        this.loadPeriodRows(organizationId, credentialIds, startDate, endDate),
        this.loadSnapshots(organizationId, credentialIds, startDate, 'start'),
        this.loadSnapshots(organizationId, credentialIds, endDate, 'end'),
        this.loadPublishedSummary(
          organizationId,
          credentialIds,
          startDate,
          endDate,
        ),
        this.getPolicy(organizationId, query.brandId),
      ]);

    const periodByCredential = new Map(
      periodRows.map((row) => [row.credentialId, row]),
    );
    const startByCredential = new Map(
      startSnapshots.map((row) => [row.credentialId, row]),
    );
    const endByCredential = new Map(
      endSnapshots.map((row) => [row.credentialId, row]),
    );

    const search = query.search?.trim().toLowerCase();
    const metric = query.metric ?? AnalyticsMetric.VIEWS;
    const direction = query.direction === 'asc' ? 1 : -1;
    const now = Date.now();

    const accounts = credentials
      .map((credential) => {
        const identity = this.toIdentity(credential);
        if (
          search &&
          ![
            identity.label,
            identity.externalHandle,
            identity.externalName,
            identity.brandLabel,
          ]
            .join(' ')
            .toLowerCase()
            .includes(search)
        ) {
          return null;
        }

        const period = periodByCredential.get(credential.id);
        const summary = publishedSummary.get(credential.id);
        const metrics = this.metricsFor(
          period,
          startByCredential.get(credential.id),
          endByCredential.get(credential.id),
          summary?.publishedPosts ?? 0,
        );
        const coveredPosts = toFiniteNumber(period?.posts) ?? 0;
        const publishedPosts = summary?.publishedPosts ?? 0;
        const coverage =
          publishedPosts > 0 ? Math.min(coveredPosts / publishedPosts, 1) : 0;
        const firstPublishedAt = summary?.firstPublishedAt ?? null;
        const ageDays = firstPublishedAt
          ? Math.floor((now - firstPublishedAt.getTime()) / 86_400_000)
          : Math.floor((now - credential.createdAt.getTime()) / 86_400_000);
        const evaluationMetric = metrics.find(
          (item) => item.metric === policy?.metric,
        );
        const endSnapshot = endByCredential.get(credential.id);
        const freshnessHours = endSnapshot
          ? (now - endSnapshot.date.getTime()) / 3_600_000
          : null;
        const evaluation = classifyAccountEvaluation({
          accountAgeDays: ageDays,
          coverage,
          freshnessHours,
          metricAvailability:
            evaluationMetric?.availability ??
            AnalyticsMetricAvailability.UNAVAILABLE,
          metricValue:
            evaluationMetric?.change ?? evaluationMetric?.lifetime ?? null,
          policy,
          publishedPosts,
        });

        const account: IAccountAnalytics = {
          coverage,
          evaluation,
          freshnessHours,
          identity: {
            ...identity,
            firstPublishedAt: firstPublishedAt?.toISOString() ?? null,
          },
          metrics,
          publishedPosts,
        };
        return account;
      })
      .filter((account): account is IAccountAnalytics => account !== null)
      .filter((account) =>
        query.evaluationState
          ? account.evaluation?.state === query.evaluationState
          : true,
      )
      .sort((left, right) => {
        const leftValue = this.sortValue(left, metric);
        const rightValue = this.sortValue(right, metric);
        if (leftValue === null && rightValue === null) {
          return left.identity.credentialId.localeCompare(
            right.identity.credentialId,
          );
        }
        if (leftValue === null) {
          return 1;
        }
        if (rightValue === null) {
          return -1;
        }
        if (leftValue === rightValue) {
          return left.identity.credentialId.localeCompare(
            right.identity.credentialId,
          );
        }
        return (leftValue - rightValue) * direction;
      });

    return accounts;
  }

  private sortValue(
    account: IAccountAnalytics,
    metric: AnalyticsMetric,
  ): number | null {
    const match = account.metrics.find((item) => item.metric === metric);
    if (!match || match.availability !== AnalyticsMetricAvailability.OBSERVED) {
      return null;
    }
    return match.change ?? match.lifetime;
  }

  private toIdentity(credential: {
    brand?: { label: string } | null;
    brandId: string | null;
    createdAt: Date;
    externalAvatar: string | null;
    externalHandle: string | null;
    externalId: string | null;
    externalName: string | null;
    id: string;
    isConnected: boolean;
    label: string | null;
    platform: string;
  }): IAccountAnalytics['identity'] {
    const platform =
      fromPrismaCredentialPlatform(
        credential.platform as Parameters<
          typeof fromPrismaCredentialPlatform
        >[0],
      ) ?? (credential.platform.toLowerCase() as Platform);

    return {
      brandId: credential.brandId ?? '',
      brandLabel: credential.brand?.label ?? '',
      connectedAt: credential.createdAt.toISOString(),
      credentialId: credential.id,
      externalAvatar: credential.externalAvatar,
      externalHandle: credential.externalHandle,
      externalId: credential.externalId,
      externalName: credential.externalName,
      firstPublishedAt: null,
      firstTrackedAt: credential.createdAt.toISOString(),
      isConnected: credential.isConnected,
      label: credential.label,
      manageHref: getSettingsLandingPath('brand/accounts'),
      platform,
    };
  }

  private metricsFor(
    period: PeriodRow | undefined,
    startSnapshot: SnapshotRow | undefined,
    endSnapshot: SnapshotRow | undefined,
    publishedPosts = toFiniteNumber(period?.posts) ?? 0,
  ): IAccountMetricValue[] {
    const viewsEnd = toFiniteNumber(period?.views);
    const likesEnd = toFiniteNumber(period?.likes);
    const followersEnd = toFiniteNumber(endSnapshot?.followers);
    const subscribersEnd = toFiniteNumber(endSnapshot?.subscribers);
    const views = periodMetricGain({
      endValue: viewsEnd,
      startValue: toFiniteNumber(period?.prevViews),
    });
    const likes = periodMetricGain({
      endValue: likesEnd,
      startValue: toFiniteNumber(period?.prevLikes),
    });
    const followers = periodMetricGain({
      endValue: followersEnd,
      startValue: toFiniteNumber(startSnapshot?.followers),
    });
    const subscribers = periodMetricGain({
      endValue: subscribersEnd,
      startValue: toFiniteNumber(startSnapshot?.subscribers),
    });

    return [
      this.toMetric(
        AnalyticsMetric.VIEWS,
        views,
        toFiniteNumber(period?.lifetimeViews) ?? viewsEnd,
      ),
      this.toMetric(
        AnalyticsMetric.LIKES,
        likes,
        toFiniteNumber(period?.lifetimeLikes) ?? likesEnd,
      ),
      this.toMetric(AnalyticsMetric.FOLLOWERS, followers, followersEnd),
      this.toMetric(AnalyticsMetric.SUBSCRIBERS, subscribers, subscribersEnd),
      {
        availability: AnalyticsMetricAvailability.OBSERVED,
        change: publishedPosts,
        lifetime: null,
        metric: AnalyticsMetric.POSTS,
      },
    ];
  }

  private toMetric(
    metric: AnalyticsMetric,
    result: ReturnType<typeof periodMetricGain>,
    lifetimeValue: number | null = result.value,
  ): IAccountMetricValue {
    return {
      availability: result.availability,
      change: result.value,
      lifetime:
        result.availability === AnalyticsMetricAvailability.OBSERVED
          ? lifetimeValue
          : null,
      metric,
    };
  }

  private async loadPeriodRows(
    organizationId: string,
    credentialIds: string[],
    startDate: Date,
    endDate: Date,
  ): Promise<PeriodRow[]> {
    if (credentialIds.length === 0) {
      return [];
    }

    return runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<PeriodRow[]>(Prisma.sql`
      ${analyticsPostPeriodSql({
        startDate,
        endDate,
        orgFilter: Prisma.sql`AND "organizationId" = ${organizationId}`,
        brandFilter: Prisma.sql`AND EXISTS (SELECT 1 FROM posts p WHERE p.id = "post_analytics"."postId" AND p."organizationId" = ${organizationId} AND p."isDeleted" = false AND p."credentialId" IN (${Prisma.join(credentialIds)}))`,
      })}
      SELECT p."credentialId", COUNT(DISTINCT g."postId") FILTER (WHERE p."publishedAt" >= ${startDate} AND p."publishedAt" <= ${endDate}) AS posts,
        SUM(latest."totalViews") AS "lifetimeViews", SUM(latest."totalLikes") AS "lifetimeLikes",
        SUM(g."totalViews") AS views, 0 AS "prevViews",
        SUM(g."totalLikes") AS likes, 0 AS "prevLikes",
        SUM(g."totalComments") AS comments, 0 AS "prevComments",
        SUM(g."totalShares") AS shares, 0 AS "prevShares",
        SUM(g."totalSaves") AS saves, 0 AS "prevSaves"
      FROM post_gains g INNER JOIN posts p ON p.id = g."postId"
      INNER JOIN (SELECT DISTINCT ON ("postId", platform) "postId", platform, "totalViews", "totalLikes"
        FROM history ORDER BY "postId", platform, "date" DESC) latest
        ON latest."postId" = g."postId" AND latest.platform = g.platform
      WHERE p."organizationId" = ${organizationId} AND p."isDeleted" = false
        AND p."credentialId" IN (${Prisma.join(credentialIds)})
      GROUP BY p."credentialId"
    `),
    );
  }

  private async loadSnapshots(
    organizationId: string,
    credentialIds: string[],
    boundary: Date,
    side: 'start' | 'end',
  ): Promise<SnapshotRow[]> {
    if (credentialIds.length === 0) {
      return [];
    }

    return runHandledRawSql(
      'brand-filtered',
      () => this.prisma.$queryRaw<SnapshotRow[]>`
      SELECT DISTINCT ON ("credentialId")
        "credentialId",
        "date",
        followers,
        subscribers
      FROM "account_analytics_snapshots"
      WHERE "organizationId" = ${organizationId}
        AND "isDeleted" = false
        ${brandLimitSql('"brandId"')}
        AND "credentialId" IN (${Prisma.join(credentialIds)})
        AND "date" ${side === 'start' ? Prisma.sql`< ${boundary}` : Prisma.sql`<= ${boundary}`}
      ORDER BY "credentialId", "date" DESC
    `,
    );
  }

  private async loadSeries(
    organizationId: string,
    credentialId: string,
    startDate: Date,
    endDate: Date,
  ): Promise<IAccountAnalyticsSeriesPoint[]> {
    const rows = await runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<SeriesRow[]>(
        analyticsAccountPeriodSeriesSql({
          credentialId,
          endDate,
          organizationId,
          startDate,
        }),
      ),
    );

    return rows.map((row) => {
      const views = periodMetricGain({
        endValue: toFiniteNumber(row.views),
        startValue: null,
      });
      const likes = periodMetricGain({
        endValue: toFiniteNumber(row.likes),
        startValue: null,
      });
      const comments = toFiniteNumber(row.comments);
      return {
        date: row.day,
        metrics: [
          this.toMetric(AnalyticsMetric.VIEWS, views),
          this.toMetric(AnalyticsMetric.LIKES, likes),
          {
            availability:
              comments === null
                ? AnalyticsMetricAvailability.UNAVAILABLE
                : AnalyticsMetricAvailability.OBSERVED,
            change: comments,
            lifetime: comments,
            metric: AnalyticsMetric.COMMENTS,
          },
        ],
      };
    });
  }

  private async loadTopPosts(
    organizationId: string,
    credentialId: string,
    startDate: Date,
    endDate: Date,
  ): Promise<ITopContent[]> {
    const rows = await runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<TopPostRow[]>(
        analyticsAccountTopPostsSql({
          credentialId,
          endDate,
          limit: 10,
          organizationId,
          startDate,
        }),
      ),
    );

    return rows.map((row) => ({
      comments: toFiniteNumber(row.comments) ?? 0,
      description: row.description ?? '',
      engagementRate: toFiniteNumber(row.engagement_rate) ?? 0,
      ingredientId: row.post_id,
      likes: toFiniteNumber(row.likes) ?? 0,
      platform: row.platform ?? '',
      postId: row.post_id,
      publishDate: row.publish_date ?? endDate,
      shares: toFiniteNumber(row.shares) ?? 0,
      title: row.title ?? '',
      url: row.url ?? undefined,
      views: toFiniteNumber(row.views) ?? 0,
      viewsAvailability: row.views == null ? 'unavailable' : 'observed',
      impressions: toFiniteNumber(row.impressions),
      measurementBasis: 'period-gain',
    }));
  }

  private async loadPublishedSummary(
    organizationId: string,
    credentialIds: string[],
    startDate: Date,
    endDate: Date,
  ): Promise<Map<string, { firstPublishedAt: Date; publishedPosts: number }>> {
    if (credentialIds.length === 0) {
      return new Map();
    }
    const [rows, lifecycle] = await Promise.all([
      this.prisma.post.groupBy({
        by: ['credentialId', 'externalId', 'platform'],
        _count: { _all: true },
        where: scopedWhere(organizationId, {
          credentialId: { in: credentialIds },
          publishedAt: { gte: startDate, lte: endDate },
        }),
      }),
      this.prisma.post.groupBy({
        by: ['credentialId'],
        _min: { publishedAt: true },
        where: scopedWhere(organizationId, {
          credentialId: { in: credentialIds },
          publishedAt: { lte: endDate },
        }),
      }),
    ]);
    const result = new Map<
      string,
      { firstPublishedAt: Date; publishedPosts: number }
    >();
    for (const row of lifecycle) {
      if (row.credentialId && row._min.publishedAt) {
        result.set(row.credentialId, {
          firstPublishedAt: row._min.publishedAt,
          publishedPosts: 0,
        });
      }
    }
    for (const row of rows) {
      const summary = row.credentialId
        ? result.get(row.credentialId)
        : undefined;
      if (summary)
        summary.publishedPosts += row.externalId ? 1 : row._count._all;
    }
    return result;
  }

  private async countUnattributed(
    organizationId: string,
    brandId?: string,
  ): Promise<number> {
    return this.prisma.post.count({
      where: scopedWhere(organizationId, {
        ...(brandId ? { brandId } : {}),
        credentialId: null,
        publishedAt: { not: null },
        // A post with no platform yet is not YouTube, so it stays counted.
        OR: [{ platform: null }, hiddenYoutubeWhere('youtube')],
      }),
    });
  }

  private readPolicy(
    value: unknown,
    brandId?: string,
  ): IFleetEvaluationPolicy | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    const record = value as IFleetEvaluationPolicy;
    if (typeof record.isEnabled !== 'boolean') {
      return null;
    }
    if (brandId && record.brandOverrides?.[brandId]) {
      return {
        ...record,
        ...record.brandOverrides[brandId],
      };
    }
    return record;
  }
}
