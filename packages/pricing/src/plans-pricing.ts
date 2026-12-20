import {
  ceilDecimalPricingRatio,
  multiplyDecimalPricing,
} from './decimal-pricing';
import {
  describeResearchScans,
  formatResearchScanLimit,
  RESEARCH_SCAN_LIMITS,
} from './research-scan-limits';
import {
  CREATOR_API_RATE_LIMIT,
  FREE_API_RATE_LIMIT,
  SCALE_API_RATE_LIMIT,
  TEAM_API_RATE_LIMIT,
  TEAM_CLIENT_WORKSPACE_LIMIT,
  TEAM_SEAT_LIMIT,
} from './tier-entitlements';
/**
 * Genfeed.ai Pricing Configuration
 *
 * Canonical source for plan and credit pricing.
 * See: https://github.com/genfeedai/genfeed.ai/issues/486
 *
 * Pricing Strategy:
 * - Credits are the user-facing unit of output: 1 credit = $0.01 PAYG.
 * - Pay As You Go has no subscription: buy credit packs, spend on any output
 * - Plans sell access: every app, seats, API limits and BYOK. Their included
 *   credits are a monthly allowance at one cent a credit or better (Creator
 *   $19 → 1,900 credits, without BYOK; Pro $49 → 4,900 credits, matching the
 *   pay-as-you-go rate; Team $149 → 15,000 credits; Scale $499 → 70,000
 *   credits ≈ $700 of PAYG output, a bonus on the bigger plan). Generation sells at 1.5× provider cost and the
 *   margin only changes what a generation costs in credits, never the grant:
 *   a fully spent allowance earns the 1.5× margin alone, and the plans earn
 *   the rest from access and unspent credits.
 * - Seats are never a usage meter: FREE, Creator and Pro are solo (1 seat);
 *   Team includes 5 seats and 3 client workspaces; Scale and Enterprise have
 *   unlimited seats and organizations. Brands and connected channels are unlimited so credits stay
 *   the only output meter (account-sharing can't dodge a usage meter).
 * - BYOK (bring your own provider keys) is a Pro+ subscription feature: BYOK
 *   generations draw no credits and carry no per-usage fee.
 * - Auto picks the model for each format, brief and budget; a user can also
 *   choose one from the models their workspace enables
 *
 * @updated 2026-12-07
 */

import { SubscriptionTier } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants/model-keys.constant';
import { PUBLISHING_QUOTA_CEILINGS } from '@genfeedai/contracts/constants/publishing-quota.constant';
import type {
  CreditPackTier,
  ServiceOfferingProps,
  TrainingPackageProps,
} from '@genfeedai/contracts/interfaces';
import { REVIEWED_RATE_SHEET_ENTRIES } from './reviewed-rates/reviewed-rate-sheet.data';

export type { CreditPackTier, ServiceOfferingProps, TrainingPackageProps };

interface PricingOutputsProps {
  /** Video generation in minutes per month */
  videoMinutes?: number;
  /** Number of images per month */
  images?: number;
  /** Voice generation in minutes per month */
  voiceMinutes?: number;
}

/**
 * Stable plan identifier. Every consumer (copy, data files, UI, structured
 * data) references a plan by tier and resolves the display name through
 * PLAN_LABELS. Nothing outside this file spells a plan name, so renaming a
 * plan is a one-line change here instead of a site-wide find-and-replace.
 */
export type PlanTier =
  | 'payg'
  | 'creator'
  | 'pro'
  | 'team'
  | 'scale'
  | 'enterprise';

/**
 * Canonical display label per tier: the only place a plan name is written.
 */
export const PLAN_LABELS = {
  creator: 'Creator',
  enterprise: 'Enterprise',
  payg: 'Pay As You Go',
  pro: 'Pro',
  scale: 'Scale',
  team: 'Team',
} as const satisfies Record<PlanTier, string>;

export interface PricingPlanProps {
  /** Display label (e.g., "Scale", "Enterprise") */
  label: string;
  /** Stripe price ID for checkout */
  stripePriceId?: string;
  /** Plan type */
  type: 'subscription' | 'payg' | 'self-hosted' | 'enterprise';
  /** Short description */
  description: string;
  /** Billing interval */
  interval: 'month' | 'year' | 'payg';
  /** Credits included every month (subscriptions only) */
  includedCredits?: number | null;
  /** Feature list for pricing card */
  features: string[];
  /** Monthly price in USD (null for contact sales) */
  price: number | null;
  /** Output quotas (videos, images, voice) - user-facing */
  outputs?: PricingOutputsProps | null;
  /** CTA button text */
  cta?: string;
  /** CTA button link */
  ctaHref?: string;
  /** Target audience description */
  target?: string;
  /** Value proposition one-liner */
  valueProposition?: string;
}

