import type { ICreditsBreakdown } from '@genfeedai/contracts/interfaces';
import type {
  UsageShare,
  UsageStatus,
} from '@genfeedai/props/ui/feedback/usage-bar.props';

export interface AccountUsageInput {
  /** Wallet balance across every credit source; null while unknown. */
  balance: number | null;
  creditsBreakdown: Pick<
    ICreditsBreakdown,
    'cycleUsed' | 'planLimit' | 'remainingPercent' | 'usageResetAt'
  > | null;
  /** Server-computed. Null means unknown: no low warning. */
  lowCreditThreshold: number | null;
}

function getUsageStatus(
  balance: number | null,
  lowCreditThreshold: number | null,
): UsageStatus {
  if (balance === null) {
    return 'unknown';
  }
  if (balance <= 0) {
    return 'empty';
  }
  return lowCreditThreshold !== null && balance < lowCreditThreshold
    ? 'low'
    : 'healthy';
}

/**
 * Turns the single wallet into a share of usage, so screens never show a
 * credit total.
 *
 * With a plan it is the share of the plan used. Spend comes from the ledger
 * and is charged to the plan first; whatever the wallet holds beyond the
 * plan's remainder is extra usage. When the wallet holds less than the ledger
 * implies (a shared wallet, a debt), the wallet wins: the share must not
 * promise usage the account cannot spend.
 *
 * Without a plan nothing resets, so it is the share left of what was added.
 */
export function getAccountUsage({
  balance,
  creditsBreakdown,
  lowCreditThreshold,
}: AccountUsageInput): UsageShare {
  const status = getUsageStatus(balance, lowCreditThreshold);
  const planLimit = creditsBreakdown?.planLimit ?? 0;

  if (planLimit > 0) {
    const resetAt = creditsBreakdown?.usageResetAt ?? null;
    if (balance === null) {
      return {
        direction: 'used',
        hasExtraUsage: false,
        percent: null,
        resetAt,
        status,
      };
    }

    const ledgerUsed = Math.min(
      planLimit,
      Math.max(0, creditsBreakdown?.cycleUsed ?? 0),
    );
    const planLeft = Math.max(0, Math.min(balance, planLimit - ledgerUsed));

    return {
      direction: 'used',
      hasExtraUsage: balance > planLeft,
      // Rounded down, so 100% means the plan is really used up.
      percent: Math.floor(((planLimit - planLeft) / planLimit) * 100),
      resetAt,
      status,
    };
  }

  const remainingPercent = creditsBreakdown?.remainingPercent ?? null;
  const isOut = balance !== null && balance <= 0;

  return {
    direction: 'left',
    hasExtraUsage: false,
    // Rounded up, so 0% means there is really nothing left.
    percent: isOut
      ? 0
      : balance === null || remainingPercent === null
        ? null
        : Math.min(100, Math.max(1, Math.ceil(remainingPercent))),
    resetAt: null,
    status,
  };
}
