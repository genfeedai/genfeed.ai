import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { publishAvailableBalance } from '@api/collections/credits/services/credit-balance-event.util';
import {
  isUnexpired,
  type RetainedCreditGrant,
  readExpiresAt,
  readResetRetention,
} from '@api/collections/credits/services/credit-reset-retention.util';
import { retryOnCreditConflict } from '@api/collections/credits/services/credit-transaction-conflict';
import { BALANCE_TX_OPTIONS } from '@api/collections/credits/services/credit-transaction-options';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import {
  type PrismaTransactionClient,
  TransactionUtil,
} from '@api/helpers/utils/transaction/transaction.util';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { usesMeteredCredits } from '@genfeedai/config';
import {
  ActivitySource,
  CreditTransactionCategory,
} from '@genfeedai/contracts';
import type { ICreditWalletSnapshot } from '@genfeedai/contracts/interfaces/billing';
import type { CreditTransaction } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Every credit pack grant is keyed by the Checkout session that paid for it. */
const PURCHASE_REFERENCE_PREFIX = 'stripe-checkout-session:';
/** Credits taken back; `referenceId` is the refund or dispute. */
export const WITHDRAWAL_REFERENCE_TYPE = 'payment-reversal';
/** Credits returned after the dispute was won; same `referenceId`. */
export const RETURN_REFERENCE_TYPE = 'payment-reversal-return';

type PaymentAdjustment = {
  /** Stable id of the refund or dispute, the same on every redelivery. */
  adjustmentId: string;
  checkoutSessionId: string;
};

type PaymentWithdrawal = PaymentAdjustment & {
  /** How much of the payment this refund or dispute has reversed so far. */
  adjustedGrossMinor: number;
  originalGrossMinor: number;
};

type PurchaseGrant = Pick<
  CreditTransaction,
  'amount' | 'billingAccountId' | 'id' | 'metadata' | 'organizationId'
>;

type MovedCredits = { amount: number; available: number };

/**
 * Keeps a credit pack in step with the payment that bought it. A refund or a
 * dispute takes back the unspent part of that pack, in proportion to the money
 * returned; a dispute that is won gives it back.
 *
 * Only what is left of that one pack can move: plan credits, other packs,
 * earned credits and credits held by running work are never touched, so the
 * wallet cannot go below zero. Each refund or dispute tracks what it already
 * took inside the same serializable transaction that moves the balance, so a
 * redelivered event never takes more than the refunded share. It can take the
 * rest of that share, if work has released credits of the pack since.
 */