/**
 * A plan on the public pricing page. Carries the stable `tier` discriminant so
 * consumers never have to match on the display label.
 */
export interface WebsitePlanProps extends PricingPlanProps {
  tier: PlanTier;
}

const STRIPE_PRICE_IDS = {
  creator: process.env.NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_CREATOR_MONTHLY,
  enterprise:
    process.env.NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_ENTERPRISE_MONTHLY,
  pro: process.env.NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_PRO_MONTHLY,
  scale: process.env.NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY,
  team: process.env.NEXT_PUBLIC_STRIPE_PRICE_SUBSCRIPTION_TEAM_MONTHLY,
} as const;

/** Monthly USD price per tier (null = contact sales). */
const PLAN_PRICES = {
  creator: 19,
  enterprise: null,
  payg: 0,
  pro: 49,
  scale: 499,
  team: 149,
} as const satisfies Record<PlanTier, number | null>;

/**
 * Posts a day per connected account, read from the publishing ceilings: the
 * most a credit buyer may set, and the span a subscriber may set (lowest
 * platform ceiling to highest). Never-paid organizations publish nothing.
 */
const CREDITS_CEILINGS = Object.values(PUBLISHING_QUOTA_CEILINGS.credits);
const PLAN_CEILINGS = Object.values(PUBLISHING_QUOTA_CEILINGS.plan);
export const PAYG_POSTS_PER_DAY = Math.max(...CREDITS_CEILINGS);
export const PLAN_POSTS_PER_DAY_RANGE = `${Math.min(...PLAN_CEILINGS)} to ${Math.max(...PLAN_CEILINGS)}`;

/** Custom PAYG top-up bounds in whole dollars (1 credit = $0.01). */
export const PAYG_CREDITS_PER_USD = 100;
export const PAYG_MIN_PURCHASE_USD = 10;
export const PAYG_MAX_PURCHASE_USD = 10_000;

export interface LaunchPromotionProps {
  /** Stripe promotion code Checkout applies for the customer. */
  code: string;
  /** Dollars the code takes off the Pro monthly price. */
  discountDollars: number;
  /** Months the code applies before the full price returns. */
  discountMonths: number;
}

/**
 * The Pro launch promotion: a Stripe promotion code that takes $10 off Pro for
 * 12 months. Checkout applies it for the customer on the Pro price, and the
 * pricing page shows the price with it taken off, so the page and the charge
 * agree.
 *
 * This one value feeds the pricing card, the term disclosure and Checkout.
 * Retire the promotion by setting it to `null` in the same change that
 * deactivates the code in Stripe: the discounted price and its term leave the
 * page, and Checkout stops looking the code up, together.
 */
export const PRO_LAUNCH_PROMOTION: LaunchPromotionProps | null = {
  code: 'EARLYGENFEED',
  discountDollars: 10,
  discountMonths: 12,
};

/**
 * Monthly price a new customer pays with the launch promotion applied, or null
 * when the tier has no launch promotion or the promotion is retired.
 */
export function getLaunchPrice(
  tier: PlanTier,
  promotion: LaunchPromotionProps | null = PRO_LAUNCH_PROMOTION,
): number | null {
  const price = PLAN_PRICES[tier];

  if (promotion === null || tier !== 'pro' || price == null) {
    return null;
  }

  return price - promotion.discountDollars;
}

/**
 * The launch price term in one sentence ("12 months at $39, then $49"), or null
 * whenever `getLaunchPrice` has no launch price, so the disclosure never
 * outlives the discount it explains.
 */
export function getLaunchPriceTerm(
  tier: PlanTier,
  promotion: LaunchPromotionProps | null = PRO_LAUNCH_PROMOTION,
): string | null {
  const launchPrice = getLaunchPrice(tier, promotion);
  const price = PLAN_PRICES[tier];

  if (promotion === null || launchPrice === null || price == null) {
    return null;
  }

  return `${promotion.discountMonths} months at ${formatPrice(launchPrice)}, then ${formatPrice(price)}`;
}

/**
 * Monthly included credits per paid subscription tier.
 *
 * Published fallback only. The authoritative grant for a live subscription is
 * the `included_monthly_credits` metadata on its Stripe price, so operators and
 * self-hosted deployments can price without a code change. These values are used
 * when a price carries no metadata but its tier is known.
 *
 * One credit is one cent, so Creator 1,900 is $19 of output for $19, Pro 4,900
 * is $49 for $49, Team 15,000 is $150 for $149 and Scale 70,000 is $700 for
 * $499. The generation multiplier
 * only changes what an output costs in credits, never these grants.
 */
