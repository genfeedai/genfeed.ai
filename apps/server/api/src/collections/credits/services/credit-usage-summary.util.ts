import type { CreditCycleWindow } from '@api/collections/credits/services/credit-cycle-window.util';
import { SubscriptionPlan, SubscriptionStatus } from '@genfeedai/contracts';
import type {
  ICreditUsage,
  ICreditWalletSnapshot,
  IPlanUsagePeriod,
  UsagePeriod,
} from '@genfeedai/contracts/interfaces/billing';
import { PAYG_CREDITS_PER_USD } from '@genfeedai/pricing';

const USAGE_PERIOD_BY_PLAN: ReadonlyMap<string, UsagePeriod> = new Map([
  [SubscriptionPlan.MONTHLY, 'month'],
  [SubscriptionPlan.YEARLY, 'year'],
]);

const INCLUDED_USAGE_STATUSES: ReadonlySet<string> = new Set([
  SubscriptionStatus.ACTIVE,
  SubscriptionStatus.TRIALING,
]);

/** The period whose included usage resets next, or null without one. */
export function getPlanUsagePeriod(input: {
  cycleWindow: CreditCycleWindow | null;
  planCredits: number;
  subscription: { plan?: string | null; status?: string | null } | null;
}): IPlanUsagePeriod | null {
  const { cycleWindow, planCredits, subscription } = input;
  const period = USAGE_PERIOD_BY_PLAN.get(subscription?.plan ?? '');
  if (
    !cycleWindow ||
    !period ||
    !INCLUDED_USAGE_STATUSES.has(subscription?.status ?? '')
  ) {
    return null;
  }
  return { period, planCredits, resetsAt: cycleWindow.cycleEndAt };
}

const toUsd = (credits: number): number =>
  Math.round((Math.max(0, credits) / PAYG_CREDITS_PER_USD) * 100) / 100;

/**
 * Splits the spendable balance into the plan's included usage and the extra
 * usage spent after it. Without a known allocation there is no share to show,
 * so the whole balance is extra usage.
 */
export function computeCreditUsage(input: {
  plan: (IPlanUsagePeriod & { retainedCredits: number }) | null;
  wallet: Pick<ICreditWalletSnapshot, 'available' | 'earned'>;
}): ICreditUsage {
  const { plan, wallet } = input;
  if (!plan || plan.planCredits <= 0) {
    return { extraUsageUsd: toUsd(wallet.available), included: null };
  }

  const extraCredits = Math.min(
    wallet.available,
    plan.retainedCredits + wallet.earned,
  );
  const planCreditsLeft = wallet.available - extraCredits;
  const percentUsed = (1 - planCreditsLeft / plan.planCredits) * 100;

  return {
    extraUsageUsd: toUsd(extraCredits),
    included: {
      percentUsed:
        Math.round(Math.min(100, Math.max(0, percentUsed)) * 100) / 100,
      period: plan.period,
      resetsAt: plan.resetsAt.toISOString(),
    },
  };
}
