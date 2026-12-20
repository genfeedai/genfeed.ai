import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { publishAvailableBalance } from '@api/collections/credits/services/credit-balance-event.util';
import { computeCycleCredits } from '@api/collections/credits/services/credit-cycle-metrics.util';
import type { CreditCycleWindow } from '@api/collections/credits/services/credit-cycle-window.util';
import { withEarnedAmount } from '@api/collections/credits/services/credit-earned-amount.util';
import { applyCreditRefund } from '@api/collections/credits/services/credit-refund-entry.util';
import {
  assertRefundOrganization,
  findCreditRefundReplay,
} from '@api/collections/credits/services/credit-refund-replay';
import {
  type CreditReservationAdmission,
  CreditReservationService,
} from '@api/collections/credits/services/credit-reservation.service';
import { readResetRetention } from '@api/collections/credits/services/credit-reset-retention.util';
import { retryOnCreditConflict } from '@api/collections/credits/services/credit-transaction-conflict';
import {
  BALANCE_TX_OPTIONS,
  creditTransactionOptions,
} from '@api/collections/credits/services/credit-transaction-options';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { computeCreditUsage } from '@api/collections/credits/services/credit-usage-summary.util';
import { readIsNeverPaid } from '@api/collections/credits/services/never-paid-state.util';
import { readUsageWeek } from '@api/collections/credits/services/usage-week.util';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import {
  BusinessLogicException,
  CreditGrantBillingAccountMismatchException,
  CreditResetSupersededException,
} from '@api/exceptions/business-logic.exception';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import { scopedWhere } from '@api/index';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActivitySource,
  CreditReservationStatus,
  CreditTransactionCategory,
} from '@genfeedai/contracts';
import type {
  IAddCreditsOptions,
  IBindCreditReservationOutputInput,
  ICreditReservation,
  ICreditsUtilsService,
  ICreditUsage,
  ICreditWalletSnapshot,
  ICycleRemainingMetrics,
  IDeductCreditsOptions,
  IPlanUsagePeriod,
  IReleaseCreditReservationInput,
  IReserveCreditsInput,
  IResetCreditsOptions,
  ISettleCreditReservationInput,
} from '@genfeedai/contracts/interfaces/billing';
import { LoggerService } from '@libs/logger/logger.service';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable } from '@nestjs/common';

type DeductCreditsCoreInput = {
  creditsToDeduct: number;
  description: string;
  options: IDeductCreditsOptions | undefined;
  organizationId: string;
  source: ActivitySource;
  url: string;
  userId: string;
};

type AddCreditsCoreInput = {
  creditsToAdd: number;
  description: string;
  expiresAt: Date;
  options: IAddCreditsOptions | undefined;
  organizationId: string;
  source: string;
};

type CreditDeductionResult = {
  newBalance: number;
  wasApplied: boolean;
};

type CreditAdditionResult = CreditDeductionResult & {
  currentBalance: number;
};

/**
 * Metered credits utility service — the real ledger, bound when
 * `usesMeteredCredits()` is true (SaaS cloud or licensed self-host). The
 * `implements ICreditsUtilsService` declaration locks the callable surface so
 * consumers depend on the contract rather than the concrete class.
 */