export const TIER_INCLUDED_MONTHLY_CREDITS: Record<string, number> = {
  creator: 1_900,
  pro: 4_900,
  scale: 70_000,
  team: 15_000,
};

export const SUBSCRIPTION_PRICE_TIERS = [
  'creator',
  'pro',
  'team',
  'scale',
] as const;
export type SubscriptionPriceTier = (typeof SUBSCRIPTION_PRICE_TIERS)[number];

/**
 * Stable Stripe price contracts keyed by Genfeed tier, never by Stripe product
 * display name, so a renamed wrong price is never accepted.
 */
function subscriptionPriceContract(tier: SubscriptionPriceTier) {
  return {
    currency: 'usd',
    includedMonthlyCredits: TIER_INCLUDED_MONTHLY_CREDITS[tier],
    interval: 'month',
    unitAmount: PLAN_PRICES[tier] * 100,
  } as const;
}

export const SUBSCRIPTION_PRICE_CONTRACTS = {
  creator: subscriptionPriceContract('creator'),
  pro: subscriptionPriceContract('pro'),
  scale: subscriptionPriceContract('scale'),
  team: subscriptionPriceContract('team'),
} as const satisfies Record<
  SubscriptionPriceTier,
  ReturnType<typeof subscriptionPriceContract>
>;

/**
 * Metadata key on a Stripe price that carries its monthly credit grant.
 *
 * This is the authoritative source: whoever owns the Stripe account decides how
 * many credits a price includes, and a self-hosted operator can reprice without
 * touching code or redeploying. Set it on every recurring price, e.g.
 * `stripe prices update price_xxx --metadata included_monthly_credits=4900`.
 */
export const INCLUDED_MONTHLY_CREDITS_METADATA_KEY = 'included_monthly_credits';

/**
 * Reads a credit grant out of Stripe price metadata, which is always a string
 * map and may hold anything an operator typed. Returns null for anything that
 * is not a positive whole number, so callers fail closed on a typo instead of
 * granting `NaN` or a negative balance.
 */
export function parseIncludedMonthlyCredits(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return null;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0) {
    return null;
  }

  return parsed;
}

/** Exchange rate: 1 credit = $0.01 (the pay-as-you-go credit price). */
export const CREDIT_VALUE_DOLLARS = 0.01;
/**
 * Sell price = provider cost × this multiplier, for **generation** billing
 * (`applyMargin`). 1.5 = 33% margin on sell price (decided 2026-12-07; it was
 * 3.33, a 70% margin, until then). The subscription carries the profit, so
 * usage only earns a third. Agent chat carries its own default — see
 * `AGENT_CREDIT_MARGIN_MULTIPLIER` in `@genfeedai/contracts/constants` and
 * `DEFAULT_AGENT_CHAT_MARGIN_MULTIPLIER` in `./agent-chat-margin`.
 */
export const DEFAULT_GENERATION_MARGIN_MULTIPLIER = 1.5;
/** Shared operator safety cap for every stored margin multiplier. */
export const MAX_MARGIN_MULTIPLIER = 10;
function formatPricingNumber(value: number): string {
  return value.toLocaleString('en-US');
}

/**
 * Process-scoped **generation** margin multiplier: sell price = provider
 * cost × multiplier. Hydrated from the
 * `PlatformSetting.marginMultiplierGeneration` operator knob at runtime (API
 * on boot/update, workers per model-discovery run) so that every
 * `applyMargin` call site in a process stays consistent without threading the
 * value through their signatures. Agent chat is billed from its own separate
 * runtime multiplier — see `./agent-chat-margin` — so this value never
 * affects agent chat credits.
 */
let runtimeGenerationMarginMultiplier = DEFAULT_GENERATION_MARGIN_MULTIPLIER;

/** Normalize a candidate multiplier, falling back to `fallback` when invalid. */
export function normalizeMarginMultiplier(
  multiplier: number,
  fallback: number,
): number {
  if (!Number.isFinite(multiplier) || multiplier <= 0) {
    return fallback;
  }

  return Math.min(multiplier, MAX_MARGIN_MULTIPLIER);
}

/**
 * Set the process-scoped generation margin multiplier. Non-finite or
 * non-positive values fall back to the default so a misconfigured knob can
 * never zero out pricing.
 */
export function setRuntimeMarginMultiplier(multiplier: number): void {
  runtimeGenerationMarginMultiplier = normalizeMarginMultiplier(
    multiplier,
    DEFAULT_GENERATION_MARGIN_MULTIPLIER,
  );
}

/** Read the current process-scoped generation margin multiplier. */
export function getRuntimeMarginMultiplier(): number {
  return runtimeGenerationMarginMultiplier;
}

