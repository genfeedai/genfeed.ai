import {
  CREDIT_USAGE_AMOUNT_SQL,
  CREDIT_USAGE_FILTER_SQL,
} from '@api/collections/credits/services/credit-usage.util';
import { USAGE_WEEK_REFERENCE_TYPE } from '@api/collections/credits/services/usage-week.util';
import { runInAnalyticsTenantScope } from '@api/endpoints/analytics/analytics-tenant-scope';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { CreditTransactionCategory } from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

type CreditFlow =
  | CreditTransactionCategory.ADD
  | CreditTransactionCategory.DEDUCT;

interface DailyAmountEntry {
  date: string;
  amount: number;
}

interface DailyCountEntry {
  date: string;
  count: number;
}

interface CategoryBreakdownEntry {
  category: string;
  count: number;
}

interface LeaderEntry {
  organizationId: string;
  organizationName: string;
  amount: number;
}

interface LeaderCountEntry {
  organizationId: string;
  organizationName: string;
  count: number;
}

interface StripeChargeSummary {
  amount: number;
  created: number;
  paid: boolean;
  refunded: boolean;
}

type StripeChargeListParams = Parameters<
  StripeService['stripe']['charges']['list']
>[0];

interface DailyAmountRow {
  amount: bigint | number | string | null;
  date: string;
}

interface LeaderAmountRow {
  amount: bigint | number | string | null;
  organizationId: string;
}

interface DailyCountRow {
  count: bigint | number | string;
  date: string;
}

interface BusinessAnalyticsResponse {
  revenue: {
    today: number;
    last7d: number;
    last30d: number;
    mtd: number;
    dailySeries: DailyAmountEntry[];
    wowGrowth: number;
  };
  credits: {
    sold: number;
    consumed: number;
    dailySoldSeries: DailyAmountEntry[];
    dailyConsumedSeries: DailyAmountEntry[];
    wowGrowth: number;
  };
  ingredients: {
    today: number;
    last7d: number;
    last30d: number;
    dailySeries: DailyCountEntry[];
    categoryBreakdown: CategoryBreakdownEntry[];
    wowGrowth: number;
  };
  leaders: {
    byRevenue: LeaderEntry[];
    byCredits: LeaderEntry[];
    byIngredients: LeaderCountEntry[];
  };
  projections: {
    revenueNext30d: number | null;
    creditsNext30d: number | null;
    ingredientsNext30d: number | null;
    isEstimate: boolean;
    insufficientData: boolean;
  };
  comparisons: {
    cashInVsUsageValue: { cashIn: number; usageValue: number };
    soldVsConsumed: { sold: number; consumed: number };
    outstandingPrepaid: number;
  };
}

