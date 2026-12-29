import {
  type CreditReset,
  computePlanShares,
  isShareActive,
  type PlanCreditShare,
  planSharesMetadata,
} from '@api/collections/credits/services/plan-credit-share.util';
import { walletLedgerWhere } from '@api/collections/credits/services/wallet-ledger-where.util';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActivitySource,
  CreditTransactionCategory,
  SubscriptionPlan,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/**
 * Credits on a wallet that did not come from the plan: a top-up, a promotion,
 * a referral reward, an admin grant. A plan reset replaces the plan allocation
 * only, so these stay on top of it until they expire.
 */
export interface RetainedCreditGrant {
  amount: number;
  /** ISO timestamp; absent for credits that never expire. */
  expiresAt?: string;
}

interface RetentionLedgerEntry {
  amount: number;
  source?: string | null;
  metadata?: unknown;
}

/** Ledger sources of the plan allocation itself. Everything else is kept. */
const PLAN_CREDIT_SOURCES: ReadonlySet<string> = new Set<string>([
  ActivitySource.SUBSCRIPTION,
  SubscriptionPlan.MONTHLY,
  SubscriptionPlan.YEARLY,
  SubscriptionPlan.ENTERPRISE,
  SubscriptionPlan.LIFETIME,
]);

/** The key a reset writes on its ledger row, read back by the next reset. */
const RETAINED_GRANTS_METADATA_KEY = 'retainedGrants';

/** The expiry a ledger row carries, as the ISO text it was written with. */
export function readExpiresAt(metadata: unknown): string | undefined {
  if (!metadata || typeof metadata !== 'object') {
    return undefined;
  }
  const value = (metadata as { expiresAt?: unknown }).expiresAt;
  return typeof value === 'string' ? value : undefined;
}

export function isUnexpired(grant: RetainedCreditGrant, now: Date): boolean {
  if (!grant.expiresAt) {
    return true;
  }
  const expiresAt = new Date(grant.expiresAt).getTime();
  return Number.isNaN(expiresAt) || expiresAt > now.getTime();
}

/** The grants a previous reset carried over, from its ledger row's metadata. */
export function readRetainedGrants(metadata: unknown): RetainedCreditGrant[] {
  if (!metadata || typeof metadata !== 'object') {
    return [];
  }
  const stored = (metadata as Record<string, unknown>)[
    RETAINED_GRANTS_METADATA_KEY
  ];
  if (!Array.isArray(stored)) {
    return [];
  }
  return stored.flatMap((entry: unknown) => {
    if (!entry || typeof entry !== 'object') {
      return [];
    }
    const { amount, expiresAt } = entry as {
      amount?: unknown;
      expiresAt?: unknown;
    };
    if (typeof amount !== 'number' || !(amount > 0)) {
      return [];
    }
    return [
      {
        amount,
        ...(typeof expiresAt === 'string' ? { expiresAt } : {}),
      },
    ];
  });
}

/** A credit grant from the ledger that is not part of the plan allocation. */
export function nonPlanGrant(
  entry: RetentionLedgerEntry,
): RetainedCreditGrant | null {
  if (
    !(entry.amount > 0) ||
    (entry.source && PLAN_CREDIT_SOURCES.has(entry.source))
  ) {
    return null;
  }
  const expiresAt = readExpiresAt(entry.metadata);
  return { amount: entry.amount, ...(expiresAt ? { expiresAt } : {}) };
}

/** Takes withdrawn credits out of the grants that share their expiry. */
function subtractWithdrawals(
  grants: readonly RetainedCreditGrant[],
  withdrawals: readonly RetentionLedgerEntry[],
): RetainedCreditGrant[] {
  return withdrawals.reduce<RetainedCreditGrant[]>(
    (left, withdrawal) => {
      const expiresAt = readExpiresAt(withdrawal.metadata);
      let remaining = withdrawal.amount;
      return left.flatMap((grant) => {
        if (grant.expiresAt !== expiresAt) {
          return [grant];
        }
        const taken = Math.min(grant.amount, remaining);
        remaining -= taken;
        const amount = grant.amount - taken;
        return amount > 0 ? [{ ...grant, amount }] : [];
      });
    },
    [...grants],
  );
}

