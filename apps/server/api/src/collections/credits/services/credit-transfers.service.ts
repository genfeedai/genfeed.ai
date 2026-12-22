import { randomUUID } from 'node:crypto';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { isCreditTransactionConflict } from '@api/collections/credits/services/credit-transaction-conflict';
import { BALANCE_TX_OPTIONS } from '@api/collections/credits/services/credit-transaction-options';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { readCreditTransferMetadata } from '@api/collections/credits/services/credit-transfer-metadata.util';
import { isPrismaUniqueConstraintError } from '@api/collections/shared/slug-allocation.util';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import {
  type PrismaTransactionClient,
  TransactionUtil,
} from '@api/helpers/utils/transaction/transaction.util';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { usesMeteredCredits } from '@genfeedai/config';
import { CreditTransactionCategory } from '@genfeedai/contracts';
import {
  CREATOR_PAYMENT_FEE_BPS,
  CREATOR_PAYMENT_REFERENCE_TYPE,
} from '@genfeedai/contracts/constants';
import type {
  ICreditTransferInput,
  ICreditTransferLedgerMetadata,
  ICreditTransferResult,
  ICreditWalletSnapshot,
} from '@genfeedai/contracts/interfaces/billing';
import type { CreditTransaction } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Largest single creator payment, in credits. */
const MAX_CREDIT_TRANSFER_AMOUNT = 100_000;
const MAX_TRANSFER_ATTEMPTS = 5;
const TRANSFER_RETRY_BACKOFF_MS = 25;
const MAX_MESSAGE_LENGTH = 280;

type TransferAmounts = {
  feeAmount: number;
  grossAmount: number;
  netAmount: number;
};

type TransferLeg = 'in' | 'out';

/** The payer's result, plus the creator's balance to publish to the creator only. */
type TransferOutcome = {
  payeeBalanceAfter: number | null;
  result: ICreditTransferResult;
};

/** Fee withheld from a gross amount, rounded down to whole credits. */
function creatorPaymentFee(grossAmount: number): number {
  return Math.floor((grossAmount * CREATOR_PAYMENT_FEE_BPS) / 10_000);
}

/**
 * Moves credits from one organization to another (tips, creator
 * subscriptions, unlocks), exactly once.
 *
 * A transfer is two ledger rows written in one serializable transaction: a
 * `transfer-out` on the payer and a `transfer-in` on the creator, sharing
 * `referenceId` (the transfer id) and `referenceType`. The payer's debit goes
 * through the same conditional wallet update every spend uses, so concurrent
 * transfers can never overdraw it. The creator's credit is marked earned: it
 * never expires and survives plan resets.
 *
 * This is the one service allowed to write two organizations' wallets. Each
 * leg runs in its own organization's tenant context, so every query still
 * carries the organization it touches.
 */
@Traced()
@Injectable()
export class CreditTransfersService {
  constructor(
    private readonly billingAccountsService: BillingAccountsService,
    private readonly creditBalanceService: CreditBalanceService,
    private readonly creditTransactionsService: CreditTransactionsService,
    private readonly transactionUtil: TransactionUtil,
    private readonly websocketService: NotificationsPublisherService,
    private readonly accessBootstrapCacheService: AccessBootstrapCacheService,
    private readonly logger: LoggerService,
  ) {}

  async transfer(input: ICreditTransferInput): Promise<ICreditTransferResult> {
    this.assertTransferable(input);
    const amounts = this.toAmounts(input.amount);
    // Read before the transaction opens: the ledger service queries on its own
    // connection, which an open transaction must never wait for. A failed read
    // is raised only for a new transfer, never for a replay.
    const [paidCheck] = await Promise.allSettled([
      this.hasPaidForCredits(input.payerOrganizationId),
    ]);

    const { payeeBalanceAfter, result } = await this.runWithRetry((tx) =>
      this.transferCore(input, amounts, paidCheck, tx),
    );

    if (result.wasApplied) {
      await this.publishBalances(result, payeeBalanceAfter);
      this.logger.log('credit transfer applied', {
        grossAmount: result.grossAmount,
        kind: result.kind,
        payeeOrganizationId: result.payeeOrganizationId,
        payerOrganizationId: result.payerOrganizationId,
        transferId: result.transferId,
      });
    }

    return result;
  }