@Traced()
@Injectable()
export class BusinessAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly loggerService: LoggerService,
    private readonly stripeService: StripeService,
  ) {}

  private readNumber(value: unknown): number {
    return Number(value ?? 0);
  }

  @LogMethod()
  async getBusinessAnalytics(): Promise<BusinessAnalyticsResponse> {
    const now = new Date();

    // Superadmin-only (controller RolesDecorator): every organization.
    const [revenue, credits, ingredients, leaders] =
      await runInAnalyticsTenantScope(undefined, () =>
        Promise.all([
          this.getRevenueData(now),
          this.getCreditsData(now),
          this.getIngredientsData(now),
          this.getLeadersData(now),
        ]),
      );

    const projections = this.computeProjections(
      revenue.dailySeries,
      credits.dailySoldSeries,
      ingredients.dailySeries,
    );

    const comparisons = {
      cashInVsUsageValue: {
        cashIn: credits.sold,
        usageValue: credits.consumed,
      },
      outstandingPrepaid: Math.max(0, credits.sold - credits.consumed),
      soldVsConsumed: {
        consumed: credits.consumed,
        sold: credits.sold,
      },
    };

    return {
      comparisons,
      credits,
      ingredients,
      leaders,
      projections,
      revenue,
    };
  }

  /**
   * Revenue prefers real Stripe charges when a Stripe client is configured
   * (cloud / any deployment with STRIPE_SECRET_KEY); otherwise — and on any
   * Stripe API failure — it falls back to the credit-transaction proxy so the
   * dashboard keeps rendering with the same response shape.
   */
  private async getRevenueData(now: Date) {
    if (this.stripeService.stripe) {
      try {
        return await this.getStripeRevenueData(now);
      } catch (error: unknown) {
        this.loggerService.error(
          'Stripe revenue aggregation failed — falling back to credit-transaction proxy',
          error,
        );
      }
    }

    return this.getCreditProxyRevenueData(now);
  }

  private async getStripeRevenueData(now: Date) {
    const todayStart = startOfDay(now);
    const last7dStart = daysAgo(now, 7);
    const last30dStart = daysAgo(now, 30);
    const mtdStart = startOfMonth(now);
    const lastWeekStart = daysAgo(now, 14);

    const charges = await this.fetchStripeCharges(last30dStart, now);

    let today = 0;
    let last7d = 0;
    let last30d = 0;
    let mtd = 0;
    let lastWeekTotal = 0;
    const dailyMap = new Map<string, number>();

    for (const charge of charges) {
      const chargeDate = new Date(charge.created * 1000);
      const dateKey = chargeDate.toISOString().split('T')[0];
      const amountInDollars = charge.amount / 100;

      last30d += amountInDollars;
      if (chargeDate >= todayStart) {
        today += amountInDollars;
      }
      if (chargeDate >= last7dStart) {
        last7d += amountInDollars;
      }
      if (chargeDate >= lastWeekStart && chargeDate < last7dStart) {
        lastWeekTotal += amountInDollars;
      }
      if (chargeDate >= mtdStart) {
        mtd += amountInDollars;
      }

      dailyMap.set(dateKey, (dailyMap.get(dateKey) ?? 0) + amountInDollars);
    }

    const dailySeries: DailyAmountEntry[] = [];
    for (let i = 29; i >= 0; i--) {
      const day = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
      const key = day.toISOString().split('T')[0];
      dailySeries.push({
        amount: roundCents(dailyMap.get(key) ?? 0),
        date: key,
      });
    }

    return {
      dailySeries,
      last7d: roundCents(last7d),
      last30d: roundCents(last30d),
      mtd: roundCents(mtd),
      today: roundCents(today),
      wowGrowth: computeWowGrowth(last7d, lastWeekTotal),
    };
  }

  private async fetchStripeCharges(
    startDate: Date,
    endDate: Date,
  ): Promise<StripeChargeSummary[]> {
    const charges: StripeChargeSummary[] = [];
    let hasMore = true;
    let startingAfter: string | undefined;

    while (hasMore) {
      const params: StripeChargeListParams = {
        created: {
          gte: Math.floor(startDate.getTime() / 1000),
          lte: Math.floor(endDate.getTime() / 1000),
        },
        limit: 100,
      };

      if (startingAfter) {
        params.starting_after = startingAfter;
      }

      const response = await this.stripeService.stripe.charges.list(params);

      charges.push(
        ...response.data.filter((charge) => charge.paid && !charge.refunded),
      );

      hasMore = response.has_more;
      if (response.data.length > 0) {
        startingAfter = response.data[response.data.length - 1].id;
      } else {
        hasMore = false;
      }
    }

    return charges;
  }

  private async getCreditProxyRevenueData(now: Date) {
    const todayStart = startOfDay(now);
    const last7dStart = daysAgo(now, 7);
    const last30dStart = daysAgo(now, 30);
    const mtdStart = startOfMonth(now);
    const thisWeekStart = daysAgo(now, 7);
    const lastWeekStart = daysAgo(now, 14);

    const addFlow: CreditFlow = CreditTransactionCategory.ADD;

    const [
      todayResult,
      last7dResult,
      last30dResult,
      mtdResult,
      dailySeries,
      thisWeekTotal,
      lastWeekTotal,
    ] = await Promise.all([
      this.sumCreditTransactions(addFlow, todayStart),
      this.sumCreditTransactions(addFlow, last7dStart),
      this.sumCreditTransactions(addFlow, last30dStart),
      this.sumCreditTransactions(addFlow, mtdStart),
      this.getDailyCreditSeries(addFlow, last30dStart, now),
      this.sumCreditTransactions(addFlow, thisWeekStart),
      this.sumCreditTransactions(addFlow, lastWeekStart, thisWeekStart),
    ]);

    const wowGrowth = computeWowGrowth(thisWeekTotal, lastWeekTotal);

    return {
      dailySeries,
      last7d: last7dResult,
      last30d: last30dResult,
      mtd: mtdResult,
      today: todayResult,
      wowGrowth,
    };
  }

  private async getCreditsData(now: Date) {
    const last30dStart = daysAgo(now, 30);
    const thisWeekStart = daysAgo(now, 7);
    const lastWeekStart = daysAgo(now, 14);

    const addFlow: CreditFlow = CreditTransactionCategory.ADD;
    const deductFlow: CreditFlow = CreditTransactionCategory.DEDUCT;

    const [
      sold,
      consumed,
      dailySoldSeries,
      dailyConsumedSeries,
      thisWeekConsumed,
      lastWeekConsumed,
    ] = await Promise.all([
      this.sumCreditTransactions(addFlow, last30dStart),
      this.sumCreditTransactions(deductFlow, last30dStart),
      this.getDailyCreditSeries(addFlow, last30dStart, now),
      this.getDailyCreditSeries(deductFlow, last30dStart, now),
      this.sumCreditTransactions(deductFlow, thisWeekStart),
      this.sumCreditTransactions(deductFlow, lastWeekStart, thisWeekStart),
    ]);

    const wowGrowth = computeWowGrowth(thisWeekConsumed, lastWeekConsumed);

    return {
      consumed,
      dailyConsumedSeries,
      dailySoldSeries,
      sold,
      wowGrowth,
    };
  }

  private async getIngredientsData(now: Date) {
    const todayStart = startOfDay(now);
    const last7dStart = daysAgo(now, 7);
    const last30dStart = daysAgo(now, 30);
    const thisWeekStart = daysAgo(now, 7);
    const lastWeekStart = daysAgo(now, 14);

    const [
      todayResult,
      last7dResult,
      last30dResult,
      dailySeries,
      categoryBreakdown,
      thisWeekTotal,
      lastWeekTotal,
    ] = await Promise.all([
      this.countIngredients(todayStart),
      this.countIngredients(last7dStart),
      this.countIngredients(last30dStart),
      this.getDailyIngredientSeries(last30dStart, now),
      this.getIngredientCategoryBreakdown(last30dStart, now),
      this.countIngredients(thisWeekStart),
      this.countIngredients(lastWeekStart, thisWeekStart),
    ]);

    const wowGrowth = computeWowGrowth(thisWeekTotal, lastWeekTotal);

    return {
      categoryBreakdown,
      dailySeries,
      last7d: last7dResult,
      last30d: last30dResult,
      today: todayResult,
      wowGrowth,
    };
  }

  private async getLeadersData(now: Date) {
    const last30dStart = daysAgo(now, 30);

    const [byRevenue, byCredits, byIngredients] = await Promise.all([
      this.getLeadersByCredits(
        CreditTransactionCategory.ADD,
        last30dStart,
        now,
      ),
      this.getLeadersByCredits(
        CreditTransactionCategory.DEDUCT,
        last30dStart,
        now,
      ),
      this.getLeadersByIngredients(last30dStart, now),
    ]);

    return { byCredits, byIngredients, byRevenue };
  }

  /**
   * Sold credits are `add` rows plus the `reset` rows a Stripe subscription
   * payment wrote, at once or one week at a time (a plan change resets without
   * a payment); consumed credits are usage — deductions net of refunds,
   * without referral reward reversals.
   */
  private creditFlowSql(flow: CreditFlow): {
    amount: Prisma.Sql;
    filter: Prisma.Sql;
  } {
    return flow === CreditTransactionCategory.DEDUCT
      ? { amount: CREDIT_USAGE_AMOUNT_SQL, filter: CREDIT_USAGE_FILTER_SQL }
      : {
          amount: Prisma.sql`"amount"`,
          filter: Prisma.sql`("category" = ${CreditTransactionCategory.ADD} OR ("category" = ${CreditTransactionCategory.RESET} AND ("referenceType" LIKE 'stripe-%' OR "referenceType" = ${USAGE_WEEK_REFERENCE_TYPE})))`,
        };
  }

  private async sumCreditTransactions(
    flow: CreditFlow,
    createdAtGte?: Date,
    createdAtLt?: Date,
  ): Promise<number> {
    const { amount, filter } = this.creditFlowSql(flow);
    const upperBound = createdAtLt
      ? Prisma.sql`AND "createdAt" < ${createdAtLt}`
      : Prisma.empty;
    const rows = await this.prisma.$queryRaw<Array<{ amount?: unknown }>>(
      Prisma.sql`
        SELECT COALESCE(SUM(${amount}), 0) AS amount
        FROM "credit_transactions"
        WHERE "isDeleted" = false
          AND ${filter}
          AND "createdAt" >= ${createdAtGte ?? new Date(0)}
          ${upperBound}
      `,
    );

    return this.readNumber(rows[0]?.amount);
  }

  private async getDailyCreditSeries(
    flow: CreditFlow,
    from: Date,
    to: Date,
  ): Promise<DailyAmountEntry[]> {
    const { amount, filter } = this.creditFlowSql(flow);
    const rows = await this.prisma.$queryRaw<DailyAmountRow[]>(
      Prisma.sql`
        SELECT
          to_char(date_trunc('day', "createdAt"), 'YYYY-MM-DD') AS date,
          COALESCE(SUM(${amount}), 0) AS amount
        FROM "credit_transactions"
        WHERE "isDeleted" = false
          AND ${filter}
          AND "createdAt" >= ${from}
          AND "createdAt" <= ${to}
        GROUP BY date_trunc('day', "createdAt")
        ORDER BY date ASC
      `,
    );

    return rows.map((row) => ({
      amount: this.readNumber(row.amount),
      date: row.date,
    }));
  }

  private async countIngredients(
    createdAtGte?: Date,
    createdAtLt?: Date,
  ): Promise<number> {
    return this.prisma.ingredient.count({
      where: {
        isDeleted: false,
        ...(createdAtGte || createdAtLt
          ? {
              createdAt: {
                ...(createdAtGte ? { gte: createdAtGte } : {}),
                ...(createdAtLt ? { lt: createdAtLt } : {}),
              },
            }
          : {}),
      },
    });
  }

  private async getDailyIngredientSeries(
    from: Date,
    to: Date,
  ): Promise<DailyCountEntry[]> {
    const rows = await this.prisma.$queryRaw<DailyCountRow[]>(
      Prisma.sql`
        SELECT
          to_char(date_trunc('day', "createdAt"), 'YYYY-MM-DD') AS date,
          COUNT(*) AS count
        FROM "ingredients"
        WHERE "isDeleted" = false
          AND "createdAt" >= ${from}
          AND "createdAt" <= ${to}
        GROUP BY date_trunc('day', "createdAt")
        ORDER BY date ASC
      `,
    );

    return rows.map((row) => ({
      count: this.readNumber(row.count),
      date: row.date,
    }));
  }

  private async getIngredientCategoryBreakdown(
    from: Date,
    to: Date,
  ): Promise<CategoryBreakdownEntry[]> {
    // tenant-scope-ignore: platform-wide admin analytics; category mix is not tenant-scoped
    const rows = await this.prisma.ingredient.groupBy({
      _count: { category: true },
      by: ['category'],
      orderBy: { _count: { category: 'desc' } },
      take: 20,
      where: {
        createdAt: { gte: from, lte: to },
        isDeleted: false,
      },
    });

    return rows
      .map((row) => ({
        category: String(row.category ?? 'UNKNOWN'),
        count: this.readNumber(row._count.category),
      }))
      .sort((a, b) => b.count - a.count);
  }

  private async getLeadersByCredits(
    flow: CreditFlow,
    from: Date,
    to: Date,
  ): Promise<LeaderEntry[]> {
    const { amount, filter } = this.creditFlowSql(flow);
    // Platform-wide admin analytics; this query ranks every organization.
    const rows = await this.prisma.$queryRaw<LeaderAmountRow[]>(
      Prisma.sql`
        SELECT "organizationId", SUM(${amount}) AS amount
        FROM "credit_transactions"
        WHERE "isDeleted" = false
          AND ${filter}
          AND "createdAt" >= ${from}
          AND "createdAt" <= ${to}
        GROUP BY "organizationId"
        ORDER BY amount DESC
        LIMIT 10
      `,
    );

    const leaders = rows.map((row) => ({
      amount: this.readNumber(row.amount),
      organizationId: String(row.organizationId),
    }));
    if (leaders.length === 0) return [];

    // Resolve org names
    const orgIds = leaders.map((leader) => leader.organizationId);
    const orgs = await this.prisma.organization.findMany({
      select: { id: true, label: true },
      take: orgIds.length,
      where: { id: { in: orgIds }, isDeleted: false },
    });
    const orgNameMap = new Map(orgs.map((o) => [o.id, o.label ?? 'Unknown']));

    return leaders.map(({ amount, organizationId }) => ({
      amount,
      organizationId,
      organizationName: orgNameMap.get(organizationId) ?? 'Unknown',
    }));
  }

  private async getLeadersByIngredients(
    from: Date,
    to: Date,
  ): Promise<LeaderCountEntry[]> {
    const rows = await this.prisma.ingredient.groupBy({
      _count: { organizationId: true },
      by: ['organizationId'],
      orderBy: { _count: { organizationId: 'desc' } },
      take: 10,
      where: {
        createdAt: { gte: from, lte: to },
        isDeleted: false,
        organizationId: { not: null },
      },
    });

    const leaders = rows
      .filter((row) => row.organizationId)
      .map((row) => ({
        count: this.readNumber(row._count.organizationId),
        organizationId: String(row.organizationId),
      }));
    if (leaders.length === 0) return [];

    // Resolve organization names
    const orgIds = leaders.map((leader) => leader.organizationId);
    const orgs = await this.prisma.organization.findMany({
      select: { id: true, label: true },
      take: orgIds.length,
      where: { id: { in: orgIds }, isDeleted: false },
    });
    const orgNameMap = new Map(orgs.map((o) => [o.id, o.label ?? 'Unknown']));

    return leaders.map(({ count, organizationId }) => ({
      count,
      organizationId,
      organizationName: orgNameMap.get(organizationId) ?? 'Unknown',
    }));
  }

  private computeProjections(
    revenueSeries: DailyAmountEntry[],
    creditsSoldSeries: DailyAmountEntry[],
    ingredientsSeries: DailyCountEntry[],
  ) {
    const minWeeks = 2;
    const hasEnoughRevenueData = revenueSeries.length >= minWeeks * 7;
    const hasEnoughCreditsData = creditsSoldSeries.length >= minWeeks * 7;
    const hasEnoughIngredientsData = ingredientsSeries.length >= minWeeks * 7;

    const insufficientData =
      !hasEnoughRevenueData &&
      !hasEnoughCreditsData &&
      !hasEnoughIngredientsData;

    return {
      creditsNext30d: hasEnoughCreditsData
        ? projectLinear30d(creditsSoldSeries.map((e) => e.amount))
        : null,
      ingredientsNext30d: hasEnoughIngredientsData
        ? projectLinear30d(ingredientsSeries.map((e) => e.count))
        : null,
      insufficientData,
      isEstimate: true,
      revenueNext30d: hasEnoughRevenueData
        ? projectLinear30d(revenueSeries.map((e) => e.amount))
        : null,
    };
  }
}

