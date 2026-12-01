import { SubscriptionTier } from '@genfeedai/contracts';
import {
  ORGANIZATION_MODULES,
  type OrganizationModuleId,
  videoRetentionDays,
} from '@genfeedai/contracts/constants';
import {
  formatResearchScanLimit,
  getPlanByTier,
  getPlanLabel,
  PAYG_POSTS_PER_DAY,
  PLAN_LIMIT_UNLIMITED,
  PLAN_POSTS_PER_DAY_RANGE,
  type PlanTier,
  RESEARCH_SCAN_LIMITS,
  TIER_PLAN_ENTITLEMENTS,
  type TierLimit,
  type TierPlanEntitlement,
} from '@genfeedai/pricing';
import { getPricingCopy } from '@website-src/i18n/copy/pricing';
import type {
  PricingPageCopy,
  ScanLimitToken,
} from '@website-src/i18n/copy/pricing-types';

/** Plans shown as columns of the compare table, in display order. */
export const COMPARE_TIERS: readonly PlanTier[] = [
  'payg',
  'pro',
  'scale',
  'enterprise',
];

/** Subscription tier whose entitlements back each public plan. */
const ENTITLEMENT_TIER: Record<PlanTier, SubscriptionTier> = {
  enterprise: SubscriptionTier.ENTERPRISE,
  payg: SubscriptionTier.FREE,
  pro: SubscriptionTier.PRO,
  scale: SubscriptionTier.SCALE,
};

export interface PricingCompareRow {
  /** Row label, e.g. "Seats". */
  label: string;
  /** One cell per entry of COMPARE_TIERS, in the same order. */
  values: string[];
}

function entitlementOf(tier: PlanTier): TierPlanEntitlement {
  return TIER_PLAN_ENTITLEMENTS[ENTITLEMENT_TIER[tier]];
}

type CompareCopy = PricingPageCopy['compare'];

const ENGLISH_COMPARE = getPricingCopy('en').compare;

function formatLimit(limit: TierLimit, copy: CompareCopy): string {
  return limit === PLAN_LIMIT_UNLIMITED
    ? copy.words.unlimited
    : copy.words.number(limit);
}

/** Cell value for an included feature; the table renders it as a labelled checkmark. */
export const COMPARE_CHECKMARK = '✓';

function formatFlag(isIncluded: boolean): string {
  return isIncluded ? COMPARE_CHECKMARK : '—';
}

function formatApiRate(tier: PlanTier, copy: CompareCopy): string {
  const { apiAccess, apiRateLimit } = entitlementOf(tier);
  if (!apiAccess) return '—';
  return apiRateLimit === null
    ? copy.words.custom
    : copy.words.apiPerMinute(copy.words.number(apiRateLimit));
}

function formatMonthlyCredits(tier: PlanTier, copy: CompareCopy): string {
  const { includedCredits, type } = getPlanByTier(tier);
  if (includedCredits != null) return copy.words.number(includedCredits);
  return type === 'enterprise' ? copy.words.custom : '—';
}

/** Whether a tier has a subscription (Pay As You Go does not). */
function hasPaidApps(tier: PlanTier): boolean {
  return getPlanByTier(tier).type !== 'payg';
}

/**
 * Whether a tier may use an app. An app that needs a subscription
 * (`ORGANIZATION_MODULES`) is open to subscribers only; the rest are open to
 * every plan. Discovery is trends and competitor ads, Messages the inbox and
 * Automation the workflows.
 */
function unlocksModule(
  tier: PlanTier,
  moduleId: OrganizationModuleId,
): boolean {
  return (
    !ORGANIZATION_MODULES[moduleId].requiresSubscription || hasPaidApps(tier)
  );
}

/** Scans each library allows a tier: "1 a week", "5 a day", "Unlimited". */
function formatScans(tier: PlanTier, copy: CompareCopy): string {
  const limit = RESEARCH_SCAN_LIMITS[ENTITLEMENT_TIER[tier]];
  return copy.words.scans(toScanToken(limit));
}

