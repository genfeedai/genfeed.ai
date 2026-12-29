import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { NewsletterSendStatus } from '@genfeedai/contracts/constants';
import type {
  INewsletterActivityItem,
  INewsletterAnalytics,
  INewsletterGrowthPoint,
  INewsletterLinkReport,
  INewsletterSendReport,
} from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { brandLimitSql } from '@libs/prisma/brand-limit.sql';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RANGE_DAYS = 30;
const MAX_RANGE_DAYS = 366;
const TOP_LINK_LIMIT = 10;
const ACTIVITY_LIMIT = 20;

interface SendAggregateRow {
  sendId: string;
  paidConversions: bigint;
  sent: bigint;
  delivered: bigint;
  uniqueOpens: bigint;
  totalOpens: bigint | null;
  uniqueClicks: bigint;
  totalClicks: bigint | null;
  bounced: bigint;
  complained: bigint;
  unsubscribed: bigint;
}

interface LinkAggregateRow {
  sendId: string;
  linkIndex: number;
  totalClicks: bigint;
  uniqueClicks: bigint;
}

interface SourceReport {
  source: string;
  ref: string | null;
  label: string | null;
  count: number;
  unsubscribed: number;
  net: number;
  paid: number;
  growth: INewsletterGrowthPoint[];
}

function toNumber(value: bigint | number | null | undefined): number {
  return value === null || value === undefined ? 0 : Number(value);
}

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function ratio(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 10_000) / 10_000 : 0;
}

/**
 * The Newsletter Analytics page (#9727). Every number is read from stored
 * rows: provider receipts on recipients, first-party clicks, and subscriber
 * timestamps. Nothing here returns an address; readers are counted, not named.
 */