/**
 * What a plan reset keeps besides the new allocation and earned credits.
 *
 * The wallet is one balance, so which part of it is plan credit is a rule, not
 * a fact: spends use plan credits first (they are the ones a renewal replaces)
 * and then the grants that expire soonest. That makes the non-plan credits left
 * `min(unexpired non-plan grants, balance that is not earned)`, and a shortfall
 * comes off the grants that expire first.
 *
 * `priorRetained` is what the previous reset carried; `grantsSinceReset` are
 * the ledger's credit grants after it. `withdrawnSinceReset` left the wallet
 * since then because the payment behind it was reversed; a withdrawal carries
 * the expiry of the grant it came from.
 */
export function computeRetainedGrants(input: {
  grantsSinceReset: readonly RetentionLedgerEntry[];
  now: Date;
  priorRetained: readonly RetainedCreditGrant[];
  unearnedBalance: number;
  withdrawnSinceReset?: readonly RetentionLedgerEntry[];
}): RetainedCreditGrant[] {
  return unspentNonPlanGrants(input).filter((grant) =>
    isUnexpired(grant, input.now),
  );
}

/**
 * The non-plan credits still in the balance, expired ones included: those stay
 * spendable until the next reset drops them, and must not read as plan credits.
 */
function unspentNonPlanGrants(input: {
  grantsSinceReset: readonly RetentionLedgerEntry[];
  priorRetained: readonly RetainedCreditGrant[];
  unearnedBalance: number;
  withdrawnSinceReset?: readonly RetentionLedgerEntry[];
}): RetainedCreditGrant[] {
  const granted = [
    ...input.priorRetained,
    ...input.grantsSinceReset.flatMap((entry) => {
      const grant = nonPlanGrant(entry);
      return grant ? [grant] : [];
    }),
  ];
  const pool = subtractWithdrawals(granted, input.withdrawnSinceReset ?? []);

  // Spent first: the grants that expire soonest, never-expiring ones last.
  const soonestFirst = [...pool].sort((a, b) => {
    const left = a.expiresAt ? new Date(a.expiresAt).getTime() : Infinity;
    const right = b.expiresAt ? new Date(b.expiresAt).getTime() : Infinity;
    return left - right;
  });

  const spendable = Math.max(0, input.unearnedBalance);
  const poolTotal = soonestFirst.reduce((sum, grant) => sum + grant.amount, 0);
  let shortfall = Math.max(0, poolTotal - spendable);
  const kept: RetainedCreditGrant[] = [];
  for (const grant of soonestFirst) {
    const consumed = Math.min(grant.amount, shortfall);
    shortfall -= consumed;
    const amount = grant.amount - consumed;
    if (amount > 0) {
      kept.push({ ...grant, amount });
    }
  }
  return kept;
}

const CREDIT_RESET_SELECT = {
  amount: true,
  createdAt: true,
  id: true,
  metadata: true,
  organizationId: true,
  source: true,
} satisfies Prisma.CreditTransactionSelect;

/**
 * The organization's own latest plan reset on its wallet. Another organization
 * on the same billing account resets its own plan usage, never this one's.
 */
export const readLastReset = traced(
  'readLastReset',
  async (
    client: PrismaTransactionClient | PrismaService,
    organizationId: string,
  ): Promise<CreditReset | null> => {
    const ledger = await walletLedgerWhere(client, organizationId);
    // tenant-scope-ignore: walletLedgerWhere carries isDeleted and its proven billing account, and organizationId is set on top of it
    return await client.creditTransaction.findFirst({
      orderBy: { createdAt: 'desc' },
      select: CREDIT_RESET_SELECT,
      where: {
        ...ledger,
        category: CreditTransactionCategory.RESET,
        organizationId,
      },
    });
  },
);

