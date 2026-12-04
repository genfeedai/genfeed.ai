import { platformOperatorUserWhere } from '@api/auth/shared/platform-operator.util';
import {
  CREDIT_USAGE_AMOUNT_SQL,
  CREDIT_USAGE_FILTER_SQL,
} from '@api/collections/credits/services/credit-usage.util';
import { UnitEconomicsService } from '@api/endpoints/admin/unit-economics/unit-economics.service';
import {
  type AdminRecapWindows,
  completedUtcWeek,
} from '@api/services/admin-recap/admin-recap-week.util';
import { NotificationsService } from '@api/services/notifications/notifications.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isSelfHostedDeployment } from '@genfeedai/config';
import {
  IngredientCategory,
  IngredientStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IUnitEconomicsMetrics } from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import {
  type AdminRecapDelta,
  type AdminRecapReport,
  buildAdminRecapEmail,
} from '@helpers/email/admin-recap-email.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const TOP_ROWS = 5;
/** Platform operators are a handful of staff accounts. */
const MAX_RECIPIENTS = 20;
const COUNT_COLUMN = Prisma.sql`COUNT(*)::int`;
/** Generated content as the lifecycle recaps count it: top-level image, video and music assets. */
const CONTENT_CATEGORIES = [
  IngredientCategory.IMAGE,
  IngredientCategory.VIDEO,
  IngredientCategory.MUSIC,
].map((category) => category.toUpperCase());

type CountRow = { current: number; previous: number };

/**
 * Platform-wide weekly recap for the operator. Cross-tenant on purpose: every
 * query is bounded by the two weeks and `isDeleted = false`, aggregates in
 * Postgres, and returns counts and organization labels only. It is mailed to
 * platform operators, never to a tenant.
 */
