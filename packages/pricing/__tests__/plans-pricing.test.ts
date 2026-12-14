import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { CreditPackTier } from '@genfeedai/contracts/interfaces';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AVATAR_CREDIT_COSTS,
  applyMargin,
  avatarClipCreditRange,
  CREDIT_VALUE_DOLLARS,
  creditPackPrice,
  creditPackTotalCredits,
  creditsToOutputEstimate,
  DEFAULT_GENERATION_MARGIN_MULTIPLIER,
  flux3ImageCredits,
  formatOutputs,
  formatPlanIncludedCredits,
  formatPlanMonthlyPrice,
  formatPlanPriceLabel,
  formatPrice,
  formatTierLabel,
  getEnterprisePlan,
  getLaunchPrice,
  getLaunchPriceTerm,
  getPlanByLabel,
  getPlanByTier,
  getPlanLabel,
  getRuntimeMarginMultiplier,
  getScalePlan,
  IMAGE_CREDIT_COSTS,
  INTERNAL_CREDIT_COSTS,
  type LaunchPromotionProps,
  MAX_MARGIN_MULTIPLIER,
  ONBOARDING_STARTER_OFFER,
  ONBOARDING_STARTER_PACK,
  PAYG_CREDIT_PACKS,
  PAYG_CREDITS_PER_USD,
  PLAN_COPY,
  PLAN_LABELS,
  PRO_LAUNCH_PROMOTION,
  resolvePaygCreditPack,
  SUBSCRIPTION_PRICE_CONTRACTS,
  setRuntimeMarginMultiplier,
  TIER_INCLUDED_MONTHLY_CREDITS,
  VIDEO_CREDIT_COSTS,
  WEBSITE_CREDIT_PACKS,
  websitePlans,
} from '../src/plans-pricing';
import { REVIEWED_RATE_SHEET_ENTRIES } from '../src/reviewed-rates';

describe('plan lookups', () => {
  it('finds plans by label case-insensitively', () => {
    expect(getPlanByLabel('scale')?.tier).toBe('scale');
    expect(getPlanByLabel('PAY AS YOU GO')?.tier).toBe('payg');
    expect(getPlanByLabel('nonexistent')).toBeUndefined();
  });

  it('finds plans by tier and throws for a missing tier', () => {
    expect(getPlanByTier('scale').label).toBe(PLAN_LABELS.scale);
    const missingTier = 'missing' as unknown as Parameters<
      typeof getPlanByTier
    >[0];
    expect(() => getPlanByTier(missingTier)).toThrow(
      'Missing pricing plan for tier: missing',
    );
  });

  it('exposes tier-specific accessors', () => {
    expect(getScalePlan().tier).toBe('scale');
    expect(getEnterprisePlan().tier).toBe('enterprise');
  });

  it('resolves display labels through getPlanLabel', () => {
    expect(getPlanLabel('payg')).toBe('Pay As You Go');
    expect(getPlanLabel('enterprise')).toBe('Enterprise');
  });

  it('lists exactly one plan per tier', () => {
    const tiers = websitePlans.map((plan) => plan.tier);

    expect(tiers).toEqual([
      'payg',
      'creator',
      'pro',
      'team',
      'scale',
      'enterprise',
    ]);
  });
});