@Traced()
@Injectable()
export class NewsletterAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brandAccess: BrandAccessService,
  ) {}

  async get(
    user: AuthenticatedUser,
    brandId: string,
    range: { from?: string; to?: string },
  ): Promise<
    INewsletterAnalytics & {
      sources: SourceReport[];
      totals: { netGrowth: number };
    }
  > {
    await this.brandAccess.assert(user, brandId);
    const orgId = user.organizationId;
    const to = range.to ? new Date(range.to) : new Date();
    const from = range.from
      ? new Date(range.from)
      : new Date(to.getTime() - DEFAULT_RANGE_DAYS * DAY_MS);
    if (from > to || to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) {
      throw new BadRequestException('Pick a range of at most one year.');
    }

    const sends = await this.prisma.newsletterSend.findMany({
      orderBy: { scheduledFor: 'desc' },
      select: {
        completedAt: true,
        id: true,
        links: true,
        newsletterId: true,
        recipientCount: true,
        scheduledFor: true,
        startedAt: true,
        status: true,
        subject: true,
      },
      where: scopedWhere(orgId, {
        brandId,
        scheduledFor: { gte: from, lte: to },
      }),
    });
    const sendIds = sends.map((send) => send.id);
    const [aggregates, linkRows, sources, audience, activity] =
      await Promise.all([
        this.aggregateSends(orgId, sendIds),
        this.aggregateLinks(orgId, sendIds),
        this.growthBySource(orgId, brandId, from, to),
        this.prisma.brandSubscriber.groupBy({
          _count: { _all: true },
          by: ['status'],
          where: scopedWhere(orgId, { brandId }),
        }),
        this.recentActivity(orgId, brandId, from, to),
      ]);

    const reports: INewsletterSendReport[] = sends.map((send) => {
      const row = aggregates.get(send.id);
      const delivered = toNumber(row?.delivered);
      const uniqueOpens = toNumber(row?.uniqueOpens);
      const uniqueClicks = toNumber(row?.uniqueClicks);
      return {
        bounced: toNumber(row?.bounced),
        completedAt: send.completedAt?.toISOString() ?? null,
        complained: toNumber(row?.complained),
        clickRate: ratio(uniqueClicks, delivered),
        delivered,
        openRate: ratio(uniqueOpens, delivered),
        id: send.id,
        newsletterId: send.newsletterId,
        paidConversions: toNumber(row?.paidConversions),
        recipientCount: send.recipientCount,
        scheduledFor: send.scheduledFor.toISOString(),
        sent: toNumber(row?.sent),
        startedAt: send.startedAt?.toISOString() ?? null,
        status: send.status as NewsletterSendStatus,
        subject: send.subject,
        totalClicks: toNumber(row?.totalClicks),
        totalOpens: toNumber(row?.totalOpens),
        uniqueClicks,
        uniqueOpens,
        unsubscribed: toNumber(row?.unsubscribed),
      };
    });

    const sendById = new Map(sends.map((send) => [send.id, send]));
    const topLinks: INewsletterLinkReport[] = linkRows
      .map((row) => {
        const send = sendById.get(row.sendId);
        const links = Array.isArray(send?.links) ? send.links : [];
        const url = links[row.linkIndex];
        return {
          index: row.linkIndex,
          sendId: row.sendId,
          subject: send?.subject ?? '',
          totalClicks: toNumber(row.totalClicks),
          uniqueClicks: toNumber(row.uniqueClicks),
          url: typeof url === 'string' ? url : '',
        };
      })
      .filter((link) => link.url)
      .slice(0, TOP_LINK_LIMIT);

    const sum = (pick: (report: INewsletterSendReport) => number) =>
      reports.reduce((total, report) => total + pick(report), 0);
    const delivered = sum((report) => report.delivered);
    const uniqueOpens = sum((report) => report.uniqueOpens);
    const uniqueClicks = sum((report) => report.uniqueClicks);
    const audienceCount = (status: string) =>
      audience.find((group) => group.status === status)?._count._all ?? 0;

    return {
      from: from.toISOString(),
      growth: this.growthSeries(from, to, sources),
      recentActivity: activity,
      sends: reports,
      sources,
      to: to.toISOString(),
      topLinks,
      totals: {
        netGrowth: sources.reduce((sum, row) => sum + row.net, 0),
        activeSubscribers: audienceCount('active'),
        bounced: sum((report) => report.bounced),
        clickRate: ratio(uniqueClicks, delivered),
        complained: sum((report) => report.complained),
        delivered,
        openRate: ratio(uniqueOpens, delivered),
        sends: reports.length,
        sent: sum((report) => report.sent),
        subscribers: audience.reduce(
          (total, group) => total + group._count._all,
          0,
        ),
        uniqueClicks,
        uniqueOpens,
        unsubscribed: sum((report) => report.unsubscribed),
      },
    };
  }

  private async aggregateSends(
    orgId: string,
    sendIds: string[],
  ): Promise<Map<string, SendAggregateRow>> {
    if (sendIds.length === 0) return new Map();
    // Credit the last first-party click before subscription, even if a newer
    // issue outside the report cohort wins. Count each paid reader once per send.
    // Scoped send ids and organization, matching brand on every acquisition, seven-day click window.
    const rows = await runHandledRawSql(
      'checked-records',
      () => this.prisma.$queryRaw<SendAggregateRow[]>`
      WITH last_click AS (
        SELECT DISTINCT ON (cs."payerUserId", cs."brandId", cs."createdAt") c."recipientId"
        FROM creator_subscriptions cs
        JOIN brand_subscribers b ON b."organizationId" = cs."organizationId" AND b."brandId" = cs."brandId"
          AND b."userId" = cs."payerUserId" AND NOT b."isDeleted"
        JOIN newsletter_send_recipients copy ON copy."subscriberId" = b.id
          AND copy."organizationId" = b."organizationId" AND NOT copy."isDeleted"
        JOIN newsletter_link_clicks c ON c."recipientId" = copy.id AND c."sendId" = copy."sendId"
          AND c."organizationId" = b."organizationId" AND NOT c."isDeleted"
        JOIN newsletter_sends s ON s.id = c."sendId" AND s."brandId" = b."brandId"
          AND s."organizationId" = b."organizationId" AND NOT s."isDeleted"
        WHERE cs."organizationId" = ${orgId} AND NOT cs."isDeleted"
          AND cs."brandId" IN (SELECT "brandId" FROM newsletter_sends WHERE "organizationId" = ${orgId}
            AND id IN (${Prisma.join(sendIds)}) AND NOT "isDeleted")
          AND c."occurredAt" BETWEEN cs."createdAt" - INTERVAL '7 days' AND cs."createdAt"
        ORDER BY cs."payerUserId", cs."brandId", cs."createdAt", c."occurredAt" DESC, c.id DESC
      )
      SELECT
        r."sendId",
        COUNT(*) FILTER (WHERE r."status" = 'sent') AS "sent",
        COUNT(r."deliveredAt") AS "delivered",
        COUNT(r."openedAt") AS "uniqueOpens",
        SUM(r."openCount") AS "totalOpens",
        COUNT(r."clickedAt") AS "uniqueClicks",
        SUM(GREATEST(r."clickCount", (r."clickedAt" IS NOT NULL)::int)) AS "totalClicks",
        COUNT(conversions."recipientId") AS "paidConversions",
        COUNT(r."bouncedAt") AS "bounced",
        COUNT(r."complainedAt") AS "complained",
        COUNT(r."unsubscribedAt") AS "unsubscribed"
      FROM "newsletter_send_recipients" AS r
      LEFT JOIN (SELECT DISTINCT "recipientId" FROM last_click) conversions ON conversions."recipientId" = r.id
      WHERE r."organizationId" = ${orgId}
        AND r."isDeleted" = false
        AND r."sendId" IN (${Prisma.join(sendIds)})
      GROUP BY r."sendId"
    `,
    );
    return new Map(rows.map((row) => [row.sendId, row]));
  }

  private aggregateLinks(
    orgId: string,
    sendIds: string[],
  ): Promise<LinkAggregateRow[]> {
    if (sendIds.length === 0) return Promise.resolve([]);
    return runHandledRawSql(
      'checked-records',
      () => this.prisma.$queryRaw<LinkAggregateRow[]>`
      SELECT
        c."sendId",
        c."linkIndex",
        COUNT(*) AS "totalClicks",
        COUNT(DISTINCT c."recipientId") AS "uniqueClicks"
      FROM "newsletter_link_clicks" AS c
      WHERE c."organizationId" = ${orgId}
        AND c."isDeleted" = false
        AND c."sendId" IN (${Prisma.join(sendIds)})
      GROUP BY c."sendId", c."linkIndex"
      ORDER BY "uniqueClicks" DESC, "totalClicks" DESC
      LIMIT ${TOP_LINK_LIMIT * 5}
    `,
    );
  }

  private async growthBySource(
    orgId: string,
    brandId: string,
    from: Date,
    to: Date,
  ): Promise<SourceReport[]> {
    // Public forms supply sourceRef. Only return references matched to this brand's own content.
    // The tenant and date range bound every group, including readers who only opted out.
    const rows = await runHandledRawSql(
      'brand-filtered',
      () => this.prisma.$queryRaw<
        {
          day: Date;
          source: string;
          ref: string | null;
          label: string | null;
          added: bigint;
          lost: bigint;
          paid: bigint;
        }[]
      >`
      SELECT date_trunc('day', event.at) AS day, b.source,
        COALESCE(n.id, a.id, p.id) AS ref, COALESCE(n.label, a.label, p.label) AS label,
        COUNT(*) FILTER (WHERE event.joined) AS added,
        COUNT(*) FILTER (WHERE NOT event.joined) AS lost,
        COUNT(*) FILTER (WHERE event.joined AND EXISTS (
          SELECT 1 FROM creator_subscriptions cs
          WHERE cs."organizationId" = b."organizationId" AND cs."brandId" = b."brandId"
            AND cs."payerUserId" = b."userId" AND NOT cs."isDeleted"
            AND cs."createdAt" BETWEEN b."confirmedAt" AND ${to}
        )) AS paid
      FROM brand_subscribers b
      CROSS JOIN LATERAL (VALUES (b."confirmedAt", true), (b."unsubscribedAt", false)) event(at, joined)
      LEFT JOIN newsletters n ON b.source = 'archive' AND n.id = b."sourceRef"
        AND n."organizationId" = b."organizationId" AND n."brandId" = b."brandId" AND NOT n."isDeleted"
      LEFT JOIN articles a ON b.source = 'article' AND a.id = b."sourceRef"
        AND a."organizationId" = b."organizationId" AND a."brandId" = b."brandId" AND NOT a."isDeleted"
      LEFT JOIN posts p ON b.source = 'post' AND p.id = b."sourceRef"
        AND p."organizationId" = b."organizationId" AND p."brandId" = b."brandId" AND NOT p."isDeleted"
      WHERE b."organizationId" = ${orgId} AND b."brandId" = ${brandId} AND NOT b."isDeleted"
        AND event.at BETWEEN ${from} AND ${to}
        ${brandLimitSql('b."brandId"')}
      GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3
    `,
    );
    const groups = new Map<string, SourceReport>();
    for (const { day, source, ref, label, added, lost, paid } of rows) {
      const key = `${source}/${ref ?? ''}`;
      const group: SourceReport = groups.get(key) ?? {
        source,
        ref,
        label,
        count: 0,
        unsubscribed: 0,
        net: 0,
        paid: 0,
        growth: [],
      };
      const subscribed = Number(added);
      const unsubscribed = Number(lost);
      const net = subscribed - unsubscribed;
      group.count += subscribed;
      group.unsubscribed += unsubscribed;
      group.net += net;
      group.paid += Number(paid);
      group.growth.push({ date: dayKey(day), subscribed, unsubscribed, net });
      groups.set(key, group);
    }
    return [...groups.values()].sort((a, b) => b.count - a.count);
  }

  private growthSeries(
    from: Date,
    to: Date,
    sources: SourceReport[],
  ): INewsletterGrowthPoint[] {
    const days = new Map<string, INewsletterGrowthPoint>();
    for (const source of sources) {
      for (const point of source.growth) {
        const day = days.get(point.date) ?? {
          date: point.date,
          subscribed: 0,
          unsubscribed: 0,
          net: 0,
        };
        day.subscribed += point.subscribed;
        day.unsubscribed += point.unsubscribed;
        day.net += point.net;
        days.set(point.date, day);
      }
    }
    const points: INewsletterGrowthPoint[] = [];
    const cursor = new Date(
      Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()),
    );
    while (cursor <= to) {
      const key = dayKey(cursor);
      points.push(
        days.get(key) ?? { date: key, subscribed: 0, unsubscribed: 0, net: 0 },
      );
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return points;
  }

  private async recentActivity(
    orgId: string,
    brandId: string,
    from: Date,
    to: Date,
  ): Promise<INewsletterActivityItem[]> {
    // Reader activity follows occurrence time, independent of the delivery cohort.
    const occurredInRange = { gte: from, lte: to };
    const sendScope = scopedWhere(orgId, { brandId });
    const [joined, left, opened, clicked, bounced] = await Promise.all([
      this.prisma.brandSubscriber.findMany({
        orderBy: { confirmedAt: 'desc' },
        select: { confirmedAt: true },
        take: ACTIVITY_LIMIT,
        where: scopedWhere(orgId, { brandId, confirmedAt: occurredInRange }),
      }),
      this.prisma.brandSubscriber.findMany({
        orderBy: { unsubscribedAt: 'desc' },
        select: { unsubscribedAt: true },
        take: ACTIVITY_LIMIT,
        where: scopedWhere(orgId, { brandId, unsubscribedAt: occurredInRange }),
      }),
      this.prisma.newsletterSendRecipient.findMany({
        orderBy: { openedAt: 'desc' },
        select: { openedAt: true, send: { select: { subject: true } } },
        take: ACTIVITY_LIMIT,
        where: scopedWhere(orgId, {
          openedAt: occurredInRange,
          send: sendScope,
        }),
      }),
      // Clicks have no Prisma relation to sends. Filter by brand before taking the latest clicks.
      // sql-risk-audit: ignore raw-sql-review -- Bound parameters scope both tables to one organization, restrict sends to one brand and clicks to at most 366 days, and return at most 20 timestamps and subjects.
      runHandledRawSql(
        'brand-filtered',
        () => this.prisma.$queryRaw<{ occurredAt: Date; subject: string }[]>`
        SELECT c."occurredAt", s."subject"
        FROM "newsletter_link_clicks" AS c
        JOIN "newsletter_sends" AS s ON s."id" = c."sendId"
        WHERE c."organizationId" = ${orgId}
          AND c."isDeleted" = false
          AND s."organizationId" = ${orgId}
          AND s."brandId" = ${brandId}
          AND s."isDeleted" = false
          AND c."occurredAt" >= ${from}
          AND c."occurredAt" <= ${to}
          ${brandLimitSql('s."brandId"')}
        ORDER BY c."occurredAt" DESC
        LIMIT ${ACTIVITY_LIMIT}
      `,
      ),
      this.prisma.newsletterSendRecipient.findMany({
        orderBy: { bouncedAt: 'desc' },
        select: { bouncedAt: true, send: { select: { subject: true } } },
        take: ACTIVITY_LIMIT,
        where: scopedWhere(orgId, {
          bouncedAt: occurredInRange,
          send: sendScope,
        }),
      }),
    ]);
    const items: {
      type: INewsletterActivityItem['type'];
      at: Date | null;
      subject?: string;
    }[] = [
      ...joined.map((row) => ({
        at: row.confirmedAt,
        type: 'subscribed' as const,
      })),
      ...left.map((row) => ({
        at: row.unsubscribedAt,
        type: 'unsubscribed' as const,
      })),
      ...opened.map((row) => ({
        at: row.openedAt,
        subject: row.send.subject,
        type: 'opened' as const,
      })),
      ...clicked.map((row) => ({
        at: row.occurredAt,
        subject: row.subject,
        type: 'clicked' as const,
      })),
      ...bounced.map((row) => ({
        at: row.bouncedAt,
        subject: row.send.subject,
        type: 'bounced' as const,
      })),
    ];
    return items
      .filter((item): item is typeof item & { at: Date } => item.at !== null)
      .sort((left, right) => right.at.getTime() - left.at.getTime())
      .slice(0, ACTIVITY_LIMIT)
      .map((item) => ({
        occurredAt: item.at.toISOString(),
        subject: item.subject ?? null,
        type: item.type,
      }));
  }
}