// --- Helper functions ---

function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function startOfMonth(date: Date): Date {
  const d = new Date(date);
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d;
}

function daysAgo(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() - days);
  d.setHours(0, 0, 0, 0);
  return d;
}

function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

function computeWowGrowth(thisWeek: number, lastWeek: number): number {
  if (lastWeek === 0) {
    return thisWeek > 0 ? 100 : 0;
  }
  return Math.round(((thisWeek - lastWeek) / lastWeek) * 100 * 100) / 100;
}

function projectLinear30d(dailyValues: number[]): number {
  if (dailyValues.length < 7) {
    return 0;
  }

  // Compute weekly totals from the last 4 weeks
  const weeklyTotals: number[] = [];
  const totalDays = dailyValues.length;
  const weeksToUse = Math.min(4, Math.floor(totalDays / 7));

  for (let w = 0; w < weeksToUse; w++) {
    const weekStart = totalDays - (w + 1) * 7;
    const weekEnd = totalDays - w * 7;
    const weekSlice = dailyValues.slice(
      Math.max(0, weekStart),
      Math.max(0, weekEnd),
    );
    const weekTotal = weekSlice.reduce((sum, val) => sum + val, 0);
    weeklyTotals.unshift(weekTotal);
  }

  if (weeklyTotals.length < 2) {
    // Extrapolate from single week
    return Math.round((weeklyTotals[0] / 7) * 30);
  }

  // Simple linear regression on weekly totals
  const n = weeklyTotals.length;
  const xMean = (n - 1) / 2;
  const yMean = weeklyTotals.reduce((s, v) => s + v, 0) / n;

  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < n; i++) {
    numerator += (i - xMean) * (weeklyTotals[i] - yMean);
    denominator += (i - xMean) * (i - xMean);
  }

  const slope = denominator === 0 ? 0 : numerator / denominator;
  const intercept = yMean - slope * xMean;

  // Project next ~4.3 weeks (30 days)
  let projected = 0;
  for (let w = 0; w < 5; w++) {
    const weekIndex = n + w;
    const weekValue = Math.max(0, intercept + slope * weekIndex);
    projected += weekValue;
  }

  // Adjust for 30 days (5 weeks = 35 days, scale to 30)
  projected = (projected / 35) * 30;

  return Math.round(projected);
}
