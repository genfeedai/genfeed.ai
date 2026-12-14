import type {
  EventOrderConversionStage,
  IEventOrderAttribution,
} from '@genfeedai/contracts/interfaces';

/** The checkout accepts a landing URL of up to 1000 characters; keep what it stored. */
const MAX_TAG_LENGTH = 1000;

const ATTRIBUTION_KEYS = [
  'fbclid',
  'gclid',
  'landingUrl',
  'ref',
  'utmCampaign',
  'utmContent',
  'utmMedium',
  'utmSource',
  'utmTerm',
] as const;

const FREE_TIERS: ReadonlySet<string> = new Set(['', 'free']);

/** Keeps only the known tag names with string values from the stored JSON. */
export function readEventAttribution(value: unknown): IEventOrderAttribution {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }

  const source = value as Record<string, unknown>;
  const attribution: IEventOrderAttribution = {};

  for (const key of ATTRIBUTION_KEYS) {
    const tag = source[key];
    if (typeof tag === 'string' && tag.length > 0) {
      attribution[key] = tag.slice(0, MAX_TAG_LENGTH);
    }
  }

  return attribution;
}

/** A plan other than `free` or none. */
export function isPaidTier(tier: string | null | undefined): boolean {
  return !FREE_TIERS.has((tier ?? '').trim().toLowerCase());
}

/**
 * `paid` when any organization the buyer owns is on a paid plan, `account`
 * when an account exists, otherwise `none`.
 */
export function resolveConversionStage(
  hasAccount: boolean,
  tiers: readonly (string | null)[],
): EventOrderConversionStage {
  if (!hasAccount) {
    return 'none';
  }

  return tiers.some(isPaidTier) ? 'paid' : 'account';
}

/** The strongest plan among the tiers, for display. */
export function pickBestTier(tiers: readonly (string | null)[]): string | null {
  const paid = tiers.filter(isPaidTier) as string[];
  if (paid.length === 0) {
    return tiers.find((tier) => tier !== null) ?? null;
  }

  const rank = ['creator', 'pro', 'team', 'scale', 'enterprise'];
  return [...paid].sort(
    (a, b) => rank.indexOf(b.toLowerCase()) - rank.indexOf(a.toLowerCase()),
  )[0];
}
