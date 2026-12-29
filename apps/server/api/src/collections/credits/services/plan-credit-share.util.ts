import { addUtcMonths } from '@api/collections/credits/services/credit-cycle-window.util';
import { readUsageWeek } from '@api/collections/credits/services/usage-week.util';

/**
 * One organization's plan usage on a wallet. Organizations on the same billing
 * account spend from one balance, so each reset records what is left of the
 * others' usage and replaces only its own.
 */
export interface PlanCreditShare {
  /** Credits still unspent. */
  amount: number;
  /** ISO timestamp after which the next reset drops what is left. */
  endsAt: string;
  granted: number;
  organizationId: string;
}

/** The ledger row of a plan reset. */
export interface CreditReset {
  amount: number;
  createdAt: Date;
  id: string;
  metadata: unknown;
  organizationId: string;
  source: string | null;
}

/** The key a reset writes the other organizations' shares under. */
const PLAN_SHARES_METADATA_KEY = 'planShares';

/** The key a grant of a whole period writes its end under. */
const PLAN_ENDS_AT_METADATA_KEY = 'planEndsAt';

/** Marks a grant of a whole period with the day its usage ends. */
export function planEndMetadata(endsAt: Date): Record<string, string> {
  return { [PLAN_ENDS_AT_METADATA_KEY]: endsAt.toISOString() };
}

export function planSharesMetadata(
  shares: readonly PlanCreditShare[],
): Record<string, PlanCreditShare[]> {
  return shares.length > 0 ? { [PLAN_SHARES_METADATA_KEY]: [...shares] } : {};
}

function readKey(metadata: unknown, key: string): unknown {
  return metadata && typeof metadata === 'object'
    ? (metadata as Record<string, unknown>)[key]
    : undefined;
}

function isDateString(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function isPlanCreditShare(value: unknown): value is PlanCreditShare {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const share = value as Record<string, unknown>;
  return (
    typeof share.amount === 'number' &&
    typeof share.granted === 'number' &&
    typeof share.organizationId === 'string' &&
    isDateString(share.endsAt)
  );
}

/**
 * When the usage a reset granted ends. Rows written before the end was
 * recorded fall back to the length of their plan.
 */
function readShareEnd(reset: CreditReset): string {
  const weekEndsAt = readUsageWeek(reset.metadata)?.weekEndsAt;
  if (weekEndsAt) {
    return weekEndsAt.toISOString();
  }
  const endsAt = readKey(reset.metadata, PLAN_ENDS_AT_METADATA_KEY);
  if (isDateString(endsAt)) {
    return endsAt;
  }
  const months = reset.source?.includes('monthly') ? 1 : 12;
  return addUtcMonths(reset.createdAt, months).toISOString();
}

const toShare = (reset: CreditReset): PlanCreditShare => ({
  amount: reset.amount,
  endsAt: readShareEnd(reset),
  granted: reset.amount,
  organizationId: reset.organizationId,
});

export function isShareActive(share: PlanCreditShare, now: Date): boolean {
  return Date.parse(share.endsAt) > now.getTime();
}

/**
 * Splits the plan credits left on a wallet between its organizations. Like the
 * plan itself this is a rule, not a fact: the usage that ends soonest is spent
 * first.
 *
 * `resets` holds each organization's latest reset, newest first. The newest
 * one lists every other share there was on the wallet. An organization it does
 * not list joined with its own balance afterwards, so its share is whatever
 * the listed ones cannot account for.
 */
export function computePlanShares(
  resets: readonly CreditReset[],
  planCreditsLeft: number,
): PlanCreditShare[] {
  const [latest, ...older] = resets;
  if (!latest) {
    return [];
  }
  const stored = readKey(latest.metadata, PLAN_SHARES_METADATA_KEY);
  const listed = [
    toShare(latest),
    ...(Array.isArray(stored) ? stored.filter(isPlanCreditShare) : []),
  ].sort((a, b) => Date.parse(b.endsAt) - Date.parse(a.endsAt));
  const listedIds = new Set(listed.map((share) => share.organizationId));
  const joined = older
    .filter((reset) => !listedIds.has(reset.organizationId))
    .map(toShare);

  let left = Math.max(0, planCreditsLeft);
  const takeUnspent = (share: PlanCreditShare): PlanCreditShare => {
    const amount = Math.min(share.amount, left);
    left -= amount;
    return { ...share, amount };
  };
  return [
    ...listed.map(takeUnspent),
    ...joined
      .map(takeUnspent)
      .map((share) => ({ ...share, granted: share.amount })),
  ].filter((share) => share.granted > 0);
}