export function totalRetained(
  grants: readonly Pick<RetainedCreditGrant, 'amount'>[],
): number {
  return grants.reduce((sum, grant) => sum + grant.amount, 0);
}

/**
 * The non-plan credits a reset keeps, read through the reset's own
 * transaction: a top-up that commits first is seen, and one that commits later
 * conflicts with the serializable write instead of being wiped. The whole
 * wallet's ledger counts, so a top-up bought by another organization on the
 * same billing account is kept too.
 *
 * Plan usage is replaced for the resetting organization only. `otherShares` is
 * the unspent usage of the other organizations on the wallet whose period is
 * not over: it stays, on top of the new allocation.
 *
 * `total` is the non-plan part of what the balance keeps and `grants` the list
 * behind it; `metadata` goes on the RESET ledger row so the next reset carries
 * the same grants and shares forward. `expiredTotal` is what the balance drops
 * besides the organization's own unspent plan credits. `lastReset` is the
 * organization's reset being replaced, or null before its first one, and
 * `ownGranted` what it granted.
 */
export const readResetRetention = traced(
  'readResetRetention',
  async (
    client: PrismaTransactionClient | PrismaService,
    organizationId: string,
    unearnedBalance: number,
    now: Date = new Date(),
  ): Promise<{
    expiredTotal: number;
    grants: RetainedCreditGrant[];
    lastReset: CreditReset | null;
    metadata: Record<string, unknown>;
    otherShares: PlanCreditShare[];
    ownGranted: number;
    total: number;
  }> => {
    const ledger = await walletLedgerWhere(client, organizationId);
    // tenant-scope-ignore: walletLedgerWhere carries isDeleted and the organization or its proven billing account on every branch
    const resets = await client.creditTransaction.findMany({
      distinct: ['organizationId'],
      orderBy: { createdAt: 'desc' },
      select: CREDIT_RESET_SELECT,
      where: { ...ledger, category: CreditTransactionCategory.RESET },
    });
    const walletReset = resets[0];
    // tenant-scope-ignore: walletLedgerWhere carries isDeleted and the organization or its proven billing account on every branch
    const entries = await client.creditTransaction.findMany({
      select: { amount: true, category: true, metadata: true, source: true },
      where: {
        ...ledger,
        category: {
          in: [CreditTransactionCategory.ADD, CreditTransactionCategory.EXPIRE],
        },
        ...(walletReset ? { createdAt: { gt: walletReset.createdAt } } : {}),
      },
    });
    const unspent = unspentNonPlanGrants({
      grantsSinceReset: entries.filter(
        (entry) => entry.category === CreditTransactionCategory.ADD,
      ),
      priorRetained: readRetainedGrants(walletReset?.metadata),
      unearnedBalance,
      withdrawnSinceReset: entries.filter(
        (entry) => entry.category === CreditTransactionCategory.EXPIRE,
      ),
    });
    const retained = unspent.filter((grant) => isUnexpired(grant, now));

    const shares = computePlanShares(
      resets,
      unearnedBalance - totalRetained(unspent),
    );
    const ownShare = shares.find(
      (share) => share.organizationId === organizationId,
    );
    const others = shares.filter((share) => share !== ownShare);
    const otherShares = others.filter((share) => isShareActive(share, now));

    return {
      expiredTotal:
        totalRetained(unspent) -
        totalRetained(retained) +
        totalRetained(others) -
        totalRetained(otherShares),
      grants: retained,
      lastReset:
        resets.find((reset) => reset.organizationId === organizationId) ?? null,
      metadata: {
        [RETAINED_GRANTS_METADATA_KEY]: retained,
        ...planSharesMetadata(otherShares),
      },
      otherShares,
      ownGranted: ownShare?.granted ?? 0,
      total: totalRetained(retained),
    };
  },
);