/**
 * What a generation sells for, in USD and before credit rounding, for a given
 * provider cost: the same multiplier `applyMargin` converts to credits,
 * without the whole-credit rounding and the two credit floor. Use it to compare
 * a provider rate with what the rate sheet charges; a per-token or per-second
 * rate is far below one credit, so rounding would hide a loss.
 */
export function sellPriceUsdForProviderCost(
  providerCostUsd: number,
  marginMultiplier: number = runtimeGenerationMarginMultiplier,
): number {
  const safeMultiplier = normalizeMarginMultiplier(
    marginMultiplier,
    DEFAULT_GENERATION_MARGIN_MULTIPLIER,
  );
  return multiplyDecimalPricing(providerCostUsd, safeMultiplier);
}

/**
 * Apply the operator-configured **generation** margin multiplier to provider
 * cost and return the sell price in credits (1 credit = $0.01).
 *
 * Formula: Sell Price (USD) = cost * marginMultiplier
 * Credits = ceil(Sell Price / CREDIT_VALUE_DOLLARS), never below 2.
 *
 * @param providerCostUsd Raw provider cost in USD for one priced line.
 * @param marginMultiplier Sell/cost ratio configured by platform operators in
 *   /admin (see PlatformSetting.marginMultiplierGeneration). 1.0 = provider
 *   cost, 1.5 = 33% margin on sell price. Defaults to the process-scoped
 *   runtime multiplier (see setRuntimeMarginMultiplier). Non-finite or
 *   non-positive values fall back to the default so a misconfigured knob can
 *   never zero out pricing.
 * @example applyMargin(0.15) → 23 credits ($0.225 sell price on $0.15 cost)
 * @example applyMargin(0.50) → 75 credits ($0.75 sell price on $0.50 cost)
 * @example applyMargin(3.2) → 480 credits ($4.80 on a $3.20 clip, ~33% margin)
 * @example applyMargin(0.15, 1.2) → 18 credits ($0.18 sell price)
 */
export function applyMargin(
  providerCostUsd: number,
  marginMultiplier: number = runtimeGenerationMarginMultiplier,
): number {
  const safeMultiplier = normalizeMarginMultiplier(
    marginMultiplier,
    DEFAULT_GENERATION_MARGIN_MULTIPLIER,
  );
  const credits = ceilDecimalPricingRatio(
    [multiplyDecimalPricing(providerCostUsd, safeMultiplier)],
    CREDIT_VALUE_DOLLARS,
  );
  return Math.max(credits, 2); // absolute minimum floor
}

/** HeyGen's per-second avatar renders: photo animation and the trained-look engines. */
const AVATAR_RATE_ENDPOINTS: readonly string[] = [
  MODEL_KEYS.HEYGEN_AVATAR,
  MODEL_KEYS.HEYGEN_AVATAR_IV,
  MODEL_KEYS.HEYGEN_AVATAR_V,
  MODEL_KEYS.HEYGEN_AVATAR_6,
  MODEL_KEYS.HEYGEN_AVATAR_6_TURBO,
];

/** The cheapest and dearest credit price of one output. */
export interface CreditRange {
  maxCredits: number;
  minCredits: number;
}

/**
 * The cheapest and dearest credit price of `quantity` units across the
 * reviewed rates of `endpoints`, at the default margin. Admission prices a run
 * from the same rates, so a public figure cannot drift from the hold.
 */
function reviewedCreditRange(
  provider: string,
  endpoints: readonly string[],
  unit: string,
  quantity: number,
): CreditRange {
  const credits = REVIEWED_RATE_SHEET_ENTRIES.filter(
    (entry) =>
      entry.provider === provider && endpoints.includes(entry.endpoint),
  ).flatMap((entry) =>
    entry.rates
      .filter((rate) => rate.unit === unit)
      .map((rate) =>
        applyMargin(
          rate.unitPriceUsd * quantity,
          DEFAULT_GENERATION_MARGIN_MULTIPLIER,
        ),
      ),
  );
  if (credits.length === 0)
    throw new Error(`No reviewed ${provider} rate per ${unit}`);
  return {
    maxCredits: Math.max(...credits),
    minCredits: Math.min(...credits),
  };
}

/**
 * Credits for an avatar clip of `seconds`, from the reviewed HeyGen
 * per-second rates at the default margin: a photo animation is the floor, an
 * Avatar V digital twin the ceiling. Admission prices a render from the same
 * rates, so the public figure cannot drift from the hold.
 */
export function avatarClipCreditRange(seconds: number): CreditRange {
  return reviewedCreditRange(
    'heygen',
    AVATAR_RATE_ENDPOINTS,
    'second',
    seconds,
  );
}

/**
 * Credits for a Veo 3 clip of `seconds`, from the reviewed Replicate rates at
 * the default margin: the floor is a silent clip, the ceiling one with audio.
 */
