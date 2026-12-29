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
/** The bonus for claiming a workspace, keyed by the same Checkout session. */
export const CLAIM_BONUS_REFERENCE_TYPE = 'agent-signup-claim';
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

/** Credits a payment brought: the pack it bought, or the bonus tied to it. */
type PaymentGrant = Pick<
  CreditTransaction,
  'amount' | 'billingAccountId' | 'id' | 'metadata' | 'organizationId'
>;

type MovedCredits = { amount: number; available: number };

/** What one refund or dispute has moved so far, per grant. */
type AdjustmentHistory = {
  hasWithdrawal: boolean;
  isReturned: boolean;
  takenByGrant: ReadonlyMap<string, number>;
};

/** The grant a withdrawal was taken from, as `applyMove` writes it. */
function readGrantId(metadata: unknown): string | undefined {
  if (!metadata || typeof metadata !== 'object') {
    return undefined;
  }
  const { purchaseTransactionId } = metadata as {
    purchaseTransactionId?: unknown;
  };
  return typeof purchaseTransactionId === 'string'
    ? purchaseTransactionId
    : undefined;
}

/**
 * Keeps the credits a payment brought in step with that payment: the pack it
 * bought and the bonus tied to it. A refund or a dispute takes back the unspent
 * part of each, in proportion to the money returned; a dispute that is won
 * gives it back.
 *
 * Only what is left of those grants can move: plan credits, other packs,
 * earned credits and credits held by running work are never touched, so the
 * wallet cannot go below zero. Each refund or dispute tracks what it already
 * took inside the same serializable transaction that moves the balance, so a
 * redelivered event never takes more than the refunded share. It can take the
 * rest of that share, if work has released some of those credits since.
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
    await this.move(input, 'credits.deduct', (grants, tx) =>
      this.withdrawCore(input, grants, tx),
    );
  }

  /** Gives back what a dispute took once it is decided for the business. */
  async restore(input: PaymentAdjustment): Promise<void> {
    await this.move(input, 'credits.refund', (grants, tx) =>
      this.restoreCore(input, grants, tx),
    );
  }

  private async move(
    input: PaymentAdjustment,
    operation: 'credits.deduct' | 'credits.refund',
    work: (
      grants: readonly PaymentGrant[],
      tx: PrismaTransactionClient,
    ) => Promise<readonly MovedCredits[]>,
  ): Promise<void> {
    if (!usesMeteredCredits()) {
      return;
    }
    const organizationId = await this.findPayingOrganization(
      input.checkoutSessionId,
    );
    if (!organizationId) {
      return;
    }

    const moves = await runWithTenantContext({ organizationId }, async () =>
      retryOnCreditConflict(() =>
        this.transactionUtil.runInTransaction(
          async (tx) =>
            work(
              await this.findGrants(
                organizationId,
                input.checkoutSessionId,
                tx,
              ),
              tx,
            ),
          { ...BALANCE_TX_OPTIONS, operation },
        ),
      ),
    );
    const last = moves.at(-1);
    if (!last) {
      return;
    }

    await publishAvailableBalance(
      this.websocketService,
      this.logger,
      organizationId,
      last.available,
    );
    await this.accessBootstrapCacheService.invalidateForOrganization(
      organizationId,
    );
    this.logger.log('payment reversal moved credits', {
      adjustmentId: input.adjustmentId,
      amount: moves.reduce((sum, move) => sum + move.amount, 0),
      organizationId,
    });
  }

  /** The organization the payment's revenue is booked to. */
  private async findPayingOrganization(
    checkoutSessionId: string,
  ): Promise<string | null> {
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
    return payment.organizationId;
  }

  /**
   * What the payment brought, the pack first. Read in the transaction that
   * moves the credits, so a bonus granted at the same time conflicts with it
   * instead of being missed.
   */
  private async findGrants(
    organizationId: string,
    checkoutSessionId: string,
    tx: PrismaTransactionClient,
  ): Promise<PaymentGrant[]> {
    // sql-risk-audit: ignore unbounded-read -- One payment's grants: the pack it bought and at most one bonus.
    return tx.creditTransaction.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        amount: true,
        billingAccountId: true,
        id: true,
        metadata: true,
        organizationId: true,
      },
      where: scopedWhere(organizationId, {
        category: CreditTransactionCategory.ADD,
        OR: [
          { referenceType: { startsWith: PURCHASE_REFERENCE_PREFIX } },
          { referenceType: CLAIM_BONUS_REFERENCE_TYPE },
        ],
        referenceId: checkoutSessionId,
      }),
    });
  }

  private async withdrawCore(
    input: PaymentWithdrawal,
    grants: readonly PaymentGrant[],
    tx: PrismaTransactionClient,
  ): Promise<MovedCredits[]> {
    const history = await this.historyOf(input, grants, tx);
    if (history.isReturned) {
      // The dispute is settled in the business's favor; its opening, when it
      // is delivered late or again, must not take the credits.
      return [];
    }

    const share = Math.min(
      1,
      input.adjustedGrossMinor / input.originalGrossMinor,
    );
    let { hasWithdrawal } = history;
    const moves: MovedCredits[] = [];
    for (const grant of grants) {
      const wallet = await this.walletOf(grant, tx);
      if (!wallet) {
        continue;
      }
      const due =
        Math.round(grant.amount * share) -
        (history.takenByGrant.get(grant.id) ?? 0);
      const amount = Math.max(
        0,
        Math.min(due, await this.unspentOf(grant, wallet, tx)),
      );
      // The first row is written even when nothing is left to take: it is what
      // tells a later bonus that its payment was reversed.
      if (amount === 0 && hasWithdrawal) {
        continue;
      }
      hasWithdrawal = true;
      moves.push(
        await this.applyMove(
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
        ),
      );
    }
    return moves;
  }

  private async restoreCore(
    input: PaymentAdjustment,
    grants: readonly PaymentGrant[],
    tx: PrismaTransactionClient,
  ): Promise<MovedCredits[]> {
    const { isReturned, takenByGrant } = await this.historyOf(
      input,
      grants,
      tx,
    );
    if (isReturned) {
      return [];
    }
    const moves: MovedCredits[] = [];
    for (const grant of grants) {
      const wallet = await this.walletOf(grant, tx);
      if (!wallet) {
        continue;
      }
      // Recorded even when nothing comes back: Stripe does not deliver events
      // in order, and this row is what stops an opening that arrives after the
      // win.
      const amount = isUnexpired(this.retainedOf(grant), new Date())
        ? (takenByGrant.get(grant.id) ?? 0)
        : 0;
      moves.push(
        await this.applyMove(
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
        ),
      );
    }
    return moves;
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
    grant: PaymentGrant,
    wallet: ICreditWalletSnapshot,
    tx: PrismaTransactionClient,
  ): Promise<MovedCredits> {
    const { expiresAt } = this.retainedOf(grant);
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

  /** The wallet the grant was added to, or null once the organization left it. */
  private async walletOf(
    grant: PaymentGrant,
    tx: PrismaTransactionClient,
  ): Promise<ICreditWalletSnapshot | null> {
    const { organizationId } = grant;
    const account = await this.billingAccountsService.resolveForOrganization(
      organizationId,
      tx,
    );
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
  private async historyOf(
    input: PaymentAdjustment,
    grants: readonly PaymentGrant[],
    tx: PrismaTransactionClient,
  ): Promise<AdjustmentHistory> {
    const takenByGrant = new Map<string, number>();
    const organizationId = grants[0]?.organizationId;
    if (!organizationId) {
      return { hasWithdrawal: false, isReturned: false, takenByGrant };
    }
    // sql-risk-audit: ignore unbounded-read -- One refund's or dispute's own rows: a withdrawal and a return per grant, plus one for each later top-up of the share.
    const moves = await tx.creditTransaction.findMany({
      select: { amount: true, metadata: true, referenceType: true },
      where: scopedWhere(organizationId, {
        referenceId: input.adjustmentId,
        referenceType: {
          in: [WITHDRAWAL_REFERENCE_TYPE, RETURN_REFERENCE_TYPE],
        },
      }),
    });
    const withdrawals = moves.filter(
      (move) => move.referenceType === WITHDRAWAL_REFERENCE_TYPE,
    );
    for (const { amount, metadata } of withdrawals) {
      const grantId = readGrantId(metadata);
      if (grantId) {
        takenByGrant.set(grantId, (takenByGrant.get(grantId) ?? 0) + amount);
      }
    }
    return {
      hasWithdrawal: withdrawals.length > 0,
      isReturned: withdrawals.length < moves.length,
      takenByGrant,
    };
  }

  /**
   * What is left of the grant, by the same spending order a plan reset uses.
   * A grant is recognized by its expiry, one exact year after it was made.
   * Held credits are left out: the work that holds them is already running.
   */
  private async unspentOf(
    grant: PaymentGrant,
    wallet: ICreditWalletSnapshot,
    tx: PrismaTransactionClient,
  ): Promise<number> {
    const { expiresAt } = this.retainedOf(grant);
    if (!expiresAt) {
      // Without its expiry the grant cannot be told from other lasting grants.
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

  private retainedOf(grant: PaymentGrant): RetainedCreditGrant {
    const expiresAt = readExpiresAt(grant.metadata);
    return { amount: grant.amount, ...(expiresAt ? { expiresAt } : {}) };
  }
}
