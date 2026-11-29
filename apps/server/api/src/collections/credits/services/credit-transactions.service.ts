import type { CreditTransactionsDocument } from '@api/collections/credits/schemas/credit-transactions.schema';
import {
  type CreditActivityClient,
  recordCreditTransactionActivity,
} from '@api/collections/credits/services/credit-activity.util';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import {
  CREDIT_USAGE_AMOUNT_SQL,
  CREDIT_USAGE_FILTER_SQL,
} from '@api/collections/credits/services/credit-usage.util';
import { paidCreditGrantWhere } from '@api/collections/credits/services/free-trial-state.util';
import { strategyBudgetMetadata } from '@api/collections/credits/services/strategy-budget-attribution.context';
import { validatedWorkflowAccountingAttribution } from '@api/collections/workflow-executions/services/workflow-accounting.context';
import { CACHE_PATTERNS } from '@api/common/constants/cache-patterns.constants';
import { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import {
  type BillingAccountScope,
  resolveBillingAccountAccess,
} from '@api/tenancy/billing-account-scope';
import {
  billingAccountScopedWhere,
  scopedWhere,
} from '@api/tenancy/scoped-where';
import { CreditTransactionCategory } from '@genfeedai/contracts';
import { Prisma, toPrismaJson } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

type CreateTransactionEntryOptions = {
  actorUserId?: string;
  billingAccountId?: string;
  brandId?: string | null;
  idempotencyKey?: string;
  metadata?: Record<string, unknown>;
  referenceId?: string;
  reservationId?: string;
  referenceType?: string;
};

@Traced()
@Injectable()
export class CreditTransactionsService extends BaseService<
  CreditTransactionsDocument,
  Partial<CreditTransactionsDocument>,
  Partial<CreditTransactionsDocument>,
  Prisma.CreditTransactionWhereInput
> {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
    private readonly creditBalanceService: CreditBalanceService,
    private readonly cacheInvalidationService: CacheInvalidationService,
  ) {
    super(prisma, 'creditTransaction', logger);
  }

  private toDate(value: unknown): Date | undefined {
    if (value instanceof Date) {
      return value;
    }

    if (typeof value !== 'string' && typeof value !== 'number') {
      return undefined;
    }

    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }

  /** Spendable credits (settled minus held), the figure every surface shows. */
  private readBalanceValue(
    balance?: { balance?: number; heldAmount?: number } | null,
  ): number {
    const settled = typeof balance?.balance === 'number' ? balance.balance : 0;
    const held =
      typeof balance?.heldAmount === 'number' ? balance.heldAmount : 0;
    return settled - held;
  }

  protected override normalizeDocument(
    document: unknown,
  ): CreditTransactionsDocument {
    const normalized = super.normalizeDocument(
      document,
    ) as CreditTransactionsDocument;

    return {
      ...normalized,
      expiresAt: this.toDate(normalized.expiresAt),
    };
  }

  async createTransactionEntry(
    organizationId: string,
    category: CreditTransactionCategory,
    amount: number,
    balanceBefore: number,
    balanceAfter: number,
    source?: string,
    description?: string,
    expiresAt?: Date,
    tx?: PrismaTransactionClient,
    options?: CreateTransactionEntryOptions,
  ): Promise<CreditTransactionsDocument> {
    if (
      !organizationId ||
      category === undefined ||
      category === null ||
      typeof amount !== 'number' ||
      Number.isNaN(amount) ||
      typeof balanceBefore !== 'number' ||
      Number.isNaN(balanceBefore) ||
      typeof balanceAfter !== 'number' ||
      Number.isNaN(balanceAfter)
    ) {
      this.logger.error(
        `${this.constructorName} createTransactionEntry called with invalid params`,
        {
          amount,
          balanceAfter,
          balanceBefore,
          category,
          organizationId,
          source,
        },
      );
      throw new BusinessLogicException(
        'Cannot create credit transaction: missing required fields',
        { amount, balanceAfter, balanceBefore, category, organizationId },
        'INVALID_CREDIT_TRANSACTION',
      );
    }

    if (
      category === CreditTransactionCategory.BYOK_USAGE &&
      options?.idempotencyKey
    ) {
      const existing = await (tx ?? this.prisma).creditTransaction.findFirst({
        where: {
          organizationId,
          isDeleted: false,
          idempotencyKey: options.idempotencyKey,
          category,
        },
      });
      if (existing) return this.normalizeDocument(existing);
    }

    const metadata = await this.readSettlementMetadata(
      organizationId,
      options,
      tx,
    );
    const data: Prisma.CreditTransactionUncheckedCreateInput = {
      ...(await validatedWorkflowAccountingAttribution(
        tx ?? this.prisma,
        organizationId,
      )),
      amount,
      balanceAfter,
      category,
      description,
      isDeleted: false,
      metadata: toPrismaJson({
        ...metadata,
        balanceBefore,
        category,
        ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}),
      }),
      organizationId,
      ...(options?.actorUserId ? { actorUserId: options.actorUserId } : {}),
      ...(options?.billingAccountId
        ? { billingAccountId: options.billingAccountId }
        : {}),
      ...(options?.brandId ? { brandId: options.brandId } : {}),
      ...(options?.idempotencyKey
        ? { idempotencyKey: options.idempotencyKey }
        : {}),
      ...(options?.referenceId ? { referenceId: options.referenceId } : {}),
      ...(options?.reservationId
        ? { reservationId: options.reservationId }
        : {}),
      ...(options?.referenceType
        ? { referenceType: options.referenceType }
        : {}),
      source,
    };

    // When a transaction client is supplied, the ledger entry MUST be written
    // through it so it commits/rolls back atomically with the balance update.
    const created = await (async () => {
      try {
        const persist = async (
          client: CreditActivityClient &
            Pick<Prisma.TransactionClient, 'creditTransaction'>,
        ) => {
          const transaction = await client.creditTransaction.create({ data });
          await recordCreditTransactionActivity(client, transaction);
          return transaction;
        };
        return tx ? await persist(tx) : await this.prisma.$transaction(persist);
      } catch (error) {
        if (
          !tx &&
          category === CreditTransactionCategory.BYOK_USAGE &&
          options?.idempotencyKey &&
          error &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === 'P2002'
        ) {
          const existing = await this.prisma.creditTransaction.findFirst({
            where: {
              organizationId,
              isDeleted: false,
              idempotencyKey: options.idempotencyKey,
              category,
            },
          });
          if (existing) return existing;
        }
        throw error;
      }
    })();
    const result = this.normalizeDocument(created);

    await this.cacheInvalidationService.invalidate(
      CACHE_PATTERNS.CREDITS_USAGE(organizationId),
      CACHE_PATTERNS.CREDITS_LAST_PURCHASE_BASELINE(organizationId),
    );

    return result;
  }

  private async readSettlementMetadata(
    organizationId: string,
    options?: CreateTransactionEntryOptions,
    tx?: PrismaTransactionClient,
  ) {
    const reservation = options?.reservationId
      ? await (tx ?? this.prisma).creditReservation.findFirst({
          where: {
            id: options.reservationId,
            organizationId,
            isDeleted: false,
          },
          select: { organizationId: true, brandId: true, metadata: true },
        })
      : null;
    if (options?.reservationId && !reservation)
      throw new BusinessLogicException(
        'Credit settlement reservation is outside the organization',
      );
    return strategyBudgetMetadata(
      organizationId,
      options?.metadata,
      reservation ?? undefined,
    );
  }

  async getOrganizationTransactions(
    organizationId: string,
    limit: number = 100,
    skip: number = 0,
    filters?: {
      brandId?: string;
      category?: string;
      /** Inclusive lower bound on createdAt. */
      createdFrom?: Date;
      /** Exclusive upper bound on createdAt. */
      createdTo?: Date;
      source?: string;
    },
  ): Promise<CreditTransactionsDocument[]> {
    try {
      const brandId = filters?.brandId?.trim();
      const category = filters?.category?.trim();
      const source = filters?.source?.trim();
      const createdFrom = filters?.createdFrom;
      const createdTo = filters?.createdTo;

      const where: Prisma.CreditTransactionWhereInput = {
        isDeleted: false,
        organizationId,
        ...(category ? { category } : {}),
        ...(source ? { source } : {}),
        ...(createdFrom || createdTo
          ? {
              createdAt: {
                ...(createdFrom ? { gte: createdFrom } : {}),
                ...(createdTo ? { lt: createdTo } : {}),
              },
            }
          : {}),
        // Rows written before the brandId column carry it on metadata only.
        ...(brandId
          ? {
              OR: [
                { brandId },
                {
                  metadata: {
                    path: ['brandId'],
                    equals: brandId,
                  } satisfies Prisma.JsonFilter,
                },
              ],
            }
          : {}),
      };
      const results = await this.delegate.findMany({
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        where,
      });
      return this.normalizeDocuments(results as unknown[]);
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} getOrganizationTransactions failed`,
        {
          error,
          filters,
          limit,
          organizationId,
          skip,
        },
      );

      throw error;
    }
  }

  /**
   * The ledger of the wallet this organization spends from: every row written
   * against its billing account, whichever linked organization wrote it, plus
   * this organization's own rows that no account tagged (written before the
   * ledger carried the account). The balance an organization sees is that
   * shared wallet, so a total or usage figure read from the organization's
   * rows alone disagrees with it as soon as two organizations share an account
   * or one moves to another. Rows tagged with an account the organization has
   * left are excluded: they belong to the wallet it no longer spends from.
   */
  private async walletLedgerWhere(
    organizationId: string,
  ): Promise<Prisma.CreditTransactionWhereInput> {
    const scope = await this.resolveWalletBillingAccountScope(organizationId);
    if (!scope) {
      return scopedWhere(organizationId);
    }
    return {
      isDeleted: false,
      OR: [
        scopedWhere(organizationId, { billingAccountId: null }),
        billingAccountScopedWhere(scope),
      ],
    };
  }

  /** When the wallet this organization spends from last reset, or null. */
  async getLatestWalletResetAt(organizationId: string): Promise<Date | null> {
    const reset = await this.delegate.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
      where: {
        ...(await this.walletLedgerWhere(organizationId)),
        category: CreditTransactionCategory.RESET,
      },
    });
    return reset?.createdAt ?? null;
  }

  async getLatestTransactionBeforeDate(
    organizationId: string,
    before: Date,
  ): Promise<CreditTransactionsDocument | null> {
    try {
      const result = await this.delegate.findFirst({
        orderBy: { createdAt: 'desc' },
        where: {
          ...(await this.walletLedgerWhere(organizationId)),
          createdAt: { lt: before },
        },
      });
      return result ? this.normalizeDocument(result) : null;
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} getLatestTransactionBeforeDate failed`,
        {
          before,
          error,
          organizationId,
        },
      );
      throw error;
    }
  }

  async getOrganizationTransactionsInRange(
    organizationId: string,
    startDate: Date,
    endDate: Date,
  ): Promise<CreditTransactionsDocument[]> {
    try {
      const results = await this.delegate.findMany({
        orderBy: { createdAt: 'asc' },
        where: {
          ...(await this.walletLedgerWhere(organizationId)),
          createdAt: { gte: startDate, lte: endDate },
        },
      });
      return this.normalizeDocuments(results as unknown[]);
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} getOrganizationTransactionsInRange failed`,
        {
          endDate,
          error,
          organizationId,
          startDate,
        },
      );
      throw error;
    }
  }

  async getTransactionsByType(
    organizationId: string,
    type: string,
    limit = 100,
  ): Promise<CreditTransactionsDocument[]> {
    try {
      return (await this.delegate.findMany({
        orderBy: { createdAt: 'desc' },
        take: limit,
        where: {
          isDeleted: false,
          organizationId,
          // Stage 4: the transaction-type column is `source` (Prisma); `type`
          // was a Mongo-era name that silently matched nothing.
          source: type,
        },
      })) as unknown as CreditTransactionsDocument[];
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} getTransactionsByType failed`,
        {
          error,
          limit,
          organizationId,
          type,
        },
      );

      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    await this.delegate.update({
      data: { isDeleted: true },
      where: { id },
    });
  }

  async getUsageMetrics(organizationId: string): Promise<{
    currentBalance: number;
    usage7Days: number;
    usage30Days: number;
    trendPercentage: number;
    breakdown: Array<{ source: string; amount: number; count: number }>;
    dailySeries: Array<{ date: string; amount: number }>;
    weeklySeries: Array<{ date: string; amount: number }>;
    monthlySeries: Array<{ date: string; amount: number }>;
  }> {
    try {
      this.logger.debug(`${this.constructorName} getUsageMetrics`, {
        organizationId,
      });

      const balance =
        await this.creditBalanceService.getOrCreateBalance(organizationId);
      const currentBalance = this.readBalanceValue(balance);

      const now = new Date();
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      // Look back a year so monthly/weekly charts have enough buckets.
      const yearAgo = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);

      // Aggregate in the database: a busy organization has tens of thousands of
      // usage rows a year, and only per-day and per-source sums are returned.
      const [dayRows, sourceRows] = await Promise.all([
        this.prisma.$queryRaw<{ amount: number | null; day: string }[]>(
          Prisma.sql`
            SELECT to_char("createdAt", 'YYYY-MM-DD') AS "day",
              SUM(${CREDIT_USAGE_AMOUNT_SQL})::float8 AS "amount"
            FROM "credit_transactions"
            WHERE "organizationId" = ${organizationId} AND "isDeleted" = false
              AND ${CREDIT_USAGE_FILTER_SQL}
              AND "createdAt" >= ${yearAgo}::timestamp
            GROUP BY 1
          `,
        ),
        this.prisma.$queryRaw<
          {
            amount: number | null;
            amount7Days: number | null;
            count: number;
            source: string | null;
          }[]
        >(Prisma.sql`
          SELECT NULLIF("source", '') AS "source",
            SUM(${CREDIT_USAGE_AMOUNT_SQL})::float8 AS "amount",
            COALESCE(SUM(${CREDIT_USAGE_AMOUNT_SQL})
              FILTER (WHERE "createdAt" >= ${sevenDaysAgo}::timestamp), 0)::float8 AS "amount7Days",
            COUNT(*)::int AS "count"
          FROM "credit_transactions"
          WHERE "organizationId" = ${organizationId} AND "isDeleted" = false
            AND ${CREDIT_USAGE_FILTER_SQL}
            AND "createdAt" >= ${thirtyDaysAgo}::timestamp
          GROUP BY 1
        `),
      ]);

      let usage7Days = 0;
      let usage30Days = 0;
      const sourceMap = new Map<string, { amount: number; count: number }>();
      for (const row of sourceRows) {
        const amount = Number(row.amount) || 0;
        usage30Days += amount;
        usage7Days += Number(row.amount7Days) || 0;
        const source = row.source ?? 'Unknown';
        const existing = sourceMap.get(source) ?? { amount: 0, count: 0 };
        sourceMap.set(source, {
          amount: existing.amount + amount,
          count: existing.count + (Number(row.count) || 0),
        });
      }
      const byDay = new Map<string, number>(
        dayRows.map((row) => [row.day, Number(row.amount) || 0]),
      );

      const breakdown = Array.from(sourceMap.entries())
        .map(([source, data]) => ({
          amount: data.amount,
          count: data.count,
          source,
        }))
        .sort((a, b) => b.amount - a.amount);

      const dailyAvg7Days = usage7Days / 7;
      const dailyAvg30Days = usage30Days / 30;
      const trendPercentage =
        dailyAvg30Days > 0
          ? ((dailyAvg7Days - dailyAvg30Days) / dailyAvg30Days) * 100
          : 0;

      return {
        breakdown,
        currentBalance,
        dailySeries: this.buildDailySeries(byDay, now, 30),
        monthlySeries: this.buildMonthlySeries(byDay, now, 12),
        trendPercentage: Math.round(trendPercentage * 100) / 100,
        usage30Days,
        usage7Days,
        weeklySeries: this.buildWeeklySeries(byDay, now, 12),
      };
    } catch (error: unknown) {
      this.logger.error(`${this.constructorName} getUsageMetrics failed`, {
        error,
        organizationId,
      });
      throw error;
    }
  }

  /** Deductions count as positive usage and refunds as negative usage. */
  private toUtcDayKey(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  private startOfUtcDay(date: Date): Date {
    return new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    );
  }

  private buildDailySeries(
    byDay: Map<string, number>,
    now: Date,
    days: number,
  ): Array<{ date: string; amount: number }> {
    const series: Array<{ date: string; amount: number }> = [];
    const start = this.startOfUtcDay(now);

    for (let offset = days - 1; offset >= 0; offset -= 1) {
      const day = new Date(start.getTime() - offset * 24 * 60 * 60 * 1000);
      const key = this.toUtcDayKey(day);
      series.push({ amount: byDay.get(key) ?? 0, date: key });
    }

    return series;
  }

  private buildWeeklySeries(
    byDay: Map<string, number>,
    now: Date,
    weeks: number,
  ): Array<{ date: string; amount: number }> {
    const series: Array<{ date: string; amount: number }> = [];
    const end = this.startOfUtcDay(now);
    // Align week start to Monday UTC.
    const endDay = end.getUTCDay();
    const daysSinceMonday = (endDay + 6) % 7;
    const currentWeekStart = new Date(
      end.getTime() - daysSinceMonday * 24 * 60 * 60 * 1000,
    );

    for (let offset = weeks - 1; offset >= 0; offset -= 1) {
      const weekStart = new Date(
        currentWeekStart.getTime() - offset * 7 * 24 * 60 * 60 * 1000,
      );
      let amount = 0;
      for (let day = 0; day < 7; day += 1) {
        const key = this.toUtcDayKey(
          new Date(weekStart.getTime() + day * 24 * 60 * 60 * 1000),
        );
        amount += byDay.get(key) ?? 0;
      }
      series.push({ amount, date: this.toUtcDayKey(weekStart) });
    }

    return series;
  }

  private buildMonthlySeries(
    byDay: Map<string, number>,
    now: Date,
    months: number,
  ): Array<{ date: string; amount: number }> {
    const series: Array<{ date: string; amount: number }> = [];
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth();

    for (let offset = months - 1; offset >= 0; offset -= 1) {
      const cursor = new Date(Date.UTC(year, month - offset, 1));
      const keyPrefix = cursor.toISOString().slice(0, 7); // YYYY-MM
      let amount = 0;
      for (const [dayKey, dayAmount] of byDay.entries()) {
        if (dayKey.startsWith(keyPrefix)) {
          amount += dayAmount;
        }
      }
      series.push({ amount, date: `${keyPrefix}-01` });
    }

    return series;
  }

  /**
   * Credits in the most recent paid grant (Stripe-backed or a PAYG pack) to
   * the wallet this organization spends from, or null when nothing was ever
   * paid. A shared billing account pays for every organization linked to it,
   * so its grants count wherever they were recorded, the same way the trial
   * exemption counts them. Sizes the paid low-credit alert.
   */
  async getLatestPaidGrantCredits(
    organizationId: string,
  ): Promise<number | null> {
    const scope = await this.resolveWalletBillingAccountScope(organizationId);
    const latest = await this.delegate.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { amount: true },
      where: {
        AND: [
          paidCreditGrantWhere(),
          {
            OR: [
              scopedWhere(organizationId),
              ...(scope ? [billingAccountScopedWhere(scope)] : []),
            ],
          },
        ],
      },
    });
    return latest && Number.isFinite(latest.amount) ? latest.amount : null;
  }

  private async resolveWalletBillingAccountScope(
    organizationId: string,
  ): Promise<BillingAccountScope | null> {
    try {
      return await resolveBillingAccountAccess(organizationId, this.prisma);
    } catch (error: unknown) {
      if (error instanceof NotFoundException) {
        return null;
      }
      throw error;
    }
  }

  async getLastPurchaseBaseline(organizationId: string): Promise<{
    lastPurchaseCredits: number;
    usedSinceLastPurchase: number;
    currentBalance: number;
    usedPercent: number;
    lastPurchaseAt: Date | null;
  }> {
    try {
      this.logger.debug(`${this.constructorName} getLastPurchaseBaseline`, {
        organizationId,
      });

      const balance =
        await this.creditBalanceService.getOrCreateBalance(organizationId);
      const currentBalance = this.readBalanceValue(balance);

      const latestAddDoc = await this.delegate.findFirst({
        orderBy: { createdAt: 'desc' },
        select: {
          amount: true,
          createdAt: true,
        },
        where: {
          category: CreditTransactionCategory.ADD,
          isDeleted: false,
          organizationId,
        },
      });
      const latestAdd = latestAddDoc
        ? this.normalizeDocument(latestAddDoc)
        : null;

      if (!latestAdd) {
        return {
          currentBalance,
          lastPurchaseAt: null,
          lastPurchaseCredits: 0,
          usedPercent: 0,
          usedSinceLastPurchase: 0,
        };
      }

      const lastPurchaseCredits = Math.max(
        Number.isFinite(latestAdd.amount) ? latestAdd.amount : 0,
        0,
      );
      const usedSinceLastPurchase = Math.max(
        lastPurchaseCredits - currentBalance,
        0,
      );
      const usedPercent =
        lastPurchaseCredits > 0
          ? Math.round((usedSinceLastPurchase / lastPurchaseCredits) * 100)
          : 0;

      return {
        currentBalance,
        lastPurchaseAt: latestAdd.createdAt ?? null,
        lastPurchaseCredits,
        usedPercent,
        usedSinceLastPurchase,
      };
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} getLastPurchaseBaseline failed`,
        {
          error,
          organizationId,
        },
      );
      throw error;
    }
  }
}