describe('plan price formatting', () => {
  it('formats compact price labels per tier', () => {
    expect(formatPlanPriceLabel('payg')).toBe('From $10');
    expect(formatPlanPriceLabel('creator')).toBe('$19/mo');
    expect(formatPlanPriceLabel('pro')).toBe('$49/mo');
    expect(formatPlanPriceLabel('team')).toBe('$149/mo');
    expect(formatPlanPriceLabel('scale')).toBe('$499/mo');
    expect(formatPlanPriceLabel('enterprise')).toBe('Custom');
  });

  it('formats prose monthly prices per tier', () => {
    expect(formatPlanMonthlyPrice('payg')).toBe('credits from $10');
    expect(formatPlanMonthlyPrice('pro')).toBe('$49/month');
    expect(formatPlanMonthlyPrice('scale')).toBe('$499/month');
    expect(formatPlanMonthlyPrice('enterprise')).toBe('custom');
  });

  it('formats included credits per tier', () => {
    expect(formatPlanIncludedCredits('pro')).toBe('4,900 credits');
    expect(formatPlanIncludedCredits('scale')).toBe('70,000 credits');
    expect(formatPlanIncludedCredits('payg')).toBe('');
    expect(formatPlanIncludedCredits('enterprise')).toBe('');
  });

  it('builds PLAN_COPY tokens from the same sources', () => {
    expect(PLAN_COPY.scale).toEqual({
      creditRateAdvantage: '~29%',
      includedCredits: '70,000 credits',
      includedCreditsValue: '$700',
      monthlyPrice: '$499/month',
      name: 'Scale',
      nameWithPrice: 'Scale ($499/month)',
      priceLabel: '$499/mo',
    });
    expect(PLAN_COPY.enterprise.nameWithPrice).toBe('Enterprise (custom)');
  });

  it('leaves derived credit-rate copy empty for tiers without a priced grant', () => {
    expect(PLAN_COPY.payg.creditRateAdvantage).toBe('');
    expect(PLAN_COPY.payg.includedCreditsValue).toBe('');
    expect(PLAN_COPY.enterprise.creditRateAdvantage).toBe('');
    expect(PLAN_COPY.enterprise.includedCreditsValue).toBe('');
  });

  // Pro and Creator are priced at the PAYG rate (no bonus); only Scale
  // carries a credit bonus over it.
  it.each([
    { bonus: 0, tier: 'creator' },
    { bonus: 0, tier: 'pro' },
    { bonus: 0.4, tier: 'scale' },
  ] as const)(
    'prices $tier at a $bonus credit bonus over the PAYG rate',
    ({ bonus, tier }) => {
      const { includedCredits, price } = getPlanByTier(tier);
      const actualBonus =
        (Number(includedCredits) * CREDIT_VALUE_DOLLARS) / Number(price) - 1;

      expect(actualBonus).toBeCloseTo(bonus, 1);
    },
  );

  // The grants are one cent a credit or better and never move with the
  // generation multiplier: a lower margin changes what an output costs in
  // credits, not what a plan gives.
  it.each(['creator', 'pro', 'team', 'scale'] as const)(
    'gives at least a cent a credit on %s',
    (tier) => {
      const { includedCredits, price } = getPlanByTier(tier);

      expect(
        Number(includedCredits) * CREDIT_VALUE_DOLLARS,
      ).toBeGreaterThanOrEqual(Number(price));
    },
  );

  it('sells generation at 1.5x provider cost, a 33% margin', () => {
    expect(DEFAULT_GENERATION_MARGIN_MULTIPLIER).toBe(1.5);
  });

  it.each([
    { expected: 39, tier: 'pro' },
    { expected: null, tier: 'scale' },
    { expected: null, tier: 'payg' },
    { expected: null, tier: 'enterprise' },
  ] as const)(
    'prices $tier at $expected with the launch code',
    ({ expected, tier }) => {
      expect(getLaunchPrice(tier)).toBe(expected);
    },
  );

  it('discloses the term of the live launch promotion on Pro only', () => {
    expect(getLaunchPriceTerm('pro')).toBe('12 months at $39, then $49');
    expect(getLaunchPriceTerm('scale')).toBeNull();
    expect(getLaunchPriceTerm('payg')).toBeNull();
    expect(getLaunchPriceTerm('enterprise')).toBeNull();
  });

  it('keeps the live launch promotion in step with the Pro price it discounts', () => {
    expect(PRO_LAUNCH_PROMOTION).toEqual({
      code: 'EARLYGENFEED',
      discountDollars: 10,
      discountMonths: 12,
    });
  });

  it.each([
    {
      expectedPrice: 29,
      expectedTerm: '6 months at $29, then $49',
      promotion: { code: 'FIXTURE', discountDollars: 20, discountMonths: 6 },
    },
    { expectedPrice: null, expectedTerm: null, promotion: null },
  ] as Array<{
    expectedPrice: number | null;
    expectedTerm: string | null;
    promotion: LaunchPromotionProps | null;
  }>)(
    'derives the Pro launch price and term from the promotion ($promotion)',
    ({ expectedPrice, expectedTerm, promotion }) => {
      expect(getLaunchPrice('pro', promotion)).toBe(expectedPrice);
      expect(getLaunchPriceTerm('pro', promotion)).toBe(expectedTerm);
    },
  );

  it('formats standalone prices', () => {
    expect(formatPrice(null)).toBe('Contact Sales');
    expect(formatPrice(0)).toBe('Free');
    expect(formatPrice(1234)).toBe('$1,234');
  });
});

describe('formatOutputs', () => {
  it('returns null when no outputs are configured', () => {
    expect(formatOutputs(null)).toBeNull();
    expect(formatOutputs(undefined)).toBeNull();
  });

  it('joins present output quotas with a separator', () => {
    expect(
      formatOutputs({ images: 1000, videoMinutes: 10, voiceMinutes: 30 }),
    ).toBe('10 min video · 1,000 images · 30 min voice');
    expect(formatOutputs({ images: 500 })).toBe('500 images');
    expect(formatOutputs({})).toBe('');
  });
});