@Traced()
@Injectable()
export class CreditPaymentReversalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billingAccountsService: BillingAccountsService,
    private readonly creditBalanceService: CreditBalanceService,
    private readonly creditTransactionsService: CreditTransactionsService,
    private readonly transactionUtil: TransactionUtil,
    private readonly websocketService: NotificationsPublisherService,
    private readonly accessBootstrapCacheService: AccessBootstrapCacheService,
    private readonly logger: LoggerService,
  ) {}

  /** Takes back the unspent credits of a refunded or disputed payment. */
  async withdraw(input: PaymentWithdrawal): Promise<void> {
    if (!(input.adjustedGrossMinor > 0) || !(input.originalGrossMinor > 0)) {
      return;
    }
    await this.move(input, 'credits.deduct', (grant, tx) =>
      this.withdrawCore(input, grant, tx),
    );
  }

  /** Gives back what a dispute took once it is decided for the business. */
  async restore(input: PaymentAdjustment): Promise<void> {
    await this.move(input, 'credits.refund', (grant, tx) =>
      this.restoreCore(input, grant, tx),
    );
  }

  private async move(
    input: PaymentAdjustment,
    operation: 'credits.deduct' | 'credits.refund',
    work: (
      grant: PurchaseGrant,
      tx: PrismaTransactionClient,
    ) => Promise<MovedCredits | null>,
  ): Promise<void> {
    if (!usesMeteredCredits()) {
      return;
    }
    const grant = await this.findPurchaseGrant(input.checkoutSessionId);
    if (!grant) {
      return;
    }
    const { organizationId } = grant;

    const moved = await runWithTenantContext({ organizationId }, async () =>
      retryOnCreditConflict(() =>
        this.transactionUtil.runInTransaction((tx) => work(grant, tx), {
          ...BALANCE_TX_OPTIONS,
          operation,
        }),
      ),
    );
    if (!moved) {
      return;
    }

    await publishAvailableBalance(
      this.websocketService,
      this.logger,
      organizationId,
      moved.available,
    );
    await this.accessBootstrapCacheService.invalidateForOrganization(
      organizationId,
    );
    this.logger.log('payment reversal moved credits', {
      adjustmentId: input.adjustmentId,
      amount: moved.amount,
      organizationId,
    });
  }

  /** The grant the payment bought, in the organization its revenue is booked to. */
  private async findPurchaseGrant(
    checkoutSessionId: string,
  ): Promise<PurchaseGrant | null> {
    // tenant-scope-ignore: the signed Stripe payment id establishes the organization scope
    const payment = await this.prisma.billingRevenueEvent.findFirst({
      select: { organizationId: true },
      where: { isDeleted: false, stripeObjectId: checkoutSessionId },
    });
    if (!payment) {
      this.logger.warn('payment reversal skipped: the payment has no revenue', {
        checkoutSessionId,
      });
      return null;
    }
    return this.prisma.creditTransaction.findFirst({
      select: {
        amount: true,
        billingAccountId: true,
        id: true,
        metadata: true,
        organizationId: true,
      },
      where: scopedWhere(payment.organizationId, {
        category: CreditTransactionCategory.ADD,
        referenceId: checkoutSessionId,
        referenceType: { startsWith: PURCHASE_REFERENCE_PREFIX },
      }),
    });
  }

  private async withdrawCore(
    input: PaymentWithdrawal,
    grant: PurchaseGrant,
    tx: PrismaTransactionClient,
  ): Promise<MovedCredits | null> {
    const wallet = await this.walletOf(grant, tx);
    if (!wallet) {
      return null;
    }
    const { isReturned, taken } = await this.movedSoFar(input, grant, tx);
    if (isReturned) {
      // The dispute is settled in the business's favor; its opening, when it
      // is delivered late or again, must not take the credits.
      return null;
    }

    const share = Math.min(
      1,
      input.adjustedGrossMinor / input.originalGrossMinor,
    );
    const due = Math.round(grant.amount * share) - taken;
    const amount = Math.min(due, await this.unspentOf(grant, wallet, tx));
    if (!(amount > 0)) {
      return null;
    }
    return this.applyMove(
      {
        amount,
        balanceDelta: -amount,
        category: CreditTransactionCategory.EXPIRE,
        description: 'Payment refunded or disputed',
        referenceId: input.adjustmentId,
        referenceType: WITHDRAWAL_REFERENCE_TYPE,
      },
      grant,
      wallet,
      tx,
    );
  }

  private async restoreCore(
    input: PaymentAdjustment,
    grant: PurchaseGrant,
    tx: PrismaTransactionClient,
  ): Promise<MovedCredits | null> {
    const wallet = await this.walletOf(grant, tx);
    if (!wallet) {
      return null;
    }
    const { isReturned, taken } = await this.movedSoFar(input, grant, tx);
    if (isReturned) {
      return null;
    }
    // Recorded even when nothing comes back: Stripe does not deliver events in
    // order, and this row is what stops an opening that arrives after the win.
    const amount = isUnexpired(this.packOf(grant), new Date()) ? taken : 0;
    return this.applyMove(
      {
        amount,
        balanceDelta: amount,
        category: CreditTransactionCategory.ADD,
        description: 'Payment dispute resolved',
        referenceId: input.adjustmentId,
        referenceType: RETURN_REFERENCE_TYPE,
      },
      grant,
      wallet,
      tx,
    );
  }

  private async applyMove(
    move: {
      amount: number;
      balanceDelta: number;
      category: CreditTransactionCategory;
      description: string;
      referenceId: string;
      referenceType: string;
    },
    grant: PurchaseGrant,
    wallet: ICreditWalletSnapshot,
    tx: PrismaTransactionClient,
  ): Promise<MovedCredits> {
    const { expiresAt } = this.packOf(grant);
    const after = await this.creditBalanceService.applyDelta(
      grant.organizationId,
      {
        balanceDelta: move.balanceDelta,
        billingAccountId: wallet.billingAccountId,
      },
      tx,
    );
    await this.creditTransactionsService.createTransactionEntry(
      grant.organizationId,
      move.category,
      move.amount,
      wallet.available,
      after.available,
      ActivitySource.PAYMENT_REVERSAL,
      move.description,
      expiresAt ? new Date(expiresAt) : undefined,
      tx,
      {
        billingAccountId: wallet.billingAccountId ?? undefined,
        metadata: { purchaseTransactionId: grant.id },
        referenceId: move.referenceId,
        referenceType: move.referenceType,
      },
    );
    return { amount: move.amount, available: after.available };
  }

  /** The wallet the pack was added to, or null once the organization left it. */
  private async walletOf(
    grant: PurchaseGrant,
    tx: PrismaTransactionClient,
  ): Promise<ICreditWalletSnapshot | null> {
    const { organizationId } = grant;
    const account =
      await this.billingAccountsService.resolveForOrganization(organizationId);
    if (grant.billingAccountId && grant.billingAccountId !== account.id) {
      this.logger.warn(
        'payment reversal skipped: the organization changed billing account',
        { organizationId, purchaseTransactionId: grant.id },
      );
      return null;
    }
    const balance = await this.creditBalanceService.getOrCreateBalance(
      organizationId,
      tx,
      account.id,
    );
    return this.creditBalanceService.toSnapshot(balance);
  }

  /** What this refund or dispute already took, and whether its win was booked. */
  private async movedSoFar(
    input: PaymentAdjustment,
    grant: PurchaseGrant,
    tx: PrismaTransactionClient,
  ): Promise<{ isReturned: boolean; taken: number }> {
    const moves = await tx.creditTransaction.groupBy({
      by: ['referenceType'],
      _sum: { amount: true },
      where: scopedWhere(grant.organizationId, {
        referenceId: input.adjustmentId,
        referenceType: {
          in: [WITHDRAWAL_REFERENCE_TYPE, RETURN_REFERENCE_TYPE],
        },
      }),
    });
    const moveOf = (referenceType: string) =>
      moves.find((move) => move.referenceType === referenceType);
    return {
      isReturned: moveOf(RETURN_REFERENCE_TYPE) !== undefined,
      taken: moveOf(WITHDRAWAL_REFERENCE_TYPE)?._sum.amount ?? 0,
    };
  }

  /**
   * What is left of the pack, by the same spending order a plan reset uses.
   * A pack is recognized by its expiry, one exact year after its purchase.
   * Held credits are left out: the work that holds them is already running.
   */
  private async unspentOf(
    grant: PurchaseGrant,
    wallet: ICreditWalletSnapshot,
    tx: PrismaTransactionClient,
  ): Promise<number> {
    const { expiresAt } = this.packOf(grant);
    if (!expiresAt) {
      // Without its expiry the pack cannot be told from other lasting grants.
      return 0;
    }
    const { grants } = await readResetRetention(
      tx,
      grant.organizationId,
      wallet.available - wallet.earned,
    );
    return grants
      .filter((retained) => retained.expiresAt === expiresAt)
      .reduce((sum, retained) => sum + retained.amount, 0);
  }

  private packOf(grant: PurchaseGrant): RetainedCreditGrant {
    const expiresAt = readExpiresAt(grant.metadata);
    return { amount: grant.amount, ...(expiresAt ? { expiresAt } : {}) };
  }
}