function toScanToken(
  limit: (typeof RESEARCH_SCAN_LIMITS)[SubscriptionTier],
): ScanLimitToken {
  if (limit === null) return null;
  const hours = Math.round(limit.windowMs / 3_600_000);
  if (limit.windowMs === 7 * 24 * 3_600_000) {
    return { hours, max: limit.maxScans, per: 'week' };
  }
  if (limit.windowMs === 24 * 3_600_000) {
    return { hours, max: limit.maxScans, per: 'day' };
  }
  return { hours, max: limit.maxScans, per: 'hours' };
}

function formatPostsPerDay(tier: PlanTier, copy: CompareCopy): string {
  const [min, max] = PLAN_POSTS_PER_DAY_RANGE.split(' to ').map(Number);
  return hasPaidApps(tier)
    ? copy.words.postsRange(min ?? 0, max ?? 0)
    : copy.words.postsAfterTopUp(PAYG_POSTS_PER_DAY);
}

/**
 * Rows of the pricing compare table. Every cell comes from the plan records or
 * the per-tier entitlements, so repricing or changing a limit in
 * `@genfeedai/pricing` updates the table with it.
 */
export function buildPricingCompareRows(
  copy: CompareCopy = ENGLISH_COMPARE,
): PricingCompareRow[] {
  const cells = (read: (tier: PlanTier) => string) =>
    COMPARE_TIERS.map((tier) => read(tier));
  const { labels, words } = copy;

  return [
    {
      label: labels.credits,
      values: cells((tier) => formatMonthlyCredits(tier, copy)),
    },
    {
      label: labels.seats,
      values: cells((tier) => formatLimit(entitlementOf(tier).seatLimit, copy)),
    },
    {
      label: labels.workspaces,
      values: cells((tier) =>
        formatLimit(entitlementOf(tier).organizationLimit, copy),
      ),
    },
    {
      label: labels.brands,
      values: cells((tier) =>
        formatLimit(entitlementOf(tier).brandLimit, copy),
      ),
    },
    {
      label: labels.storage,
      values: cells((tier) =>
        words.days(videoRetentionDays(hasPaidApps(tier))),
      ),
    },
    {
      // The shared feed of what is trending is open to every account.
      label: labels.trendsFeed,
      values: cells(() => formatFlag(true)),
    },
    {
      label: labels.trendScans,
      values: cells((tier) => formatScans(tier, copy)),
    },
    {
      label: labels.adScans,
      values: cells((tier) => formatScans(tier, copy)),
    },
    {
      // Saving and remixing what a scan finds is open to every account.
      label: labels.saveRemix,
      values: cells(() => formatFlag(true)),
    },
    {
      label: labels.rescan,
      values: cells((tier) => formatFlag(hasPaidApps(tier))),
    },
    {
      label: labels.playTrends,
      values: cells((tier) => formatFlag(unlocksModule(tier, 'discovery'))),
    },
    {
      label: labels.inbox,
      values: cells((tier) =>
        formatFlag(
          unlocksModule(tier, 'messages') && unlocksModule(tier, 'automation'),
        ),
      ),
    },
    {
      label: labels.postsPerDay,
      values: cells((tier) => formatPostsPerDay(tier, copy)),
    },
    {
      label: labels.agentModel,
      values: cells((tier) =>
        hasPaidApps(tier) ? words.yourChoice : words.default,
      ),
    },
    {
      label: labels.quality,
      values: cells((tier) =>
        hasPaidApps(tier) ? formatFlag(true) : words.afterTopUp,
      ),
    },
    {
      label: labels.training,
      values: cells((tier) => formatFlag(entitlementOf(tier).trainingAccess)),
    },
    {
      label: labels.api,
      values: cells((tier) => formatApiRate(tier, copy)),
    },
    {
      label: labels.byok,
      values: cells((tier) => formatFlag(entitlementOf(tier).byokAccess)),
    },
    {
      label: labels.madeForYou,
      values: cells((tier) => formatFlag(tier === 'enterprise')),
    },
  ];
}

/**
 * The fourth column is the done-for-you service, and the pricing card that sells
 * it carries the same name (`serviceOffering.name`), so a buyer sees one offer.
 */
export function getCompareColumnLabels(
  copy: CompareCopy = ENGLISH_COMPARE,
  paygLabel: string = getPlanLabel('payg'),
): string[] {
  return COMPARE_TIERS.map((tier) => {
    if (tier === 'enterprise') return copy.columnLabel;
    return tier === 'payg' ? paygLabel : getPlanLabel(tier);
  });
}
