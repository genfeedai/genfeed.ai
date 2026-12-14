import { SubscriptionTier } from '@genfeedai/contracts';
import { videoRetentionDays } from '@genfeedai/contracts/constants';
import {
  CREATOR_API_RATE_LIMIT,
  DEFAULT_GENERATION_MARGIN_MULTIPLIER,
  FREE_API_RATE_LIMIT,
  getLaunchPrice,
  getPlanByTier,
  IMAGE_CREDIT_COSTS,
  multiplierToMarkupPercent,
  ONBOARDING_STARTER_PACK,
  PAYG_CREDITS_PER_USD,
  PAYG_MIN_PURCHASE_USD,
  PAYG_POSTS_PER_DAY,
  PLAN_COPY,
  PLAN_POSTS_PER_DAY_RANGE,
  PRO_LAUNCH_PROMOTION,
  RESEARCH_SCAN_LIMITS,
  SCALE_API_RATE_LIMIT,
  TEAM_API_RATE_LIMIT,
  TEAM_CLIENT_WORKSPACE_LIMIT,
  TEAM_SEAT_LIMIT,
} from '@genfeedai/pricing';
import { serviceOffering } from '@web-components/landing/service-offering.data';
import type { MarketingLocale } from '../locale-codes';
import { buildPricingCopyDe } from './pricing.de';
import { buildPricingCopyEn } from './pricing.en';
import { buildPricingCopyEs } from './pricing.es';
import { buildPricingCopyFr } from './pricing.fr';
import type {
  PricingCopyBuilder,
  PricingPageCopy,
  PricingTokens,
  ScanLimitToken,
} from './pricing-types';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

function toScanToken(tier: SubscriptionTier): ScanLimitToken {
  const limit = RESEARCH_SCAN_LIMITS[tier];
  if (limit === null) return null;
  const hours = Math.round(limit.windowMs / HOUR_MS);
  if (limit.windowMs === WEEK_MS) {
    return { hours, max: limit.maxScans, per: 'week' };
  }
  if (limit.windowMs === DAY_MS) {
    return { hours, max: limit.maxScans, per: 'day' };
  }
  return { hours, max: limit.maxScans, per: 'hours' };
}

/** The plan numbers the pricing and home copy quote, formatted for one language. */
export function getPricingTokens(locale: MarketingLocale): PricingTokens {
  const number = new Intl.NumberFormat(locale === 'en' ? 'en-US' : locale, {
    useGrouping: 'always',
  });
  const launchPrice = getLaunchPrice('pro');
  const [postsMin, postsMax] =
    PLAN_POSTS_PER_DAY_RANGE.split(' to ').map(Number);

  return {
    apiRateCreator: CREATOR_API_RATE_LIMIT,
    apiRateFree: FREE_API_RATE_LIMIT,
    apiRateScale: SCALE_API_RATE_LIMIT,
    apiRateTeam: TEAM_API_RATE_LIMIT,
    creatorCredits: getPlanByTier('creator').includedCredits ?? 0,
    creatorName: PLAN_COPY.creator.name,
    creatorPrice: getPlanByTier('creator').price ?? 0,
    doneWithYouMonthlyPrice: serviceOffering.startingMonthlyPrice,
    fmt: (value) => number.format(value),
    generationMarkupPercent: multiplierToMarkupPercent(
      DEFAULT_GENERATION_MARGIN_MULTIPLIER,
    ),
    imageMaxCredits: IMAGE_CREDIT_COSTS.image1kTo2k.maxCredits,
    imageMinCredits: IMAGE_CREDIT_COSTS.image1kTo2k.minCredits,
    launch:
      PRO_LAUNCH_PROMOTION === null || launchPrice === null
        ? null
        : {
            launchPrice,
            months: PRO_LAUNCH_PROMOTION.discountMonths,
            price: getPlanByTier('pro').price ?? 0,
          },
    paygMinPurchase: PAYG_MIN_PURCHASE_USD,
    paygPostsPerDay: PAYG_POSTS_PER_DAY,
    postsMax: postsMax ?? 0,
    postsMin: postsMin ?? 0,
    proCredits: getPlanByTier('pro').includedCredits ?? 0,
    proName: PLAN_COPY.pro.name,
    proPrice: getPlanByTier('pro').price ?? 0,
    retentionPaygDays: videoRetentionDays(false),
    retentionSubscriptionDays: videoRetentionDays(true),
    scaleCredits: getPlanByTier('scale').includedCredits ?? 0,
    scaleName: PLAN_COPY.scale.name,
    scalePrice: getPlanByTier('scale').price ?? 0,
    scans: {
      creator: toScanToken(SubscriptionTier.CREATOR),
      free: toScanToken(SubscriptionTier.FREE),
      pro: toScanToken(SubscriptionTier.PRO),
      scale: toScanToken(SubscriptionTier.SCALE),
      team: toScanToken(SubscriptionTier.TEAM),
    },
    starterPayUsd: ONBOARDING_STARTER_PACK.credits / PAYG_CREDITS_PER_USD,
    starterValueUsd:
      (ONBOARDING_STARTER_PACK.credits + (ONBOARDING_STARTER_PACK.bonus ?? 0)) /
      PAYG_CREDITS_PER_USD,
    teamCredits: getPlanByTier('team').includedCredits ?? 0,
    teamName: PLAN_COPY.team.name,
    teamPrice: getPlanByTier('team').price ?? 0,
    teamSeats: TEAM_SEAT_LIMIT,
    teamWorkspaces: TEAM_CLIENT_WORKSPACE_LIMIT,
    usd: (value) => `$${number.format(value)}`,
  };
}

const BUILDERS: Readonly<Record<MarketingLocale, PricingCopyBuilder>> = {
  de: buildPricingCopyDe,
  en: buildPricingCopyEn,
  es: buildPricingCopyEs,
  fr: buildPricingCopyFr,
};

/** The words of /pricing in one language, with the plan numbers filled in. */
export function getPricingCopy(locale: MarketingLocale): PricingPageCopy {
  return BUILDERS[locale](getPricingTokens(locale));
}