export function veo3ClipCreditRange(seconds: number): CreditRange {
  return reviewedCreditRange(
    'replicate',
    [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3],
    'second',
    seconds,
  );
}

/** Public video prices: Veo 3 at the length the website quotes. */
export const VIDEO_CREDIT_COSTS = {
  video8s: veo3ClipCreditRange(8),
} as const;

/** ElevenLabs speech models, each billed per character. */
const SPEECH_RATE_ENDPOINTS: readonly string[] = [
  'elevenlabs/eleven_flash_v2_5',
  'elevenlabs/eleven_multilingual_v2',
  'elevenlabs/eleven_v4',
  'elevenlabs/eleven_v4_turbo',
];

/** Credits for reading `characters` aloud, across the ElevenLabs models. */
export function speechCreditRange(characters: number): CreditRange {
  return reviewedCreditRange(
    'elevenlabs',
    SPEECH_RATE_ENDPOINTS,
    'character',
    characters,
  );
}

/** Public voiceover price: 1,000 characters, a little over a minute read aloud. */
export const VOICE_CREDIT_COSTS = {
  voice1kCharacters: speechCreditRange(1000),
} as const;

/** Standard avatar clip lengths and their credit range. */
export const AVATAR_CREDIT_COSTS = {
  avatar4s: avatarClipCreditRange(4),
} as const;

/** Output sizes the public price quotes for a FLUX.3 image. */
type PublicImageResolution = '1k' | '2k' | '4k';

/**
 * Credits for one FLUX.3 image at `resolution`, from the reviewed Replicate
 * per-output rate at the default margin. Admission prices a Studio image from
 * the same rate, so the public figure cannot drift from the hold.
 */
export function flux3ImageCredits(resolution: PublicImageResolution): number {
  const rate = REVIEWED_RATE_SHEET_ENTRIES.find(
    (entry) =>
      entry.endpoint === MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE,
  )?.rates.find((candidate) => candidate.when.resolution === resolution);
  if (!rate) throw new Error(`No reviewed FLUX.3 image rate for ${resolution}`);
  return applyMargin(rate.unitPriceUsd, DEFAULT_GENERATION_MARGIN_MULTIPLIER);
}

/** Public FLUX.3 image prices: 1K to 2K as a range, 4K on its own. */
export const IMAGE_CREDIT_COSTS = {
  image1kTo2k: {
    maxCredits: flux3ImageCredits('2k'),
    minCredits: flux3ImageCredits('1k'),
  },
  image4k: flux3ImageCredits('4k'),
} as const;

/**
 * Website pricing plans - displayed on public pricing page
 * Free-to-join PAYG credits, subscriptions with included credits, B2B cloud
 */
