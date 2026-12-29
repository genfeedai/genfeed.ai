import type { CreditCycleWindow } from '@api/collections/credits/services/credit-cycle-window.util';
import { readResetRetention } from '@api/collections/credits/services/credit-reset-retention.util';
import { readUsageWeek } from '@api/collections/credits/services/usage-week.util';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SubscriptionPlan, SubscriptionStatus } from '@genfeedai/contracts';
import type {
  ICreditUsage,
  ICreditWalletSnapshot,
  IPlanUsagePeriod,
  UsagePeriod,
} from '@genfeedai/contracts/interfaces/billing';
import { PAYG_CREDITS_PER_USD } from '@genfeedai/pricing';
import { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

const USAGE_PERIOD_BY_PLAN: ReadonlyMap<string, UsagePeriod> = new Map([
  [SubscriptionPlan.MONTHLY, 'month'],
  [SubscriptionPlan.YEARLY, 'year'],
]);

const INCLUDED_USAGE_STATUSES: ReadonlySet<string> = new Set([
  SubscriptionStatus.ACTIVE,
  SubscriptionStatus.TRIALING,
]);

/** The period whose included usage is being spent, or null without one. */
export function getPlanUsagePeriod(input: {
  cycleWindow: CreditCycleWindow | null;
  planCredits: number;
  subscription: {
    cancelAtPeriodEnd?: boolean | null;
    plan?: string | null;
    status?: string | null;
  } | null;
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
  return {
    period,
    planCredits,
    resetsAt: subscription?.cancelAtPeriodEnd ? null : cycleWindow.cycleEndAt,
  };
}

const toUsd = (credits: number): number =>
  Math.round((Math.max(0, credits) / PAYG_CREDITS_PER_USD) * 100) / 100;

/**
 * Splits the spendable balance into the plan's included usage and the extra
 * usage spent after it. Without a known allocation there is no share to show,
 * so the whole balance is extra usage.
 */
export function computeCreditUsage(input: {
  plan:
    | (IPlanUsagePeriod & { expiredCredits: number; retainedCredits: number })
    | null;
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
  // Expired credits are neither: nothing to offer, and not plan credits.
  const planCreditsLeft = wallet.available - extraCredits - plan.expiredCredits;
  const percentUsed = (1 - planCreditsLeft / plan.planCredits) * 100;

  return {
    extraUsageUsd: toUsd(extraCredits),
    included: {
      percentUsed:
        Math.round(Math.min(100, Math.max(0, percentUsed)) * 100) / 100,
      period: plan.period,
      resetsAt: plan.resetsAt?.toISOString() ?? null,
    },
  };
}

/**
 * Reads the wallet with the rule a reset applies: plan credits are spent first,
 * so what a reset would keep is extra usage and the rest is plan. The balance
 * and the ledger come from one snapshot, so a reset that commits between the
 * two reads cannot pair the old balance with the new allocation.
 */
export const readCreditUsage = traced(
  'readCreditUsage',
  async (input: {
    organizationId: string;
    planPeriod: IPlanUsagePeriod | null;
    prisma: PrismaService;
    readWallet: (
      tx?: PrismaTransactionClient,
    ) => Promise<Pick<ICreditWalletSnapshot, 'available' | 'earned'>>;
  }): Promise<ICreditUsage> => {
    const { organizationId, planPeriod, prisma, readWallet } = input;
    if (!planPeriod) {
      return computeCreditUsage({ plan: null, wallet: await readWallet() });
    }
    return await prisma.$transaction(
      async (tx) => {
        const wallet = await readWallet(tx);
        // Credits held by running generations count as spent already.
        const retention = await readResetRetention(
          tx,
          organizationId,
          wallet.available - wallet.earned,
        );
        const usageWeek = readUsageWeek(retention.lastReset?.metadata);
        // A cancelled plan still gets its remaining weeks, but none follows the
        // last one.
        const isLastWeekOfEndingPlan =
          planPeriod.resetsAt === null &&
          usageWeek !== null &&
          usageWeek.weekEndsAt >= usageWeek.period.end;
        return computeCreditUsage({
          plan: {
            ...planPeriod,
            ...(usageWeek
              ? {
                  period: 'week' as const,
                  resetsAt: isLastWeekOfEndingPlan
                    ? null
                    : usageWeek.weekEndsAt,
                }
              : {}),
            expiredCredits: retention.expiredTotal,
            // The balance is shared, so its share used is too.
            planCredits: retention.otherShares.reduce(
              (sum, share) => sum + share.granted,
              retention.lastReset
                ? retention.ownGranted
                : planPeriod.planCredits,
            ),
            retainedCredits: retention.total,
          },
          wallet,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  },
);
