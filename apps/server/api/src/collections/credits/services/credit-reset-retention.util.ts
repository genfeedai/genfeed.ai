import { walletLedgerWhere } from '@api/collections/credits/services/wallet-ledger-where.util';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActivitySource,
  CreditTransactionCategory,
  SubscriptionPlan,
} from '@genfeedai/contracts';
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

function readExpiresAt(metadata: unknown): string | undefined {
  if (!metadata || typeof metadata !== 'object') {
    return undefined;
  }
  const value = (metadata as { expiresAt?: unknown }).expiresAt;
  return typeof value === 'string' ? value : undefined;
}

function isUnexpired(grant: RetainedCreditGrant, now: Date): boolean {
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
 * the ledger's credit grants after it.
 */
export function computeRetainedGrants(input: {
  grantsSinceReset: readonly RetentionLedgerEntry[];
  now: Date;
  priorRetained: readonly RetainedCreditGrant[];
  unearnedBalance: number;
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
}): RetainedCreditGrant[] {
  const pool = [
    ...input.priorRetained,
    ...input.grantsSinceReset.flatMap((entry) => {
      const grant = nonPlanGrant(entry);
      return grant ? [grant] : [];
    }),
  ];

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

/** The ledger row of the wallet's latest plan reset. */
export interface LastCreditReset {
  amount: number;
  createdAt: Date;
  id: string;
  metadata: unknown;
}

/** The wallet's latest plan reset, whichever of its organizations wrote it. */
export const readLastReset = traced(
  'readLastReset',
  async (
    client: PrismaTransactionClient | PrismaService,
    organizationId: string,
  ): Promise<LastCreditReset | null> => {
    const ledger = await walletLedgerWhere(client, organizationId);
    // tenant-scope-ignore: walletLedgerWhere carries isDeleted and the organization or its proven billing account on every branch
    return await client.creditTransaction.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { amount: true, createdAt: true, id: true, metadata: true },
      where: { ...ledger, category: CreditTransactionCategory.RESET },
    });
  },
);

export function totalRetained(grants: readonly RetainedCreditGrant[]): number {
  return grants.reduce((sum, grant) => sum + grant.amount, 0);
}

/**
 * The non-plan credits a reset keeps, read through the reset's own
 * transaction: a top-up that commits first is seen, and one that commits later
 * conflicts with the serializable write instead of being wiped. The whole
 * wallet's ledger counts, so a top-up bought by another organization on the
 * same billing account is kept too.
 * `total` is what the balance gains; `metadata` goes on the RESET ledger row so
 * the next reset carries the same grants forward with their expiry.
 * `expiredTotal` is what it drops besides unspent plan credits.
 * `lastReset` is the reset being replaced, or null before the first one.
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
    lastReset: LastCreditReset | null;
    metadata: Record<string, RetainedCreditGrant[]>;
    total: number;
  }> => {
    const ledger = await walletLedgerWhere(client, organizationId);
    const lastReset = await readLastReset(client, organizationId);
    // tenant-scope-ignore: walletLedgerWhere carries isDeleted and the organization or its proven billing account on every branch
    const grants = await client.creditTransaction.findMany({
      select: { amount: true, metadata: true, source: true },
      where: {
        ...ledger,
        category: CreditTransactionCategory.ADD,
        ...(lastReset ? { createdAt: { gt: lastReset.createdAt } } : {}),
      },
    });
    const unspent = unspentNonPlanGrants({
      grantsSinceReset: grants,
      priorRetained: readRetainedGrants(lastReset?.metadata),
      unearnedBalance,
    });
    const retained = unspent.filter((grant) => isUnexpired(grant, now));
    return {
      expiredTotal: totalRetained(unspent) - totalRetained(retained),
      lastReset,
      metadata: { [RETAINED_GRANTS_METADATA_KEY]: retained },
      total: totalRetained(retained),
    };
  },
);