describe('applyMargin and runtime margin multiplier (generation)', () => {
  afterEach(() => {
    setRuntimeMarginMultiplier(DEFAULT_GENERATION_MARGIN_MULTIPLIER);
  });

  it('applies the default 1.5× multiplier (33% margin) and converts to credits', () => {
    expect(applyMargin(0.15)).toBe(23);
    expect(applyMargin(0.5)).toBe(75);
    expect(applyMargin(0.04)).toBe(6);
  });

  it('applies the multiplier to every dollar of cost', () => {
    expect(applyMargin(0.4)).toBe(60);
    expect(applyMargin(0.7)).toBe(105);
    expect(applyMargin(3.2)).toBe(480);
  });

  it('applies an operator multiplier above 2× to the whole cost, with no taper', () => {
    expect(applyMargin(0.5, 3.33)).toBe(167);
    expect(applyMargin(0.4, 3.33)).toBe(134);
    // $3.20 x 3.33 = $10.656, exact decimal math, no float drift.
    expect(applyMargin(3.2, 3.33)).toBe(1066);
    expect(applyMargin(0.7, 3.33)).toBe(234);
  });

  it('scales by an explicit margin multiplier', () => {
    expect(applyMargin(0.15, 1.2)).toBe(18);
    expect(applyMargin(0.15, 1)).toBe(15);
  });

  it('enforces the 2-credit floor', () => {
    expect(applyMargin(0)).toBe(2);
    expect(applyMargin(0.0001)).toBe(2);
  });

  it('falls back to the 1.5 default for invalid multipliers', () => {
    expect(applyMargin(0.15, 0)).toBe(23);
    expect(applyMargin(0.15, -3)).toBe(23);
    expect(applyMargin(0.15, Number.NaN)).toBe(23);
    expect(applyMargin(0.15, Number.POSITIVE_INFINITY)).toBe(23);
  });

  it('clamps multipliers to MAX_MARGIN_MULTIPLIER', () => {
    expect(applyMargin(0.15, MAX_MARGIN_MULTIPLIER * 5)).toBe(
      applyMargin(0.15, MAX_MARGIN_MULTIPLIER),
    );
  });

  it('uses the process-scoped runtime multiplier by default', () => {
    expect(getRuntimeMarginMultiplier()).toBe(
      DEFAULT_GENERATION_MARGIN_MULTIPLIER,
    );

    setRuntimeMarginMultiplier(2);

    expect(getRuntimeMarginMultiplier()).toBe(2);
    expect(applyMargin(0.15)).toBe(30);
  });

  it('normalizes invalid runtime multipliers back to the 3.33 default', () => {
    setRuntimeMarginMultiplier(-1);
    expect(getRuntimeMarginMultiplier()).toBe(
      DEFAULT_GENERATION_MARGIN_MULTIPLIER,
    );

    setRuntimeMarginMultiplier(Number.NaN);
    expect(getRuntimeMarginMultiplier()).toBe(
      DEFAULT_GENERATION_MARGIN_MULTIPLIER,
    );

    setRuntimeMarginMultiplier(MAX_MARGIN_MULTIPLIER * 2);
    expect(getRuntimeMarginMultiplier()).toBe(MAX_MARGIN_MULTIPLIER);
  });
});

describe('credit packs', () => {
  it('exports the canonical PAYG credit conversion rate', () => {
    expect(PAYG_CREDITS_PER_USD).toBe(100);
  });

  it('computes total credits including bonus', () => {
    const pack: CreditPackTier = { bonus: 200, credits: 1000, label: '$10' };

    expect(creditPackTotalCredits(pack)).toBe(1200);
    expect(creditPackTotalCredits(PAYG_CREDIT_PACKS[0] as CreditPackTier)).toBe(
      1000,
    );
  });

  it('prices packs at 1 credit = $0.01', () => {
    expect(creditPackPrice({ bonus: null, credits: 1000, label: '$10' })).toBe(
      10,
    );
  });

  it('exposes a marketing subset of the PAYG packs', () => {
    expect(WEBSITE_CREDIT_PACKS.map((pack) => pack.label)).toEqual([
      '$10',
      '$100',
      '$1,000',
    ]);
    for (const pack of WEBSITE_CREDIT_PACKS) {
      expect(PAYG_CREDIT_PACKS).toContain(pack);
    }
  });
  it('sells the $5 start only with its offer and its exact amount', () => {
    expect(resolvePaygCreditPack(500, ONBOARDING_STARTER_OFFER)).toBe(
      ONBOARDING_STARTER_PACK,
    );
    expect(resolvePaygCreditPack(500)).toBeUndefined();
    expect(resolvePaygCreditPack(1_000, ONBOARDING_STARTER_OFFER)).toBe(
      PAYG_CREDIT_PACKS.find((pack) => pack.credits === 1_000),
    );
  });
});