  private assertTransferable(input: ICreditTransferInput): void {
    if (!usesMeteredCredits()) {
      throw new BusinessLogicException(
        'Credit payments need metered credits on this deployment',
        undefined,
        'CREDIT_TRANSFER_UNAVAILABLE',
      );
    }
    if (!input.payerOrganizationId || !input.payeeOrganizationId) {
      throw new BusinessLogicException(
        'A credit payment needs a payer and a creator',
        undefined,
        'INVALID_CREDIT_TRANSFER',
      );
    }
    if (input.payerOrganizationId === input.payeeOrganizationId) {
      throw new BusinessLogicException(
        'You cannot pay your own organization',
        undefined,
        'CREDIT_TRANSFER_TO_SELF',
      );
    }
    if (
      !Number.isInteger(input.amount) ||
      input.amount <= 0 ||
      input.amount > MAX_CREDIT_TRANSFER_AMOUNT
    ) {
      throw new BusinessLogicException(
        `A credit payment must be a whole number between 1 and ${MAX_CREDIT_TRANSFER_AMOUNT}`,
        { amount: input.amount },
        'INVALID_CREDIT_TRANSFER_AMOUNT',
      );
    }
    if (!input.idempotencyKey?.trim()) {
      throw new BusinessLogicException(
        'A credit payment needs an idempotency key',
        undefined,
        'INVALID_CREDIT_TRANSFER',
      );
    }
    if ((input.message?.length ?? 0) > MAX_MESSAGE_LENGTH) {
      throw new BusinessLogicException(
        `A payment message is at most ${MAX_MESSAGE_LENGTH} characters`,
        undefined,
        'INVALID_CREDIT_TRANSFER',
      );
    }
  }

  private toAmounts(grossAmount: number): TransferAmounts {
    const feeAmount = creatorPaymentFee(grossAmount);
    return { feeAmount, grossAmount, netAmount: grossAmount - feeAmount };
  }

  /**
   * Organizations linked to one billing account share one wallet. A payment
   * between them would debit and credit the same balance and only relabel
   * purchased credits as earned ones, which survive plan resets.
   */
  private async assertSeparateWallets(
    input: ICreditTransferInput,
    tx: PrismaTransactionClient,
  ): Promise<void> {
    const [payerAccount, payeeAccount] = await Promise.all([
      runWithTenantContext(
        { organizationId: input.payerOrganizationId },
        async () =>
          await this.billingAccountsService.resolveForOrganization(
            input.payerOrganizationId,
            tx,
          ),
      ),
      runWithTenantContext(
        { organizationId: input.payeeOrganizationId },
        async () =>
          await this.billingAccountsService.resolveForOrganization(
            input.payeeOrganizationId,
            tx,
          ),
      ),
    ]);
    if (payerAccount.id === payeeAccount.id) {
      throw new BusinessLogicException(
        'You cannot pay an organization that shares your billing account',
        undefined,
        'CREDIT_TRANSFER_TO_SELF',
      );
    }
  }

  /**
   * A payer who owns or belongs to the receiving organization would only move
   * credits between their own wallets, turning resettable credits into earned
   * ones, even after the organizations stop sharing a billing account.
   */
  private async assertPayerOutsidePayee(
    input: ICreditTransferInput,
    tx: PrismaTransactionClient,
  ): Promise<void> {
    const payeeOrganizationId = input.payeeOrganizationId;
    const [owned, membership] = await Promise.all([
      tx.organization.findFirst({
        select: { id: true },
        where: { id: payeeOrganizationId, userId: input.payerUserId },
      }),
      runWithTenantContext(
        { organizationId: payeeOrganizationId },
        async () =>
          await tx.member.findFirst({
            select: { id: true },
            where: scopedWhere(payeeOrganizationId, {
              isActive: true,
              userId: input.payerUserId,
            }),
          }),
      ),
    ]);
    if (owned || membership) {
      throw new BusinessLogicException(
        'You cannot pay an organization you belong to',
        undefined,
        'CREDIT_TRANSFER_TO_SELF',
      );
    }
  }

  /**
   * The creator's ledger row is filed under `payeeBrandId`, so the brand must
   * belong to the receiving organization.
   */
  private async assertPayeeBrand(
    input: ICreditTransferInput,
    tx: PrismaTransactionClient,
  ): Promise<void> {
    const payeeBrandId = input.payeeBrandId;
    if (!payeeBrandId) {
      return;
    }
    const payeeOrganizationId = input.payeeOrganizationId;
    const brand = await runWithTenantContext(
      { organizationId: payeeOrganizationId },
      async () =>
        await tx.brand.findFirst({
          select: { id: true },
          where: scopedWhere(payeeOrganizationId, { id: payeeBrandId }),
        }),
    );
    if (!brand) {
      throw new BusinessLogicException(
        'The brand does not belong to the receiving organization',
        undefined,
        'INVALID_CREDIT_TRANSFER',
      );
    }
  }

  /**
   * Free trial credits cannot be moved to another organization: otherwise new
   * accounts could be farmed and their trial credits pooled into one wallet.
   * Only an organization that has paid for credits can send them.
   */
  private async hasPaidForCredits(
    payerOrganizationId: string,
  ): Promise<boolean> {
    const latestPaidGrant = await runWithTenantContext(
      { organizationId: payerOrganizationId },
      () =>
        this.creditTransactionsService.getLatestPaidGrantCredits(
          payerOrganizationId,
        ),
    );
    return latestPaidGrant !== null;
  }