@Traced()
@Injectable()
export class CreditsUtilsService implements ICreditsUtilsService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly prisma: PrismaService,
    private readonly billingAccountsService: BillingAccountsService,
    private readonly creditBalanceService: CreditBalanceService,
    private readonly creditReservationService: CreditReservationService,
    private readonly creditTransactionsService: CreditTransactionsService,
    private readonly organizationSettingsService: OrganizationSettingsService,
    private readonly websocketService: NotificationsPublisherService,
    private readonly accessBootstrapCacheService: AccessBootstrapCacheService,
    private readonly transactionUtil: TransactionUtil,
  ) {}

  private async markOrganizationAsHavingCredits(
    organizationId: string,
  ): Promise<void> {
    // `OrganizationSetting` has no `isDeleted` column, so `scopedWhere` built a
    // filter Prisma rejects outright — every credit grant that reached this
    // point threw PrismaClientValidationError (API-GENFEED-AI-7T).
    const organizationSettings =
      await this.organizationSettingsService.findOneSelect(
        { organizationId },
        { hasEverHadCredits: true, id: true },
      );

    if (organizationSettings && !organizationSettings.hasEverHadCredits) {
      await this.organizationSettingsService.patch(
        organizationSettings.id.toString(),
        {
          hasEverHadCredits: true,
        },
      );
    }
  }

  // Utitlities
  async deductCreditsFromOrganization(
    organizationId: string,
    userId: string,
    creditsToDeduct: number,
    description: string,
    source: ActivitySource = ActivitySource.SCRIPT,
    options?: IDeductCreditsOptions,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      this.loggerService.log(`${url} deducting credits from organization`, {
        creditsToDeduct,
        description,
        organizationId,
        source,
        userId,
      });

      const organization = await this.prisma.organization.findFirst({
        where: { id: organizationId, isDeleted: false },
        select: { id: true },
      });

      if (!organization) {
        throw new BusinessLogicException('Organization not found');
      }

      const { newBalance, wasApplied } = await retryOnCreditConflict(() =>
        this.transactionUtil.runInTransaction(
          (tx) =>
            this.deductCreditsCore(
              {
                creditsToDeduct,
                description,
                options,
                organizationId,
                source,
                url,
                userId,
              },
              tx,
            ),
          { ...BALANCE_TX_OPTIONS, operation: 'credits.deduct' },
        ),
      );

      if (!wasApplied) {
        this.loggerService.log(`${url} credit deduction already recorded`, {
          idempotencyKey: options?.idempotencyKey,
          organizationId,
        });
        // Replay of an already-applied deduction: the balance and ledger
        // entry are untouched, but a prior attempt may have crashed before
        // reaching cache invalidation below. Invalidate on every replay so a
        // reaper-driven retry (e.g. referrals.service.ts) can't leave the
        // access-bootstrap cache stale. Do not re-emit the websocket balance
        // event or the credits.activity event for a transaction key that was
        // already applied.
        await this.accessBootstrapCacheService.invalidateForOrganization(
          organizationId,
        );
        return;
      }

      const websocketUrl = `/credits/${organizationId}`;
      await this.websocketService.emit(websocketUrl, {
        balance: newBalance,
      });
      await this.accessBootstrapCacheService.invalidateForOrganization(
        organizationId,
      );

      this.loggerService.log(`${url} credits deducted successfully`, {
        creditsDeducted: creditsToDeduct,
        organizationId,
        remainingBalance: newBalance,
        userId,
      });
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed to deduct credits`, {
        creditsToDeduct,
        error,
        organizationId,
        userId,
      });
      throw error;
    }
  }

  private async deductCreditsCore(
    input: DeductCreditsCoreInput,
    tx?: PrismaTransactionClient,
  ): Promise<CreditDeductionResult> {
    const existingByIdempotencyKey = input.options?.idempotencyKey
      ? await this.findTransactionByIdempotencyKey(
          input.options.idempotencyKey,
          tx,
        )
      : null;
    if (existingByIdempotencyKey) {
      return {
        newBalance: existingByIdempotencyKey.balanceAfter ?? 0,
        wasApplied: false,
      };
    }

    if (input.options?.referenceId && input.options.referenceType) {
      const existingTransaction = tx
        ? await tx.creditTransaction.findFirst({
            where: scopedWhere(input.organizationId, {
              category: CreditTransactionCategory.DEDUCT,
              referenceId: input.options.referenceId,
              referenceType: input.options.referenceType,
            }),
          })
        : await this.creditTransactionsService.findOne(
            scopedWhere(input.organizationId, {
              category: CreditTransactionCategory.DEDUCT,
              referenceId: input.options.referenceId,
              referenceType: input.options.referenceType,
            }),
          );

      if (existingTransaction) {
        this.loggerService.log(
          `${input.url} credit deduction already recorded for reference`,
          {
            organizationId: input.organizationId,
            referenceId: input.options.referenceId,
            referenceType: input.options.referenceType,
          },
        );
        return {
          newBalance: await this.getOrganizationCreditsBalance(
            input.organizationId,
            tx,
          ),
          wasApplied: false,
        };
      }
    }

    const lateReservation = await this.findLateReservation(input, tx);
    if (lateReservation?.status === CreditReservationStatus.SETTLED) {
      return {
        newBalance: await this.getOrganizationCreditsBalance(
          input.organizationId,
          tx,
        ),
        wasApplied: false,
      };
    }
    const currentBalance = await this.getOrganizationCreditsBalance(
      input.organizationId,
      tx,
    );
    const maxOverdraftCredits = Math.max(
      0,
      input.options?.maxOverdraftCredits || 0,
    );
    const account = await this.billingAccountsService.resolveForOrganization(
      input.organizationId,
    );
    const snapshot = await this.creditBalanceService.applyDelta(
      input.organizationId,
      {
        balanceDelta: -input.creditsToDeduct,
        billingAccountId: lateReservation?.billingAccountId ?? account.id,
        maxOverdraftCredits,
        trackEarnedSpend: true,
      },
      tx,
      lateReservation?.id,
    );
    const newBalance = snapshot.available;
    await this.creditTransactionsService.createTransactionEntry(
      input.organizationId,
      CreditTransactionCategory.DEDUCT,
      input.creditsToDeduct,
      lateReservation
        ? snapshot.settled + input.creditsToDeduct
        : currentBalance,
      lateReservation ? snapshot.settled : newBalance,
      input.source,
      input.description,
      undefined,
      tx,
      {
        actorUserId: input.userId,
        billingAccountId: lateReservation?.billingAccountId ?? account.id,
        ...(input.options?.brandId ? { brandId: input.options.brandId } : {}),
        ...(input.options?.idempotencyKey
          ? { idempotencyKey: input.options.idempotencyKey }
          : {}),
        ...withEarnedAmount(input.options?.metadata, snapshot.earnedConsumed),
        ...(input.options?.referenceId
          ? { referenceId: input.options.referenceId }
          : {}),
        ...(input.options?.referenceType
          ? { referenceType: input.options.referenceType }
          : {}),
      },
    );

    return { newBalance, wasApplied: true };
  }

  private async findLateReservation(
    input: DeductCreditsCoreInput,
    tx?: PrismaTransactionClient,
  ) {
    // Old late-job payloads acquire their reservation reference in the worker.
    // Pin late charges to the original wallet and reject a still-live hold.
    const lateReservation =
      input.options?.referenceType === 'credit_reservation' &&
      input.options.referenceId
        ? await (tx ?? this.prisma).creditReservation.findFirst({
            where: {
              id: input.options.referenceId,
              organizationId: input.organizationId,
              isDeleted: false,
            },
          })
        : null;
    const expectedLateActor =
      lateReservation?.actorUserId ??
      (lateReservation?.workloadId
        ? (
            await (tx ?? this.prisma).ingredient.findFirst({
              where: {
                id: lateReservation.workloadId,
                organizationId: input.organizationId,
                isDeleted: false,
              },
              select: { userId: true },
            })
          )?.userId
        : null);
    if (
      input.options?.referenceType === 'credit_reservation' &&
      (!lateReservation ||
        lateReservation.amount !== input.creditsToDeduct ||
        expectedLateActor !== input.userId ||
        lateReservation.status === CreditReservationStatus.RESERVED)
    ) {
      throw new BusinessLogicException(
        'Late charge does not match an ended media reservation',
      );
    }
    return lateReservation;
  }

  async checkOrganizationCreditsAvailable(
    organizationId: string,
    requiredCredits: number,
  ): Promise<boolean> {
    const currentBalance =
      await this.getOrganizationCreditsBalance(organizationId);

    return currentBalance >= requiredCredits;
  }

  async getOrganizationCreditsBalance(
    organizationId: string,
    tx?: PrismaTransactionClient,
  ): Promise<number> {
    const snapshot = await this.getWalletSnapshot(organizationId, tx);
    return snapshot.available;
  }

  async getWalletSnapshot(
    organizationId: string,
    tx?: PrismaTransactionClient,
  ): Promise<ICreditWalletSnapshot> {
    const account =
      await this.billingAccountsService.resolveForOrganization(organizationId);

    const balance = await this.creditBalanceService.getOrCreateBalance(
      organizationId,
      tx,
      account.id,
    );
    return {
      ...this.creditBalanceService.toSnapshot(balance),
      organizationId,
    };
  }

  private async getBillingWalletSnapshot(
    organizationId: string,
    tx?: PrismaTransactionClient,
  ): Promise<ICreditWalletSnapshot & { billingAccountId: string }> {
    const wallet = await this.getWalletSnapshot(organizationId, tx);
    if (!wallet.billingAccountId) {
      throw new BusinessLogicException('Billing account wallet not found');
    }
    return { ...wallet, billingAccountId: wallet.billingAccountId };
  }

  async reserveCredits(
    input: IReserveCreditsInput,
    admission?: CreditReservationAdmission,
  ): Promise<ICreditReservation> {
    const account = await this.billingAccountsService.resolveForOrganization(
      input.organizationId,
    );
    const request = {
      ...input,
      billingAccountId: account.id,
    };
    const reservation = admission
      ? await this.creditReservationService.reserve(request, admission)
      : await this.creditReservationService.reserve(request);
    await this.publishBalance(input.organizationId);
    return reservation;
  }

  async settleReservation(
    input: ISettleCreditReservationInput,
  ): Promise<ICreditWalletSnapshot> {
    const snapshot = await this.creditReservationService.settle(input);
    await this.publishBalance(input.organizationId, snapshot.available);
    return snapshot;
  }

  async releaseReservation(
    input: IReleaseCreditReservationInput,
  ): Promise<ICreditWalletSnapshot> {
    const snapshot = await this.creditReservationService.release(input);
    await this.publishBalance(input.organizationId, snapshot.available);
    return snapshot;
  }

  private publishBalance(organizationId: string, available?: number) {
    return publishAvailableBalance(
      this.websocketService,
      this.loggerService,
      organizationId,
      available ?? (() => this.getOrganizationCreditsBalance(organizationId)),
    );
  }

  async bindReservationOutput(
    input: IBindCreditReservationOutputInput,
  ): Promise<ICreditReservation> {
    return this.creditReservationService.bindOutput(input);
  }

  async findReservationForWorkload(input: {
    organizationId: string;
    workloadId: string;
    workloadType: string;
  }): Promise<ICreditReservation | null> {
    return this.creditReservationService.findByWorkload(input);
  }

  async addOrganizationCreditsWithExpiration(
    organizationId: string,
    creditsToAdd: number,
    source: string,
    description: string,
    expiresAt: Date,
    options?: IAddCreditsOptions,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      this.loggerService.log(`${url} adding credits with expiration`, {
        creditsToAdd,
        description,
        expiresAt,
        organizationId,
        source,
      });

      // Get organization to verify it exists
      const organization = await this.prisma.organization.findFirst({
        where: { id: organizationId, isDeleted: false },
        select: { id: true },
      });

      if (!organization) {
        throw new BusinessLogicException('Organization not found');
      }

      const { currentBalance, newBalance, wasApplied } =
        await this.addCreditsWithRetry({
          creditsToAdd,
          description,
          expiresAt,
          options,
          organizationId,
          source,
        });

      await this.publishCreditAddition(organizationId, creditsToAdd, {
        currentBalance,
        newBalance,
        wasApplied,
      });

      this.loggerService.log(`${url} credits added successfully`, {
        creditsAdded: creditsToAdd,
        expiresAt,
        newBalance,
        organizationId,
        previousBalance: currentBalance,
        source,
      });
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed to add credits`, {
        creditsToAdd,
        error,
        organizationId,
        source,
      });
      throw error;
    }
  }

  async addPromotionalCreditsInTransaction(
    input: AddCreditsCoreInput,
    tx: PrismaTransactionClient,
  ): Promise<CreditAdditionResult> {
    return this.addCreditsCore(input, tx);
  }

  async publishCreditAddition(
    organizationId: string,
    creditsToAdd: number,
    result: CreditAdditionResult,
  ): Promise<void> {
    if (creditsToAdd > 0)
      await this.markOrganizationAsHavingCredits(organizationId);
    if (result.wasApplied) {
      await this.websocketService.emit(`/credits/${organizationId}`, {
        balance: result.newBalance,
      });
    }
    await this.accessBootstrapCacheService.invalidateForOrganization(
      organizationId,
    );
  }

  private async addCreditsWithRetry(
    input: AddCreditsCoreInput,
  ): Promise<CreditAdditionResult> {
    return retryOnCreditConflict(() =>
      this.transactionUtil.runInTransaction(
        (tx) => this.addCreditsCore(input, tx),
        { ...BALANCE_TX_OPTIONS, operation: 'credits.add' },
      ),
    );
  }

  private async addCreditsCore(
    input: AddCreditsCoreInput,
    tx?: PrismaTransactionClient,
  ): Promise<CreditAdditionResult> {
    const existing = input.options?.idempotencyKey
      ? await this.findTransactionByIdempotencyKey(
          input.options.idempotencyKey,
          tx,
        )
      : null;
    if (existing) {
      return {
        currentBalance: existing.balanceAfter ?? 0,
        newBalance: existing.balanceAfter ?? 0,
        wasApplied: false,
      };
    }

    const wallet = await this.getBillingWalletSnapshot(
      input.organizationId,
      tx,
    );
    this.assertGrantBillingAccount(wallet.billingAccountId, input.options);
    const currentBalance = wallet.available;
    const newBalance = currentBalance + input.creditsToAdd;
    const newSettledBalance = wallet.settled + input.creditsToAdd;
    // The row names the wallet it landed in, so every organization sharing the
    // billing account reads it in its cycle totals.
    const transactionOptions = {
      ...creditTransactionOptions(input.options),
      billingAccountId: wallet.billingAccountId,
    };

    await this.creditBalanceService.updateBalance(
      input.organizationId,
      newSettledBalance,
      wallet.billingAccountId,
      tx,
    );
    await this.creditTransactionsService.createTransactionEntry(
      input.organizationId,
      CreditTransactionCategory.ADD,
      input.creditsToAdd,
      currentBalance,
      newBalance,
      input.source,
      input.description,
      input.expiresAt,
      tx,
      transactionOptions,
    );

    return { currentBalance, newBalance, wasApplied: true };
  }

  /**
   * A caller that verified the organization's billing account before deciding
   * to grant (the Stripe webhook path) pins the grant to that account. The
   * check runs inside the ledger transaction, after the wallet resolves, so a
   * relink in between aborts the write instead of crediting the new account.
   */
  private assertGrantBillingAccount(
    walletBillingAccountId: string,
    options: IAddCreditsOptions | undefined,
  ): void {
    if (
      options?.billingAccountId &&
      options.billingAccountId !== walletBillingAccountId
    ) {
      throw new CreditGrantBillingAccountMismatchException(
        options.billingAccountId,
        walletBillingAccountId,
      );
    }
  }

  private findTransactionByIdempotencyKey(
    idempotencyKey: string,
    tx?: PrismaTransactionClient,
  ) {
    const where = { idempotencyKey, isDeleted: false };
    const client = tx ?? this.prisma;
    // Active credit-ledger idempotency keys are globally unique, so replay
    // detection must follow that database invariant across organizations.
    return crossOrgUnsafe(
      async () =>
        // tenant-scope-ignore: global idempotency-key uniqueness, deliberately cross-organization
        await client.creditTransaction.findFirst({ where }),
    );
  }

  async refundOrganizationCredits(
    organizationId: string,
    creditsToRefund: number,
    source: string,
    description: string,
    expiresAt: Date,
    options?: IAddCreditsOptions,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      this.loggerService.log(`${url} refunding credits`, {
        creditsToRefund,
        description,
        expiresAt,
        organizationId,
        source,
      });

      await assertRefundOrganization(this.prisma, organizationId);

      // Core refund logic always runs inside the required serializable transaction.
      const refundCore = async (tx?: PrismaTransactionClient) => {
        const replay = await findCreditRefundReplay(
          tx ?? this.prisma,
          organizationId,
          options?.idempotencyKey,
        );
        if (replay) return replay;
        const wallet = await this.getBillingWalletSnapshot(organizationId, tx);
        return applyCreditRefund(
          this.creditBalanceService,
          this.creditTransactionsService,
          {
            creditsToRefund,
            description,
            expiresAt,
            options,
            organizationId,
            source,
            wallet,
          },
          tx,
        );
      };

      const { currentBalance, newBalance, wasApplied } =
        await retryOnCreditConflict(() =>
          this.transactionUtil.runInTransaction((tx) => refundCore(tx), {
            ...BALANCE_TX_OPTIONS,
            operation: 'credits.refund',
          }),
        );

      if (!wasApplied) return;

      // Balance is persisted to the credit-balance table above (epic #735,
      // Phase C — no legacy auth provider identity write-back).
      const websocketUrl = `/credits/${organizationId}`;
      await this.websocketService.emit(websocketUrl, {
        balance: newBalance,
      });

      this.loggerService.log(`${url} successfully refunded credits`, {
        creditsToRefund,
        newBalance,
        oldBalance: currentBalance,
        organizationId,
      });
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed to refund credits`, {
        creditsToRefund,
        error,
        organizationId,
        source,
      });
      throw error;
    }
  }

  async getOrganizationCreditsWithExpiration(organizationId: string): Promise<{
    total: number;
    credits: Array<{
      balance: number;
      expiresAt?: Date;
      source?: string;
      createdAt?: Date;
    }>;
  }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      // Get current balance
      const total = await this.getOrganizationCreditsBalance(organizationId);

      // Get credit transactions for context
      const transactions =
        await this.creditTransactionsService.getOrganizationTransactions(
          organizationId,
          100,
        );

      return {
        credits: transactions.map((entry) => ({
          balance: entry.amount,
          createdAt: (entry as { createdAt?: Date }).createdAt,
          expiresAt: entry.expiresAt,
          source: entry.source ?? undefined,
        })),
        total,
      };
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed to get credits with expiration`, {
        error,
        organizationId,
      });
      throw error;
    }
  }

  /**
   * Plan usage from the wallet's ledger: the subscription period, else since
   * the last reset. It reads the same billing-account wallet `currentBalance`
   * comes from, so the total, the usage and the balance reconcile.
   */
  async getCycleRemainingMetrics(
    organizationId: string,
    cycleWindow: CreditCycleWindow | null,
    currentBalance: number,
  ): Promise<ICycleRemainingMetrics> {
    const latestResetAt = cycleWindow
      ? null
      : await this.creditTransactionsService.getLatestWalletResetAt(
          organizationId,
        );
    const cycleStartAt =
      cycleWindow?.cycleStartAt ?? latestResetAt ?? new Date(0);
    const cycleEndAt = cycleWindow?.cycleEndAt ?? new Date();
    const previousTransaction =
      await this.creditTransactionsService.getLatestTransactionBeforeDate(
        organizationId,
        cycleStartAt,
      );

    const cycleTransactions =
      await this.creditTransactionsService.getOrganizationTransactionsInRange(
        organizationId,
        cycleStartAt,
        cycleEndAt,
      );

    const { cycleTotal, cycleUsed } = computeCycleCredits(
      previousTransaction?.balanceAfter ?? 0,
      cycleTransactions,
    );
    const remainingPercentRaw =
      cycleTotal > 0 ? (currentBalance / cycleTotal) * 100 : 0;
    const remainingPercent = Math.max(
      0,
      Math.min(100, Math.round(remainingPercentRaw * 100) / 100),
    );

    return { cycleTotal, cycleUsed, remainingPercent };
  }

  /**
   * Reads the wallet with the rule a reset applies: plan credits are spent
   * first, so what a reset would keep is extra usage and the rest is plan.
   */
  async getCreditUsage(
    organizationId: string,
    planPeriod: IPlanUsagePeriod | null,
  ): Promise<ICreditUsage> {
    const wallet = await this.getWalletSnapshot(organizationId);
    if (!planPeriod) {
      return computeCreditUsage({ plan: null, wallet });
    }
    // Credits held by running generations count as spent already.
    const retention = await readResetRetention(
      this.prisma,
      organizationId,
      wallet.available - wallet.earned,
    );
    const usageWeek = readUsageWeek(retention.lastReset?.metadata);
    return computeCreditUsage({
      plan: {
        ...planPeriod,
        ...(usageWeek
          ? { period: 'week' as const, resetsAt: usageWeek.weekEndsAt }
          : {}),
        planCredits: retention.lastReset?.amount ?? planPeriod.planCredits,
        retainedCredits: retention.total,
      },
      wallet,
    });
  }

  async resetOrganizationCredits(
    organizationId: string,
    newCreditAmount: number,
    source: string,
    description: string,
    options?: IResetCreditsOptions,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      this.loggerService.log(`${url} resetting credits for organization`, {
        description,
        newCreditAmount,
        organizationId,
        source,
      });

      // Get organization to verify it exists
      const organization = await this.prisma.organization.findFirst({
        where: { id: organizationId, isDeleted: false },
        select: { id: true },
      });

      if (!organization) {
        throw new BusinessLogicException('Organization not found');
      }

      // Core reset logic always runs inside the required serializable transaction.
      // One rule for the first payment, every renewal and a plan change: the plan
      // allocation is replaced, so its unspent credits drop. Earned credits and
      // the unspent, unexpired credits that did not come from the plan (top-ups,
      // promotions, referral rewards) stay on top of the new allocation.
      const resetCore = async (tx?: PrismaTransactionClient) => {
        const wallet = await this.getBillingWalletSnapshot(organizationId, tx);
        this.assertGrantBillingAccount(wallet.billingAccountId, options);
        const currentBalance = wallet.available;
        const retention = await readResetRetention(
          tx ?? this.prisma,
          organizationId,
          wallet.settled - wallet.earned,
        );
        if (
          options?.replacesResetId &&
          retention.lastReset?.id !== options.replacesResetId
        ) {
          throw new CreditResetSupersededException(options.replacesResetId);
        }
        const balanceAfterReset =
          newCreditAmount + wallet.earned + retention.total;

        // Credits held by running generations are already counted in the
        // balance. A reset that lands during one must not fail because the new
        // amount is smaller than the hold.
        await this.creditBalanceService.updateBalance(
          organizationId,
          balanceAfterReset,
          wallet.billingAccountId,
          tx,
          { maxOverdraftCredits: wallet.held },
        );
        await this.creditTransactionsService.createTransactionEntry(
          organizationId,
          CreditTransactionCategory.RESET,
          newCreditAmount,
          currentBalance,
          balanceAfterReset,
          source,
          description,
          undefined,
          tx,
          {
            billingAccountId: wallet.billingAccountId,
            ...(options?.referenceId
              ? { referenceId: options.referenceId }
              : {}),
            ...(options?.referenceType
              ? { referenceType: options.referenceType }
              : {}),
            metadata: { ...options?.metadata, ...retention.metadata },
          },
        );

        return { balanceAfterReset, currentBalance };
      };

      // The reset now reads the ledger, so a serializable conflict with a
      // concurrent write is possible and is retried like a credit addition.
      const { balanceAfterReset, currentBalance } = await retryOnCreditConflict(
        () =>
          this.transactionUtil.runInTransaction((tx) => resetCore(tx), {
            ...BALANCE_TX_OPTIONS,
            operation: 'credits.reset',
          }),
      );

      if (newCreditAmount > 0) {
        await this.markOrganizationAsHavingCredits(organizationId);
      }

      // Balance is persisted to the credit-balance table above (epic #735,
      // Phase C — no legacy auth provider identity write-back).
      const websocketUrl = `/credits/${organizationId}`;
      await this.websocketService.emit(websocketUrl, {
        balance: balanceAfterReset,
      });
      await this.accessBootstrapCacheService.invalidateForOrganization(
        organizationId,
      );

      this.loggerService.log(`${url} credits reset successfully`, {
        description,
        newBalance: balanceAfterReset,
        organizationId,
        previousBalance: currentBalance,
        source,
      });
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed to reset credits`, {
        error,
        newCreditAmount,
        organizationId,
        source,
      });
      throw error;
    }
  }

  /** Whether the organization never paid (see `readIsNeverPaid`). */
  isNeverPaid(organizationId: string): Promise<boolean> {
    return readIsNeverPaid(this.prisma, organizationId);
  }
}