describe('creditsToOutputEstimate', () => {
  it('estimates rounded output volumes from credits', () => {
    expect(creditsToOutputEstimate(10_000)).toEqual({
      images: 200,
      videoMinutes: 2,
      voiceMinutes: 600,
    });
  });

  it('returns zeroes for zero credits', () => {
    expect(creditsToOutputEstimate(0)).toEqual({
      images: 0,
      videoMinutes: 0,
      voiceMinutes: 0,
    });
  });
});

describe('pricing constants', () => {
  it('publishes Stripe contracts by tier rather than product display name', () => {
    expect(SUBSCRIPTION_PRICE_CONTRACTS.creator).toEqual({
      currency: 'usd',
      includedMonthlyCredits: 1_900,
      interval: 'month',
      unitAmount: 1_900,
    });
    expect(SUBSCRIPTION_PRICE_CONTRACTS.pro).toEqual({
      currency: 'usd',
      includedMonthlyCredits: 4_900,
      interval: 'month',
      unitAmount: 4_900,
    });
    expect(SUBSCRIPTION_PRICE_CONTRACTS.team).toEqual({
      currency: 'usd',
      includedMonthlyCredits: 15_000,
      interval: 'month',
      unitAmount: 14_900,
    });
    expect(SUBSCRIPTION_PRICE_CONTRACTS.scale).toEqual({
      currency: 'usd',
      includedMonthlyCredits: 70_000,
      interval: 'month',
      unitAmount: 49_900,
    });
  });

  it('prices every metered unit at its published credit cost', () => {
    expect(INTERNAL_CREDIT_COSTS.image).toBe(50);
    expect(INTERNAL_CREDIT_COSTS.image4k).toBe(100);
    expect(INTERNAL_CREDIT_COSTS.videoPerSecond).toBe(75);
    expect(INTERNAL_CREDIT_COSTS.voicePerMinute).toBe(17);
  });

  it('derives duration helpers from the per-second costs', () => {
    expect(VIDEO_CREDIT_COSTS.video4s).toBe(
      INTERNAL_CREDIT_COSTS.videoPerSecond * 4,
    );
    expect(VIDEO_CREDIT_COSTS.video15s).toBe(1125);
  });

  it('derives the avatar clip range from the reviewed HeyGen per-second rates', () => {
    const avatarEndpoints: readonly string[] = [
      MODEL_KEYS.HEYGEN_AVATAR,
      MODEL_KEYS.HEYGEN_AVATAR_IV,
      MODEL_KEYS.HEYGEN_AVATAR_V,
      MODEL_KEYS.HEYGEN_AVATAR_6,
      MODEL_KEYS.HEYGEN_AVATAR_6_TURBO,
    ];
    const avatarRates = REVIEWED_RATE_SHEET_ENTRIES.filter(
      (entry) =>
        entry.provider === 'heygen' && avatarEndpoints.includes(entry.endpoint),
    ).flatMap((entry) => entry.rates.map((rate) => rate.unitPriceUsd));
    const clip = (usdPerSecond: number) =>
      applyMargin(usdPerSecond * 4, DEFAULT_GENERATION_MARGIN_MULTIPLIER);

    expect(AVATAR_CREDIT_COSTS.avatar4s).toEqual({
      maxCredits: clip(Math.max(...avatarRates)),
      minCredits: clip(Math.min(...avatarRates)),
    });
    // Photo animation $0.0385/s and Avatar 6 at 2K $0.145/s, 4 s at the 1.5
    // margin.
    expect(AVATAR_CREDIT_COSTS.avatar4s).toEqual({
      maxCredits: 87,
      minCredits: 24,
    });
    // An Avatar IV digital twin ($0.0805/s) falls inside the range.
    expect(clip(0.0805)).toBe(49);
  });

  it('prices the public FLUX.3 image from the reviewed rates, not a flat 50', () => {
    // $0.024, $0.05 and $0.3035 per image at the 1.5 margin.
    expect(flux3ImageCredits('1k')).toBe(4);
    expect(flux3ImageCredits('2k')).toBe(8);
    expect(flux3ImageCredits('4k')).toBe(46);
    expect(IMAGE_CREDIT_COSTS).toEqual({
      image1kTo2k: { maxCredits: 8, minCredits: 4 },
      image4k: 46,
    });
  });

  it('scales an avatar clip with its length the way admission holds it', () => {
    // Avatar 6 at 2K, $1.45 for 10 s, and the photo animation, $0.385.
    expect(avatarClipCreditRange(10)).toEqual({
      maxCredits: 218,
      minCredits: 58,
    });
  });
});

