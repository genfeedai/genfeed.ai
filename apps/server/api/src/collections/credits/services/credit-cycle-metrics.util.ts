import { CreditTransactionCategory } from '@genfeedai/contracts';
import { REFERRAL_REWARD_REVERSAL_REFERENCE_TYPE } from '@genfeedai/contracts/constants';
import { signedCreditUsage } from './credit-usage.util';

interface CycleLedgerEntry {
  amount: number;
  balanceAfter?: number | null;
  category?: string;
  referenceType?: string | null;
}

/**
 * Refunds are not here: a refund gives back what a deduction took, so it
 * reduces `cycleUsed` instead. Counting it as an inflow too would raise the
 * total by the same amount and leave `total - left` above `used`.
 */
const INFLOW_CATEGORIES = new Set<string>([
  CreditTransactionCategory.ADD,
  CreditTransactionCategory.ROLLOVER,
  CreditTransactionCategory.TRANSFER_IN,
]);

/**
 * Cycle totals from the ledger, counted from the latest reset in the cycle.
 *
 * `cycleUsed` is read from the ledger rather than inferred from the balance:
 * the wallet is one pool, so a top-up on top of the plan grant keeps the
 * balance above the plan size and would otherwise read as nothing spent. It
 * follows the shared usage definition (deductions net of refunds, referral
 * reward reversals excluded) and adds credits sent to other organizations:
 * a tip or creator payment leaves the cycle's credits just like a spend,
 * mirroring credits received, which count as inflow.
 *
 * The totals reconcile with the wallet: `cycleTotal - cycleUsed` is what the
 * balance holds. Credits that lapsed (a trial ending) or were clawed back (a
 * referral reward reversal) left the balance without being spent, so they
 * leave the total too. A refund of a deduction from before this cycle returns
 * credits this cycle's usage never charged, so that excess counts as inflow.
 */
export function computeCycleCredits(
  previousBalanceAfter: number,
  cycleTransactions: readonly CycleLedgerEntry[],
): { cycleTotal: number; cycleUsed: number } {
  const latestResetIndex = cycleTransactions.reduce(
    (latest, transaction, i) =>
      transaction.category === CreditTransactionCategory.RESET ? i : latest,
    -1,
  );

  const baseBalance =
    latestResetIndex >= 0
      ? (cycleTransactions[latestResetIndex]?.balanceAfter ?? 0)
      : previousBalanceAfter;
  const sinceReset = cycleTransactions.slice(latestResetIndex + 1);

  const inflows = sinceReset
    .filter(
      (transaction) =>
        transaction.category !== undefined &&
        INFLOW_CATEGORIES.has(transaction.category) &&
        transaction.amount > 0,
    )
    .reduce((sum, transaction) => sum + transaction.amount, 0);

  const isReversal = (transaction: CycleLedgerEntry) =>
    transaction.referenceType === REFERRAL_REWARD_REVERSAL_REFERENCE_TYPE;
  const usageRows = sinceReset.filter(
    (transaction) =>
      (transaction.category === CreditTransactionCategory.DEDUCT ||
        transaction.category === CreditTransactionCategory.REFUND) &&
      !isReversal(transaction),
  );
  const netUsage = usageRows.reduce(
    (sum, transaction) => sum + signedCreditUsage(transaction),
    0,
  );
  const cycleUsed = Math.max(0, netUsage);
  const carriedRefunds = Math.max(0, -netUsage);

  const sent = sinceReset
    .filter(
      (transaction) =>
        transaction.category === CreditTransactionCategory.TRANSFER_OUT,
    )
    .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0);
  const withdrawn = sinceReset
    .filter(
      (transaction) =>
        transaction.category === CreditTransactionCategory.EXPIRE ||
        (transaction.category === CreditTransactionCategory.DEDUCT &&
          isReversal(transaction)),
    )
    .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0);

  return {
    cycleTotal: Math.max(0, baseBalance + inflows + carriedRefunds - withdrawn),
    cycleUsed: cycleUsed + sent,
  };
}