export const websitePlans: WebsitePlanProps[] = [
  // Pay As You Go Tier - no subscription, credit packs from $10
  {
    cta: 'Buy credits',
    ctaHref: `${process.env.NEXT_PUBLIC_APPS_APP_ENDPOINT || 'https://app.genfeed.ai'}/sign-up?plan=payg`,
    description: 'No subscription: buy credits when you need them',
    features: [
      describeResearchScans(SubscriptionTier.FREE),
      '1 seat, 1 workspace',
      'Unlimited brands and channels',
      `${FREE_API_RATE_LIMIT} API requests/min`,
    ],
    interval: 'payg',
    label: PLAN_LABELS.payg,
    outputs: null,
    price: PLAN_PRICES.payg,
    target: 'Solo creators and small teams starting on one brand',
    tier: 'payg',
    type: 'payg',
    valueProposition:
      'Try Genfeed on one brand. Pay only for what you generate.',
  },

  // Creator Tier - the entry subscription: paid modules at $19
  {
    cta: 'Start Creator',
    ctaHref: `${process.env.NEXT_PUBLIC_APPS_APP_ENDPOINT || 'https://app.genfeed.ai'}/sign-up?plan=creator`,
    description: 'The paid apps for one creator',
    features: [
      describeResearchScans(SubscriptionTier.CREATOR),
      'Inbox and workflows',
      `${PLAN_POSTS_PER_DAY_RANGE} posts a day per account`,
      'Choose your agent model',
      `${CREATOR_API_RATE_LIMIT} API requests/min`,
    ],
    includedCredits: TIER_INCLUDED_MONTHLY_CREDITS.creator,
    interval: 'month',
    label: PLAN_LABELS.creator,
    outputs: null,
    price: PLAN_PRICES.creator,
    stripePriceId: STRIPE_PRICE_IDS.creator,
    target: 'Solo creators',
    tier: 'creator',
    type: 'subscription',
    valueProposition:
      'Automation, inbox and discovery for one creator, with credits included.',
  },

  // Pro Tier - one creator or brand, every app
  {
    cta: 'Start Pro',
    ctaHref: `${process.env.NEXT_PUBLIC_APPS_APP_ENDPOINT || 'https://app.genfeed.ai'}/sign-up?plan=pro`,
    description: 'Every app for one creator or brand',
    features: [
      `Trend scans in your niche: ${formatResearchScanLimit(RESEARCH_SCAN_LIMITS[SubscriptionTier.PRO])}`,
      `Competitor ad scans: ${formatResearchScanLimit(RESEARCH_SCAN_LIMITS[SubscriptionTier.PRO])}`,
      'Watched competitors rescanned for you',
      'Play trend videos in Genfeed',
      'Inbox and workflows',
      `${PLAN_POSTS_PER_DAY_RANGE} posts a day per account`,
      'Choose your agent model',
      'Bring your own key',
    ],
    includedCredits: TIER_INCLUDED_MONTHLY_CREDITS.pro,
    interval: 'month',
    label: PLAN_LABELS.pro,
    outputs: null,
    price: PLAN_PRICES.pro,
    stripePriceId: STRIPE_PRICE_IDS.pro,
    target: 'Creators and single brands',
    tier: 'pro',
    type: 'subscription',
    valueProposition:
      'Every app, with credits included, for one workspace and one seat.',
  },

  // Team Tier - a small team or agency, a few client workspaces
  {
    cta: 'Start Team',
    ctaHref: `${process.env.NEXT_PUBLIC_APPS_APP_ENDPOINT || 'https://app.genfeed.ai'}/sign-up?plan=team`,
    description: 'Every app for a small team and its first clients',
    features: [
      `Trend scans and competitor ad scans: ${formatResearchScanLimit(RESEARCH_SCAN_LIMITS[SubscriptionTier.TEAM])} each`,
      'Everything else in Pro',
      `${TEAM_SEAT_LIMIT} seats`,
      `${TEAM_CLIENT_WORKSPACE_LIMIT} client workspaces`,
      `${TEAM_API_RATE_LIMIT} API requests/min`,
    ],
    includedCredits: TIER_INCLUDED_MONTHLY_CREDITS.team,
    interval: 'month',
    label: PLAN_LABELS.team,
    outputs: null,
    price: PLAN_PRICES.team,
    stripePriceId: STRIPE_PRICE_IDS.team,
    target: 'Small teams and agencies',
    tier: 'team',
    type: 'subscription',
    valueProposition:
      'Share one plan with your team and run your first client workspaces.',
  },

  // Scale Tier - higher-entry team studio
  {
    cta: 'Start Scale',
    ctaHref: `${process.env.NEXT_PUBLIC_APPS_APP_ENDPOINT || 'https://app.genfeed.ai'}/sign-up?plan=scale`,
    description: 'One studio for teams, organizations, and brands',
    features: [
      `Trend scans and competitor ad scans: ${formatResearchScanLimit(RESEARCH_SCAN_LIMITS[SubscriptionTier.SCALE])} each`,
      'Everything else in Team',
      'Unlimited seats and client workspaces',
      'Brand model training',
      `${SCALE_API_RATE_LIMIT} API requests/min`,
    ],
    includedCredits: TIER_INCLUDED_MONTHLY_CREDITS.scale,
    interval: 'month',
    label: PLAN_LABELS.scale,
    outputs: null,
    price: PLAN_PRICES.scale,
    stripePriceId: STRIPE_PRICE_IDS.scale,
    target: 'Agencies running content for multiple clients',
    tier: 'scale',
    type: 'subscription',
    valueProposition:
      'Run every client from one studio, each with its own brand context and approvals.',
  },

  // Enterprise Tier - custom deployment
  {
    cta: 'Book a call',
    // Calls are booked on the website's done-with-you page, never straight on
    // the booking page, so every booking starts from the same context.
    ctaHref: '/done-with-you#book',
    description: 'Custom studio, governance, and support',
    features: [
      'Custom credit terms',
      'Unlimited seats',
      'Unlimited organizations',
      'Unlimited brands and connected channels',
      'Full API access (custom rate limits)',
      'Dedicated account manager and Slack support',
    ],
    interval: 'month',
    label: PLAN_LABELS.enterprise,
    outputs: null,
    price: PLAN_PRICES.enterprise,
    stripePriceId: STRIPE_PRICE_IDS.enterprise,
    target: 'Studios and large teams',
    tier: 'enterprise',
    type: 'enterprise',
    valueProposition: 'Your own AI content operating system, fully managed.',
  },
];

/**
 * Get plan by label
 */
export function getPlanByLabel(label: string): WebsitePlanProps | undefined {
  return websitePlans.find(
    (plan) => plan.label.toLowerCase() === label.toLowerCase(),
  );
}