describe('website plan catalogue', () => {
  it('publishes the six plans in presentation order', () => {
    expect(websitePlans.map((plan) => plan.label)).toEqual([
      'Pay As You Go',
      'Creator',
      'Pro',
      'Team',
      'Scale',
      'Enterprise',
    ]);
    expect(websitePlans.map((plan) => plan.type)).toEqual([
      'payg',
      'subscription',
      'subscription',
      'subscription',
      'subscription',
      'enterprise',
    ]);
    expect(websitePlans.map((plan) => plan.price)).toEqual([
      0,
      19,
      49,
      149,
      499,
      null,
    ]);
  });

  it('labels every plan from PLAN_LABELS', () => {
    for (const plan of websitePlans) {
      expect(plan.label).toBe(PLAN_LABELS[plan.tier]);
      expect(getPlanLabel(plan.tier)).toBe(plan.label);
    }
  });

  it('sells pay-as-you-go for free with no included credits', () => {
    const payg = getPlanByTier('payg');

    expect(payg.price).toBe(0);
    expect(payg.outputs).toBeNull();
    expect(payg.includedCredits).toBeUndefined();
    expect(payg.features).toContain(
      '1 trend scan and 1 competitor ad scan a week',
    );
  });

  it('sells Creator at $19 with 1,900 credits, no BYOK and no brand model training', () => {
    const creator = getPlanByTier('creator');

    expect(creator.price).toBe(19);
    expect(creator.includedCredits).toBe(1_900);
    expect(creator.includedCredits).toBe(TIER_INCLUDED_MONTHLY_CREDITS.creator);
    expect(creator.features).toContain(
      '2 trend scans and 2 competitor ad scans a day',
    );
    expect(creator.features).toContain('120 API requests/min');
    expect(creator.features).not.toContain('Bring your own key');
    expect(creator.features).not.toContain('Brand model training');
  });

  it('sells Pro with every app and its monthly credits on one seat', () => {
    const pro = getPlanByTier('pro');

    expect(pro.includedCredits).toBe(TIER_INCLUDED_MONTHLY_CREDITS.pro);
    expect(pro.features).toContain('Trend scans in your niche: 5 a day');
    expect(pro.features).toContain('Competitor ad scans: 5 a day');
    expect(pro.features).toContain('Watched competitors rescanned for you');
    expect(pro.features).toContain('10 to 25 posts a day per account');
    expect(pro.features).not.toContain('Brand model training');
  });

  it('sells Scale with client workspaces and the subscription features', () => {
    const scale = getScalePlan();

    expect(scale.interval).toBe('month');
    expect(scale.includedCredits).toBe(70_000);
    expect(scale.includedCredits).toBe(TIER_INCLUDED_MONTHLY_CREDITS.scale);
    expect(scale.features).toContain('Unlimited seats and client workspaces');
    expect(scale.features).toContain('Brand model training');
    expect(scale.features).toContain('600 API requests/min');
    expect(scale.features).toContain('Everything else in Team');
    expect(scale.outputs).toBeNull();
  });

  it('sells Team at $149 with 15,000 credits, 5 seats and 3 client workspaces', () => {
    const team = getPlanByTier('team');

    expect(team.price).toBe(149);
    expect(team.includedCredits).toBe(15_000);
    expect(team.includedCredits).toBe(TIER_INCLUDED_MONTHLY_CREDITS.team);
    expect(team.features).toContain('5 seats');
    expect(team.features).toContain('3 client workspaces');
    expect(team.features).toContain('450 API requests/min');
    expect(team.features).toContain('Everything else in Pro');
    expect(team.features).not.toContain('Brand model training');
  });

  it('leaves Enterprise outputs open for custom terms', () => {
    expect(getEnterprisePlan().outputs).toBeNull();
  });
});

describe('formatTierLabel', () => {
  it('names a plan tier by its display label', () => {
    expect(formatTierLabel('scale', 'a higher plan')).toBe('Scale');
    expect(formatTierLabel('enterprise', 'a higher plan')).toBe('Enterprise');
  });

  it('capitalises an unknown tier and falls back when there is none', () => {
    expect(formatTierLabel('free', 'a higher plan')).toBe('Free');
    expect(formatTierLabel('constructor', 'a higher plan')).toBe('Constructor');
    expect(formatTierLabel(null, 'a paid plan')).toBe('a paid plan');
  });
});