@Traced()
@Injectable()
export class AdminRecapService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly unitEconomics: UnitEconomicsService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Mails the last complete UTC week to every platform operator. One provider
   * idempotency key per week and recipient, so a retried run never doubles up.
   */
  async sendWeeklyRecap(reference: Date = new Date()): Promise<number> {
    if (isSelfHostedDeployment()) return 0;

    const windows = completedUtcWeek(reference);
    // tenant-scope-ignore: platform operators are selected by platform role, not tenant
    const recipients = await this.prisma.user.findMany({
      orderBy: { id: 'asc' },
      select: { email: true, id: true },
      take: MAX_RECIPIENTS,
      where: platformOperatorUserWhere(),
    });
    if (recipients.length === 0) {
      this.logger.warn(
        'Weekly admin recap has no platform operator to send to',
      );
      return 0;
    }

    const report = await this.buildReport(windows);
    const { html, subject } = buildAdminRecapEmail(report, {
      appUrl: this.config.get('GENFEEDAI_APP_URL'),
    });

    let sent = 0;
    for (const recipient of recipients) {
      if (!recipient.email) continue;
      await this.notifications.deliverEmail({
        html,
        idempotencyKey: `admin-weekly-recap/${windows.weekStart.toISOString()}/${recipient.id}`,
        subject,
        to: recipient.email,
      });
      sent += 1;
    }
    return sent;
  }

  async buildReport(windows: AdminRecapWindows): Promise<AdminRecapReport> {
    const [signups, content, publishing, credits, revenue, failures, emails] =
      await Promise.all([
        this.collectSignups(windows),
        this.collectContent(windows),
        this.collectPublishing(windows),
        this.collectCredits(windows),
        this.collectRevenue(windows),
        this.collectFailures(windows),
        this.collectEmails(windows),
      ]);
    return {
      content,
      credits,
      emails,
      failures,
      publishing,
      revenue,
      signups,
      weekEnd: windows.weekEnd.toISOString(),
      weekStart: windows.weekStart.toISOString(),
    };
  }

  private async collectSignups(
    windows: AdminRecapWindows,
  ): Promise<AdminRecapReport['signups']> {
    const live = Prisma.sql`"isDeleted" = false`;
    const [users, onboardedUsers, organizations, latestOrganizations] =
      await Promise.all([
        this.delta(windows, 'users', Prisma.sql`"createdAt"`, live),
        this.delta(windows, 'users', Prisma.sql`"onboardingCompletedAt"`, live),
        this.delta(windows, 'organizations', Prisma.sql`"createdAt"`, live),
        this.latestOrganizations(windows),
      ]);
    return { latestOrganizations, onboardedUsers, organizations, users };
  }

  private async collectContent(
    windows: AdminRecapWindows,
  ): Promise<AdminRecapReport['content']> {
    const [generated, failedGenerations, byCategory, topBrands] =
      await Promise.all([
        this.delta(
          windows,
          'ingredients',
          Prisma.sql`"generationCompletedAt"`,
          this.generatedWhere(),
        ),
        this.delta(
          windows,
          'ingredients',
          Prisma.sql`"updatedAt"`,
          this.failedGenerationWhere(),
        ),
        this.generatedByCategory(windows),
        this.topBrands(windows),
      ]);
    return { byCategory, failedGenerations, generated, topBrands };
  }

  private async collectPublishing(
    windows: AdminRecapWindows,
  ): Promise<AdminRecapReport['publishing']> {
    const [published, failed, byPlatform] = await Promise.all([
      this.delta(
        windows,
        'posts',
        Prisma.sql`"publishedAt"`,
        this.postWhere(TargetExecutionState.PUBLISHED),
      ),
      this.delta(
        windows,
        'posts',
        Prisma.sql`COALESCE("lastAttemptAt", "updatedAt")`,
        this.postWhere(TargetExecutionState.FAILED),
      ),
      this.publishingByPlatform(windows),
    ]);
    return { byPlatform, failed, published };
  }

  private async collectCredits(
    windows: AdminRecapWindows,
  ): Promise<AdminRecapReport['credits']> {
    const [spent, topSpenders] = await Promise.all([
      this.creditsSpent(windows),
      this.topSpenders(windows),
    ]);
    return { spent, topSpenders };
  }

  private async collectRevenue(
    windows: AdminRecapWindows,
  ): Promise<AdminRecapReport['revenue']> {
    const live = Prisma.sql`"isDeleted" = false`;
    const [newSubscriptions, cancelledSubscriptions, state, economics] =
      await Promise.all([
        this.delta(windows, 'subscriptions', Prisma.sql`"createdAt"`, live),
        this.delta(
          windows,
          'subscriptions',
          Prisma.sql`"updatedAt"`,
          Prisma.sql`${live} AND "status"::text = 'CANCELLED'`,
        ),
        this.subscriptionState(),
        this.economics(windows),
      ]);
    const cost = (metrics: IUnitEconomicsMetrics) =>
      metrics.llmProviderCostUsd + metrics.mediaProviderCostUsd;
    return {
      activeSubscriptions: state.active,
      cancelledSubscriptions,
      // The unit economics report states the margin as a percentage; the recap as a fraction.
      grossMarginPercent:
        economics.current.grossMarginPercent === null
          ? null
          : economics.current.grossMarginPercent / 100,
      grossMarginUsd: {
        current: economics.current.grossMarginUsd,
        previous: economics.previous.grossMarginUsd,
      },
      newSubscriptions,
      pastDueSubscriptions: state.pastDue,
      providerCostUsd: {
        current: cost(economics.current),
        previous: cost(economics.previous),
      },
      revenueUsd: {
        current: economics.current.revenueUsd,
        previous: economics.previous.revenueUsd,
      },
    };
  }

  private async collectFailures(
    windows: AdminRecapWindows,
  ): Promise<AdminRecapReport['failures']> {
    const [workflowFailures, openWorkflowFailures, byReason] =
      await Promise.all([
        this.delta(
          windows,
          'workflow_executions',
          Prisma.sql`"completedAt"`,
          this.failedRunWhere(),
        ),
        this.openFailedRuns(),
        this.failureReasons(windows),
      ]);
    return { byReason, openWorkflowFailures, workflowFailures };
  }

  private async collectEmails(
    windows: AdminRecapWindows,
  ): Promise<AdminRecapReport['emails']> {
    const live = Prisma.sql`"isDeleted" = false`;
    const [sent, bounced, complained] = await Promise.all([
      this.delta(windows, 'email_messages', Prisma.sql`"acceptedAt"`, live),
      this.delta(windows, 'email_messages', Prisma.sql`"bouncedAt"`, live),
      this.delta(windows, 'email_messages', Prisma.sql`"complainedAt"`, live),
    ]);
    return { bounced, complained, sent };
  }

  private generatedWhere(): Prisma.Sql {
    return Prisma.sql`"isDeleted" = false AND "parentId" IS NULL
      AND "status"::text = ${IngredientStatus.GENERATED.toUpperCase()}
      AND "category"::text IN (${Prisma.join(CONTENT_CATEGORIES)})`;
  }

  private failedGenerationWhere(): Prisma.Sql {
    return Prisma.sql`"isDeleted" = false AND "parentId" IS NULL
      AND "status"::text = ${IngredientStatus.FAILED.toUpperCase()}
      AND "category"::text IN (${Prisma.join(CONTENT_CATEGORIES)})`;
  }

  /** Top-level posts only; thread replies are not publishes of their own. */
  private postWhere(state: TargetExecutionState): Prisma.Sql {
    return Prisma.sql`"isDeleted" = false AND "parentId" IS NULL AND "targetExecutionState" = ${state}`;
  }

  /** The failure feed's rule: a failed run of a workflow that still exists. */
  private failedRunWhere(): Prisma.Sql {
    return Prisma.sql`"isDeleted" = false AND "status"::text = 'FAILED'
      AND "workflowId" IN (SELECT "id" FROM "workflows" WHERE "isDeleted" = false)`;
  }

  /**
   * One metric for the report week and the week before. `table` and `column`
   * are code constants, never request input.
   */
  private async delta(
    windows: AdminRecapWindows,
    table: string,
    column: Prisma.Sql,
    where: Prisma.Sql,
  ): Promise<AdminRecapDelta> {
    // tenant-scope-ignore: platform-wide operator aggregate; counts only, mailed to platform operators
    // sql-risk-audit: ignore raw-sql-review -- Weekly operator aggregate: one pass over a fixed two-week window on the table's time index, run by one worker a week; returns counts and labels only, so there is no per-tenant read to scope.
    const [row] = await this.prisma.$queryRaw<CountRow[]>(Prisma.sql`
      SELECT
        (COUNT(*) FILTER (WHERE ${column} >= ${windows.weekStart} AND ${column} < ${windows.weekEnd}))::int AS "current",
        (COUNT(*) FILTER (WHERE ${column} >= ${windows.previousStart} AND ${column} < ${windows.weekStart}))::int AS "previous"
      FROM ${Prisma.raw(`"${table}"`)}
      WHERE ${where}
        AND ${column} >= ${windows.previousStart}
        AND ${column} < ${windows.weekEnd}
    `);
    return { current: row?.current ?? 0, previous: row?.previous ?? 0 };
  }

  private async latestOrganizations(
    windows: AdminRecapWindows,
  ): Promise<string[]> {
    // tenant-scope-ignore: platform-wide operator aggregate; organization labels only
    // sql-risk-audit: ignore raw-sql-review -- Weekly operator aggregate: one pass over a fixed two-week window on the table's time index, run by one worker a week; returns counts and labels only, so there is no per-tenant read to scope.
    const rows = await this.prisma.$queryRaw<{ label: string }[]>(Prisma.sql`
      SELECT "label" FROM "organizations"
      WHERE "isDeleted" = false
        AND "createdAt" >= ${windows.weekStart} AND "createdAt" < ${windows.weekEnd}
      ORDER BY "createdAt" DESC
      LIMIT ${TOP_ROWS}
    `);
    return rows.map((row) => row.label);
  }

  private async generatedByCategory(windows: AdminRecapWindows) {
    // tenant-scope-ignore: platform-wide operator aggregate grouped by asset type
    // sql-risk-audit: ignore raw-sql-review -- Weekly operator aggregate: one pass over a fixed two-week window on the table's time index, run by one worker a week; returns counts and labels only, so there is no per-tenant read to scope.
    const rows = await this.prisma.$queryRaw<
      { category: string; count: number }[]
    >(Prisma.sql`
      SELECT "category"::text AS "category", ${COUNT_COLUMN} AS "count"
      FROM "ingredients"
      WHERE ${this.generatedWhere()}
        AND "generationCompletedAt" >= ${windows.weekStart}
        AND "generationCompletedAt" < ${windows.weekEnd}
      GROUP BY 1
      ORDER BY 2 DESC
    `);
    return rows;
  }

  private async topBrands(windows: AdminRecapWindows) {
    // tenant-scope-ignore: platform-wide operator aggregate; brand and organization labels with a count
    // sql-risk-audit: ignore raw-sql-review -- Weekly operator aggregate: one pass over a fixed two-week window on the table's time index, run by one worker a week; returns counts and labels only, so there is no per-tenant read to scope.
    const rows = await this.prisma.$queryRaw<
      { brand: string; count: number; organization: string }[]
    >(Prisma.sql`
      SELECT b."label" AS "brand", o."label" AS "organization", COUNT(*)::int AS "count"
      FROM "ingredients" i
      JOIN "brands" b ON b."id" = i."brandId"
      JOIN "organizations" o ON o."id" = i."organizationId"
      WHERE i."isDeleted" = false AND i."parentId" IS NULL
        AND i."status"::text = ${IngredientStatus.GENERATED.toUpperCase()}
        AND i."category"::text IN (${Prisma.join(CONTENT_CATEGORIES)})
        AND i."generationCompletedAt" >= ${windows.weekStart}
        AND i."generationCompletedAt" < ${windows.weekEnd}
      GROUP BY b."id", b."label", o."label"
      ORDER BY 3 DESC, b."label" ASC
      LIMIT ${TOP_ROWS}
    `);
    return rows;
  }

  private async publishingByPlatform(windows: AdminRecapWindows) {
    // tenant-scope-ignore: platform-wide operator aggregate grouped by platform
    // sql-risk-audit: ignore raw-sql-review -- Weekly operator aggregate: one pass over a fixed two-week window on the table's time index, run by one worker a week; returns counts and labels only, so there is no per-tenant read to scope.
    const rows = await this.prisma.$queryRaw<
      { failed: number; platform: string; published: number }[]
    >(Prisma.sql`
      SELECT
        COALESCE("platform", 'unknown') AS "platform",
        (COUNT(*) FILTER (WHERE "targetExecutionState" = ${TargetExecutionState.PUBLISHED}
          AND "publishedAt" >= ${windows.weekStart} AND "publishedAt" < ${windows.weekEnd}))::int AS "published",
        (COUNT(*) FILTER (WHERE "targetExecutionState" = ${TargetExecutionState.FAILED}
          AND COALESCE("lastAttemptAt", "updatedAt") >= ${windows.weekStart}
          AND COALESCE("lastAttemptAt", "updatedAt") < ${windows.weekEnd}))::int AS "failed"
      FROM "posts"
      WHERE "isDeleted" = false AND "parentId" IS NULL
        AND "updatedAt" >= ${windows.weekStart}
      GROUP BY 1
      HAVING COUNT(*) FILTER (WHERE "targetExecutionState" IN (${TargetExecutionState.PUBLISHED}, ${TargetExecutionState.FAILED})) > 0
      ORDER BY 2 DESC, 3 DESC
    `);
    return rows;
  }

  private async creditsSpent(
    windows: AdminRecapWindows,
  ): Promise<AdminRecapDelta> {
    // tenant-scope-ignore: platform-wide operator aggregate; ledger totals only
    // sql-risk-audit: ignore raw-sql-review -- Weekly operator aggregate: one pass over a fixed two-week window on the table's time index, run by one worker a week; returns counts and labels only, so there is no per-tenant read to scope.
    const [row] = await this.prisma.$queryRaw<
      { current: number | null; previous: number | null }[]
    >(Prisma.sql`
      SELECT
        COALESCE(SUM(${CREDIT_USAGE_AMOUNT_SQL}) FILTER (WHERE "createdAt" >= ${windows.weekStart} AND "createdAt" < ${windows.weekEnd}), 0)::double precision AS "current",
        COALESCE(SUM(${CREDIT_USAGE_AMOUNT_SQL}) FILTER (WHERE "createdAt" >= ${windows.previousStart} AND "createdAt" < ${windows.weekStart}), 0)::double precision AS "previous"
      FROM "credit_transactions"
      WHERE "isDeleted" = false AND ${CREDIT_USAGE_FILTER_SQL}
        AND "createdAt" >= ${windows.previousStart} AND "createdAt" < ${windows.weekEnd}
    `);
    return { current: row?.current ?? 0, previous: row?.previous ?? 0 };
  }

  private async topSpenders(windows: AdminRecapWindows) {
    // tenant-scope-ignore: platform-wide operator aggregate; organization labels with net credits
    // sql-risk-audit: ignore raw-sql-review -- Weekly operator aggregate: one pass over a fixed two-week window on the table's time index, run by one worker a week; returns counts and labels only, so there is no per-tenant read to scope.
    const rows = await this.prisma.$queryRaw<
      { credits: number; organization: string }[]
    >(Prisma.sql`
      SELECT o."label" AS "organization",
        SUM(${CREDIT_USAGE_AMOUNT_SQL})::double precision AS "credits"
      FROM "credit_transactions" t
      JOIN "organizations" o ON o."id" = t."organizationId"
      WHERE t."isDeleted" = false AND ${CREDIT_USAGE_FILTER_SQL}
        AND t."createdAt" >= ${windows.weekStart} AND t."createdAt" < ${windows.weekEnd}
      GROUP BY o."id", o."label"
      HAVING SUM(${CREDIT_USAGE_AMOUNT_SQL}) > 0
      ORDER BY 2 DESC, o."label" ASC
      LIMIT ${TOP_ROWS}
    `);
    return rows;
  }

  private async subscriptionState(): Promise<{
    active: number;
    pastDue: number;
  }> {
    // tenant-scope-ignore: platform-wide operator aggregate; subscription counts only
    // sql-risk-audit: ignore raw-sql-review -- Weekly operator aggregate: one pass over a fixed two-week window on the table's time index, run by one worker a week; returns counts and labels only, so there is no per-tenant read to scope.
    const [row] = await this.prisma.$queryRaw<
      { active: number; pastDue: number }[]
    >(Prisma.sql`
      SELECT
        (COUNT(*) FILTER (WHERE "status"::text = 'ACTIVE'))::int AS "active",
        (COUNT(*) FILTER (WHERE "status"::text = 'PAST_DUE'))::int AS "pastDue"
      FROM "subscriptions" WHERE "isDeleted" = false
    `);
    return { active: row?.active ?? 0, pastDue: row?.pastDue ?? 0 };
  }

  private async openFailedRuns(): Promise<number> {
    // tenant-scope-ignore: platform-wide operator aggregate; the agent failure feed's open count
    // sql-risk-audit: ignore raw-sql-review -- Weekly operator aggregate: one pass over a fixed two-week window on the table's time index, run by one worker a week; returns counts and labels only, so there is no per-tenant read to scope.
    const [row] = await this.prisma.$queryRaw<{ count: number }[]>(Prisma.sql`
      SELECT ${COUNT_COLUMN} AS "count" FROM "workflow_executions"
      WHERE ${this.failedRunWhere()} AND "failureResolvedAt" IS NULL
    `);
    return row?.count ?? 0;
  }

  private async failureReasons(windows: AdminRecapWindows) {
    // tenant-scope-ignore: platform-wide operator aggregate grouped by failure reason
    // sql-risk-audit: ignore raw-sql-review -- Weekly operator aggregate: one pass over a fixed two-week window on the table's time index, run by one worker a week; returns counts and labels only, so there is no per-tenant read to scope.
    const rows = await this.prisma.$queryRaw<
      { count: number; reason: string }[]
    >(Prisma.sql`
      SELECT COALESCE("failureReason"::text, 'UNKNOWN') AS "reason", ${COUNT_COLUMN} AS "count"
      FROM "workflow_executions"
      WHERE ${this.failedRunWhere()}
        AND "completedAt" >= ${windows.weekStart} AND "completedAt" < ${windows.weekEnd}
      GROUP BY 1
      ORDER BY 2 DESC, 1 ASC
      LIMIT ${TOP_ROWS}
    `);
    return rows;
  }

  /** Revenue and provider cost come from the unit economics report so the two always agree. */
  private async economics(windows: AdminRecapWindows): Promise<{
    current: IUnitEconomicsMetrics;
    previous: IUnitEconomicsMetrics;
  }> {
    const endOf = (date: Date) => new Date(date.getTime() - 1).toISOString();
    const [current, previous] = await Promise.all([
      this.unitEconomics.getReport({
        from: windows.weekStart.toISOString(),
        limit: 1,
        to: endOf(windows.weekEnd),
      }),
      this.unitEconomics.getReport({
        from: windows.previousStart.toISOString(),
        limit: 1,
        to: endOf(windows.weekStart),
      }),
    ]);
    return { current: current.totals, previous: previous.totals };
  }
}