/**
 * Get a plan by its stable tier identifier. Throws if the tier is missing so a
 * mistyped or removed plan fails at build time instead of rendering blank copy.
 */
export function getPlanByTier(tier: PlanTier): WebsitePlanProps {
  const plan = websitePlans.find((candidate) => candidate.tier === tier);

  if (!plan) {
    throw new Error(`Missing pricing plan for tier: ${tier}`);
  }

  return plan;
}

/**
 * Display name for a tier. Use this everywhere a plan is named in copy.
 */
export function getPlanLabel(tier: PlanTier): string {
  return PLAN_LABELS[tier];
}

/**
 * Display name for a stored tier string. A tier with a plan label uses it; any
 * other value is capitalised, and a missing tier reads as `fallback`.
 */
export function formatTierLabel(
  tier: string | null | undefined,
  fallback: string,
): string {
  if (!tier) {
    return fallback;
  }

  if (Object.getOwnPropertyDescriptor(PLAN_LABELS, tier)) {
    return PLAN_LABELS[tier as PlanTier];
  }

  return tier.charAt(0).toUpperCase() + tier.slice(1);
}

/**
 * Marketing price label for a tier, e.g. "$49/mo", "From $10", "Custom".
 * Pay As You Go has no monthly price: it starts with the smallest credit pack.
 * Cloud has no free tier, so no plan is labelled free.
 */
export function formatPlanPriceLabel(tier: PlanTier): string {
  const { price } = getPlanByTier(tier);

  if (price === null) {
    return 'Custom';
  }
  if (price === 0) {
    return `From $${formatPricingNumber(PAYG_MIN_PURCHASE_USD)}`;
  }

  return `$${formatPricingNumber(price)}/mo`;
}

/**
 * Long-form price for prose, e.g. "$49/month", "credits from $10", "custom".
 */
export function formatPlanMonthlyPrice(tier: PlanTier): string {
  const { price } = getPlanByTier(tier);

  if (price === null) {
    return 'custom';
  }
  if (price === 0) {
    return `credits from $${formatPricingNumber(PAYG_MIN_PURCHASE_USD)}`;
  }

  return `$${formatPricingNumber(price)}/month`;
}

/**
 * Included monthly credits for prose, e.g. "4,900 credits". Empty string for
 * tiers that grant no monthly credits.
 */
export function formatPlanIncludedCredits(tier: PlanTier): string {
  const { includedCredits } = getPlanByTier(tier);

  if (includedCredits == null) {
    return '';
  }

  return `${formatPricingNumber(includedCredits)} credits`;
}

/**
 * Pay-as-you-go value of a tier's included credits, e.g. "$59". Empty string
 * for tiers that grant no monthly credits.
 */
export function formatPlanIncludedCreditsValue(tier: PlanTier): string {
  const { includedCredits } = getPlanByTier(tier);

  if (includedCredits == null) {
    return '';
  }

  return `$${formatPricingNumber(includedCredits * CREDIT_VALUE_DOLLARS)}`;
}

/**
 * How much cheaper a tier's included credits are than the standard PAYG rate,
 * e.g. "~17%". Derived from the tier's own price and credit grant so repricing
 * a plan can never leave a stale percentage in marketing copy. Empty string for
 * tiers with no price or no monthly credits.
 */
export function formatPlanCreditRateAdvantage(tier: PlanTier): string {
  const { includedCredits, price } = getPlanByTier(tier);

  if (includedCredits == null || !price) {
    return '';
  }

  const effectiveRate = price / includedCredits;
  const advantage = 1 - effectiveRate / CREDIT_VALUE_DOLLARS;

  return `~${Math.round(advantage * 100)}%`;
}

/**
 * Ready-to-interpolate copy tokens for one plan.
 */
export interface PlanCopyProps {
  /** How much cheaper included credits are than PAYG, e.g. "~17%" ('' when none). */
  creditRateAdvantage: string;
  /** Included monthly credits in prose, e.g. "4,900 credits" ('' when none). */
  includedCredits: string;
  /** PAYG value of the included credits, e.g. "$59" ('' when none). */
  includedCreditsValue: string;
  /** Prose price, e.g. "$49/month", "credits from $10", "custom". */
  monthlyPrice: string;
  /** Display name, e.g. "Scale". */
  name: string;
  /** Name plus prose price, e.g. "Scale ($499/month)". */
  nameWithPrice: string;
  /** Compact price label, e.g. "$49/mo", "From $10", "Custom". */
  priceLabel: string;
}

