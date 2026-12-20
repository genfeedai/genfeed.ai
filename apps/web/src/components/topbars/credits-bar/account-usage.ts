import type { ICreditsBreakdown } from '@genfeedai/contracts/interfaces';
import type {
  UsageShare,
  UsageStatus,
} from '@genfeedai/props/ui/feedback/usage-bar.props';

export interface AccountUsageInput {
  /** Wallet balance across every credit source; null while unknown. */
  balance: number | null;
  creditsBreakdown:
    | Pick<ICreditsBreakdown, 'remainingPercent' | 'usage'>
    | null
    | undefined;
  /** Server-computed. Null means unknown: no low warning. */
  lowCreditThreshold: number | null;
}

/** Share of a weekly limit at which customers are told it is running out. */
const WEEKLY_LIMIT_WARNING_PERCENT = 80;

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
 * Turns the wallet into a share of usage, so screens never show a credit total.
 *
 * With a plan it is the share of the plan used, as the server reports it.
 * Without one nothing resets, so it is the share left of what was added.
 */
export function getAccountUsage({
  balance,
  creditsBreakdown,
  lowCreditThreshold,
}: AccountUsageInput): UsageShare {
  const status = getUsageStatus(balance, lowCreditThreshold);
  const usage = creditsBreakdown?.usage;

  if (usage?.included) {
    const { percentUsed, period, resetsAt } = usage.included;
    const hasExtraUsage = usage.extraUsageUsd > 0;
    // Rounded down, so 100% means the plan is really used up.
    const percent = Math.floor(percentUsed);
    // A weekly limit warns on its own share. The wallet threshold follows the
    // monthly amount, so it would warn too early in a week. With extra usage
    // left the limit blocks nothing, and the wallet threshold still applies.
    const isShareDecisive =
      period === 'week' &&
      !hasExtraUsage &&
      (status === 'low' || status === 'healthy');

    return {
      direction: 'used',
      hasExtraUsage,
      percent,
      period,
      resetAt: resetsAt,
      status: isShareDecisive
        ? percent >= WEEKLY_LIMIT_WARNING_PERCENT
          ? 'low'
          : 'healthy'
        : status,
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