  private assertPayerHasPaid(paidCheck: PromiseSettledResult<boolean>): void {
    if (paidCheck.status === 'rejected') {
      throw paidCheck.reason;
    }
    if (!paidCheck.value) {
      throw new BusinessLogicException(
        'Buy credits before paying a creator. Free trial credits cannot be sent.',
        undefined,
        'CREDIT_TRANSFER_REQUIRES_PURCHASE',
      );
    }
  }

  private async runWithRetry(
    work: (tx: PrismaTransactionClient) => Promise<TransferOutcome>,
  ): Promise<TransferOutcome> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.transactionUtil.runInTransaction(work, {
          ...BALANCE_TX_OPTIONS,
          operation: 'credits.transfer',
        });
      } catch (error: unknown) {
        // A taken key is retried once more: a concurrent retry by the same
        // payer is then found as a replay. If it is still taken, another
        // payer owns it.
        const isKeyTaken = isPrismaUniqueConstraintError(error);
        if (
          attempt < MAX_TRANSFER_ATTEMPTS &&
          (isKeyTaken || isCreditTransactionConflict(error))
        ) {
          // Stagger aborted wallet writers so concurrent payments can commit.
          await new Promise((resolve) =>
            setTimeout(
              resolve,
              TRANSFER_RETRY_BACKOFF_MS * attempt * (1 + Math.random()),
            ),
          );
          continue;
        }
        if (isKeyTaken) {
          throw this.keyReusedError();
        }
        throw error;
      }
    }
  }

  private async transferCore(
    input: ICreditTransferInput,
    amounts: TransferAmounts,
    paidCheck: PromiseSettledResult<boolean>,
    tx: PrismaTransactionClient,
  ): Promise<TransferOutcome> {
    const payerOrganizationId = input.payerOrganizationId;
    const payeeOrganizationId = input.payeeOrganizationId;

    const replay = await runWithTenantContext(
      { organizationId: payerOrganizationId },
      // Prisma queries run when awaited: await inside the context.
      async () =>
        await tx.creditTransaction.findFirst({
          where: scopedWhere(payerOrganizationId, {
            category: CreditTransactionCategory.TRANSFER_OUT,
            idempotencyKey: this.legKey(input, 'out'),
          }),
        }),
    );
    // A committed transfer is returned as it was, before any eligibility
    // check, so a retry still gets its result after the wallets change.
    if (replay) {
      this.assertReplayMatches(input, replay);
      return {
        payeeBalanceAfter: null,
        result: this.toReplayResult(input, replay),
      };
    }

    await this.assertPayerOutsidePayee(input, tx);
    await this.assertSeparateWallets(input, tx);
    this.assertPayerHasPaid(paidCheck);
    await this.assertPayeeBrand(input, tx);

    const transferId = randomUUID();
    const metadata = (
      counterpartyOrganizationId: string,
    ): ICreditTransferLedgerMetadata => ({
      counterpartyOrganizationId,
      ...amounts,
      kind: input.kind,
      ...(input.message?.trim() ? { message: input.message.trim() } : {}),
      ...(input.payeeBrandId ? { payeeBrandId: input.payeeBrandId } : {}),
      payerUserId: input.payerUserId,
      ...(input.subjectId ? { subjectId: input.subjectId } : {}),
      transferId,
    });

    const payerAfter = await runWithTenantContext(
      { organizationId: payerOrganizationId },
      async () => {
        const before = await this.walletSnapshot(payerOrganizationId, tx);
        const after = await this.creditBalanceService.applyDelta(
          payerOrganizationId,
          {
            balanceDelta: -amounts.grossAmount,
            billingAccountId: before.billingAccountId,
          },
          tx,
        );
        await this.creditTransactionsService.createTransactionEntry(
          payerOrganizationId,
          CreditTransactionCategory.TRANSFER_OUT,
          amounts.grossAmount,
          before.available,
          after.available,
          input.kind,
          input.payerDescription,
          undefined,
          tx,
          {
            actorUserId: input.payerUserId,
            ...(before.billingAccountId
              ? { billingAccountId: before.billingAccountId }
              : {}),
            idempotencyKey: this.legKey(input, 'out'),
            metadata: { ...metadata(payeeOrganizationId) },
            referenceId: transferId,
            referenceType: CREATOR_PAYMENT_REFERENCE_TYPE,
          },
        );
        return after;
      },
    );

    const payeeAfter = await runWithTenantContext(
      { organizationId: payeeOrganizationId },
      async () => {
        const before = await this.walletSnapshot(payeeOrganizationId, tx);
        const after = await this.creditBalanceService.applyDelta(
          payeeOrganizationId,
          {
            balanceDelta: amounts.netAmount,
            billingAccountId: before.billingAccountId,
            earnedDelta: amounts.netAmount,
          },
          tx,
        );
        await this.creditTransactionsService.createTransactionEntry(
          payeeOrganizationId,
          CreditTransactionCategory.TRANSFER_IN,
          amounts.netAmount,
          before.available,
          after.available,
          input.kind,
          input.payeeDescription,
          undefined,
          tx,
          {
            ...(before.billingAccountId
              ? { billingAccountId: before.billingAccountId }
              : {}),
            ...(input.payeeBrandId ? { brandId: input.payeeBrandId } : {}),
            idempotencyKey: this.legKey(input, 'in'),
            metadata: { ...metadata(payerOrganizationId) },
            referenceId: transferId,
            referenceType: CREATOR_PAYMENT_REFERENCE_TYPE,
          },
        );
        return after;
      },
    );

    return {
      payeeBalanceAfter: payeeAfter.available,
      result: {
        ...amounts,
        kind: input.kind,
        payeeOrganizationId,
        payerBalanceAfter: payerAfter.available,
        payerOrganizationId,
        transferId,
        wasApplied: true,
      },
    };
  }

  /**
   * Ledger idempotency keys are unique across every organization. The
   * caller's key is not namespaced by payer, so one key pays once even when
   * the same reader sends it from two workspaces.
   */
  private legKey(input: ICreditTransferInput, leg: TransferLeg): string {
    return `credit-transfer:${input.idempotencyKey.trim()}:${leg}`;
  }

  private keyReusedError(): BusinessLogicException {
    return new BusinessLogicException(
      'This payment key was already used for a different payment',
      undefined,
      'CREDIT_TRANSFER_KEY_REUSED',
    );
  }

  private async walletSnapshot(
    organizationId: string,
    tx: PrismaTransactionClient,
  ): Promise<ICreditWalletSnapshot> {
    const account = await this.billingAccountsService.resolveForOrganization(
      organizationId,
      tx,
    );
    const balance = await this.creditBalanceService.getOrCreateBalance(
      organizationId,
      tx,
      account.id,
    );
    return this.creditBalanceService.toSnapshot(balance);
  }

  /**
   * A replayed key must name the same payment. Reusing a key for another
   * creator, amount or subject would otherwise return the earlier charge as if
   * this one had been paid.
   */
  private assertReplayMatches(
    input: ICreditTransferInput,
    replay: CreditTransaction,
  ): void {
    const metadata = readCreditTransferMetadata(replay.metadata);
    const isSamePayment =
      metadata !== null &&
      metadata.counterpartyOrganizationId === input.payeeOrganizationId &&
      metadata.grossAmount === input.amount &&
      metadata.kind === input.kind &&
      metadata.payeeBrandId === (input.payeeBrandId || undefined) &&
      metadata.subjectId === (input.subjectId || undefined);
    if (!isSamePayment) {
      throw this.keyReusedError();
    }
  }

  private toReplayResult(
    input: ICreditTransferInput,
    replay: CreditTransaction,
  ): ICreditTransferResult {
    const metadata = readCreditTransferMetadata(replay.metadata);
    const grossAmount = metadata?.grossAmount ?? replay.amount;
    const feeAmount = metadata?.feeAmount ?? 0;
    return {
      feeAmount,
      grossAmount,
      kind: metadata?.kind ?? input.kind,
      netAmount: metadata?.netAmount ?? grossAmount - feeAmount,
      payeeOrganizationId:
        metadata?.counterpartyOrganizationId ?? input.payeeOrganizationId,
      payerBalanceAfter: replay.balanceAfter ?? 0,
      payerOrganizationId: input.payerOrganizationId,
      transferId: replay.referenceId ?? '',
      wasApplied: false,
    };
  }

  private async publishBalances(
    result: ICreditTransferResult,
    payeeBalanceAfter: number | null,
  ): Promise<void> {
    await Promise.all([
      this.websocketService.emit(`/credits/${result.payerOrganizationId}`, {
        balance: result.payerBalanceAfter,
      }),
      ...(payeeBalanceAfter === null
        ? []
        : [
            this.websocketService.emit(
              `/credits/${result.payeeOrganizationId}`,
              { balance: payeeBalanceAfter },
            ),
          ]),
    ]);
    await Promise.all([
      this.accessBootstrapCacheService.invalidateForOrganization(
        result.payerOrganizationId,
      ),
      this.accessBootstrapCacheService.invalidateForOrganization(
        result.payeeOrganizationId,
      ),
    ]);
  }
}