function buildPlanCopy(tier: PlanTier): PlanCopyProps {
  const name = getPlanLabel(tier);
  const monthlyPrice = formatPlanMonthlyPrice(tier);

  return {
    creditRateAdvantage: formatPlanCreditRateAdvantage(tier),
    includedCredits: formatPlanIncludedCredits(tier),
    includedCreditsValue: formatPlanIncludedCreditsValue(tier),
    monthlyPrice,
    name,
    nameWithPrice: `${name} (${monthlyPrice})`,
    priceLabel: formatPlanPriceLabel(tier),
  };
}

/**
 * Every plan name, price, and credit grant that appears in marketing copy.
 * Interpolate from here instead of writing a plan name or price into a string,
 * so renaming or repricing a plan updates every surface at once.
 */
export const PLAN_COPY = {
  creator: buildPlanCopy('creator'),
  enterprise: buildPlanCopy('enterprise'),
  payg: buildPlanCopy('payg'),
  pro: buildPlanCopy('pro'),
  scale: buildPlanCopy('scale'),
  team: buildPlanCopy('team'),
} satisfies Record<PlanTier, PlanCopyProps>;

/**
 * Get Scale tier plan
 */
export function getScalePlan(): WebsitePlanProps {
  return getPlanByTier('scale');
}

/**
 * Get Enterprise tier plan
 */
export function getEnterprisePlan(): WebsitePlanProps {
  return getPlanByTier('enterprise');
}

/**
 * Format price for display
 */
export function formatPrice(price: number | null): string {
  if (price === null) {
    return 'Contact Sales';
  }
  if (price === 0) {
    return 'Free';
  }
  return `$${formatPricingNumber(price)}`;
}

/**
 * Format outputs for display
 */
export function formatOutputs(
  outputs: PricingPlanProps['outputs'],
): string | null {
  if (!outputs) {
    return null;
  }

  const parts: string[] = [];
  if (outputs.videoMinutes) {
    parts.push(`${outputs.videoMinutes} min video`);
  }
  if (outputs.images) {
    parts.push(`${formatPricingNumber(outputs.images)} images`);
  }
  if (outputs.voiceMinutes) {
    parts.push(`${outputs.voiceMinutes} min voice`);
  }

  return parts.join(' · ');
}

/**
 * PAYG credit top-up presets (Replicate-style). Flat rate: 1 credit = $0.01,
 * no bonus. Checkout also accepts any custom amount between the min and max
 * below; the presets are just convenient defaults.
 */
export const PAYG_CREDIT_PACKS: CreditPackTier[] = [
  { bonus: null, credits: 1_000, label: '$10' },
  { bonus: null, credits: 2_000, label: '$20' },
  { bonus: null, credits: 5_000, label: '$50' },
  { bonus: null, credits: 10_000, label: '$100' },
  { bonus: null, credits: 100_000, label: '$1,000' },
];

/**
 * The first payment the onboarding offers: pay $5, get $10 of credits. It is
 * a PAYG checkout of 500 credits with 500 bonus credits, sold only to an
 * organization that never paid, once. It sits below the PAYG minimum on
 * purpose, so it is never one of the top-up presets.
 */
export const ONBOARDING_STARTER_OFFER = 'onboarding-starter';
export const ONBOARDING_STARTER_PACK: CreditPackTier = {
  bonus: 500,
  credits: 500,
  label: '$5',
};

/**
 * The same $5 first payment for a workspace an AI agent opened before any
 * person signed in. It grants only what was paid; the bonus waits for the
 * person's verified login.
 */
export const AGENT_SIGNUP_OFFER = 'agent-signup';
export type CheckoutOffer =
  | typeof ONBOARDING_STARTER_OFFER
  | typeof AGENT_SIGNUP_OFFER;

/**
 * The pack a PAYG checkout of `paidCredits` sells: the $5 start only with its
 * offer and its exact amount, otherwise the matching top-up preset, if any.
 */
export function resolvePaygCreditPack(
  paidCredits: number,
  offer?: string | null,
): CreditPackTier | undefined {
  return offer === ONBOARDING_STARTER_OFFER &&
    paidCredits === ONBOARDING_STARTER_PACK.credits
    ? ONBOARDING_STARTER_PACK
    : PAYG_CREDIT_PACKS.find((p) => p.credits === paidCredits);
}

/** Subset of top-up presets shown on public marketing pages (website, home). */
export const WEBSITE_CREDIT_PACKS = PAYG_CREDIT_PACKS.filter((p) =>
  ['$10', '$100', '$1,000'].includes(p.label),
);

/**
 * Get total credits for a pack (base + bonus).
 */
export function creditPackTotalCredits(pack: CreditPackTier): number {
  return pack.credits + (pack.bonus ?? 0);
}

/**
 * Calculate the dollar price for a credit pack.
 * Exchange rate: 1 credit = $0.01 (bonus credits are free).
 */
export function creditPackPrice(pack: CreditPackTier): number {
  return pack.credits * 0.01;
}
