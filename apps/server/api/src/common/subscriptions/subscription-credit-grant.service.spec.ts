import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { SubscriptionCreditGrantService } from '@api/common/subscriptions/subscription-credit-grant.service';
import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { SubscriptionPlan, SubscriptionTier } from '@genfeedai/contracts';
import { WEEKLY_USAGE_LIMIT_FEATURE_FLAG } from '@genfeedai/contracts/constants';
import { TIER_INCLUDED_MONTHLY_CREDITS } from '@genfeedai/pricing';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const CREATOR_MONTHLY_PRICE_ID = 'price_creator_monthly';
const SCALE_MONTHLY_PRICE_ID = 'price_scale_monthly';

describe('SubscriptionCreditGrantService', () => {
  let service: SubscriptionCreditGrantService;

  const configService = { get: vi.fn() };
  const loggerService = createMockLogger();
  const stripeService = { getPrice: vi.fn() };
  const platformSettingsService = { getFeatureSettings: vi.fn() };
  const setWeeklyLimit = (isEnabled: boolean) =>
    platformSettingsService.getFeatureSettings.mockResolvedValue({
      flags: { [WEEKLY_USAGE_LIMIT_FEATURE_FLAG]: isEnabled },
    });

  const configuredPrices: Record<string, string> = {
    STRIPE_PRICE_SUBSCRIPTION_CREATOR_MONTHLY: CREATOR_MONTHLY_PRICE_ID,
    STRIPE_PRICE_SUBSCRIPTION_TEAM_MONTHLY: 'price_team',
    STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY: SCALE_MONTHLY_PRICE_ID,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    configService.get.mockImplementation(
      (key: string) => configuredPrices[key] ?? '',
    );
    stripeService.getPrice.mockResolvedValue({ metadata: {} });
    setWeeklyLimit(false);

    service = new SubscriptionCreditGrantService(
      asConfigService(configService),
      loggerService,
      stripeService as unknown as StripeService,
      platformSettingsService as unknown as PlatformSettingsService,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('resolveMonthlyCredits', () => {
    it('reads the grant from the Stripe price metadata', async () => {
      stripeService.getPrice.mockResolvedValue({
        metadata: { included_monthly_credits: '7500' },
      });

      await expect(
        service.resolveMonthlyCredits(SCALE_MONTHLY_PRICE_ID),
      ).resolves.toBe(7_500);
    });

    it('prefers the price metadata over the published tier table', async () => {
      stripeService.getPrice.mockResolvedValue({
        metadata: { included_monthly_credits: '12000' },
      });

      const credits = await service.resolveMonthlyCredits(
        SCALE_MONTHLY_PRICE_ID,
      );

      expect(credits).toBe(12_000);
      expect(credits).not.toBe(TIER_INCLUDED_MONTHLY_CREDITS.scale);
    });

    it('recognizes Team and grants 15,000 credits without price metadata', async () => {
      expect(service.resolveTierFromPriceId('price_team')).toBe(
        SubscriptionTier.TEAM,
      );
      await expect(service.resolveMonthlyCredits('price_team')).resolves.toBe(
        15_000,
      );
    });

    it('falls back to the Creator tier grant when its price carries no metadata', async () => {
      await expect(
        service.resolveMonthlyCredits(CREATOR_MONTHLY_PRICE_ID),
      ).resolves.toBe(TIER_INCLUDED_MONTHLY_CREDITS.creator);
      expect(TIER_INCLUDED_MONTHLY_CREDITS.creator).toBe(1_900);
    });

    it('falls back to the tier table when the price carries no metadata', async () => {
      await expect(
        service.resolveMonthlyCredits(SCALE_MONTHLY_PRICE_ID),
      ).resolves.toBe(TIER_INCLUDED_MONTHLY_CREDITS.scale);
    });

    it('keeps 70,000 on an earlier Scale price and grants 60,000 on the current one', async () => {
      const previousScalePriceId = 'price_previous_scale';
      stripeService.getPrice.mockImplementation((priceId: string) =>
        Promise.resolve({
          metadata:
            priceId === previousScalePriceId
              ? {
                  genfeed_software_tier: 'scale',
                  included_monthly_credits: '70000',
                }
              : {},
        }),
      );

      await expect(
        service.resolveMonthlyCredits(previousScalePriceId),
      ).resolves.toBe(70_000);
      await expect(
        service.resolveMonthlyCredits(SCALE_MONTHLY_PRICE_ID),
      ).resolves.toBe(60_000);
    });

    it.each([
      ['not a number', 'nope'],
      ['a negative amount', '-500'],
      ['zero', '0'],
      ['a fractional amount', '1500.5'],
      ['an empty string', ''],
    ])(
      'ignores %s in the metadata and warns the operator',
      async (_label: string, value: string) => {
        stripeService.getPrice.mockResolvedValue({
          metadata: { included_monthly_credits: value },
        });

        await expect(
          service.resolveMonthlyCredits(SCALE_MONTHLY_PRICE_ID),
        ).resolves.toBe(TIER_INCLUDED_MONTHLY_CREDITS.scale);
        expect(loggerService.warn).toHaveBeenCalledWith(
          expect.stringContaining('unusable credit metadata'),
          expect.objectContaining({ stripePriceId: SCALE_MONTHLY_PRICE_ID }),
        );
      },
    );

    it('falls back to the tier table when Stripe is unreachable', async () => {
      stripeService.getPrice.mockRejectedValue(new Error('stripe down'));

      await expect(
        service.resolveMonthlyCredits(SCALE_MONTHLY_PRICE_ID),
      ).resolves.toBe(TIER_INCLUDED_MONTHLY_CREDITS.scale);
      expect(loggerService.error).toHaveBeenCalled();
    });

    it('resolves null for a price that neither source knows', async () => {
      await expect(
        service.resolveMonthlyCredits('price_unmapped'),
      ).resolves.toBeNull();
    });

    it('resolves null without calling Stripe when there is no price at all', async () => {
      await expect(service.resolveMonthlyCredits(null)).resolves.toBeNull();
      expect(stripeService.getPrice).not.toHaveBeenCalled();
    });

    it('caches a resolved price so a burst costs one Stripe round trip', async () => {
      await service.resolveMonthlyCredits(SCALE_MONTHLY_PRICE_ID);
      await service.resolveMonthlyCredits(SCALE_MONTHLY_PRICE_ID);

      expect(stripeService.getPrice).toHaveBeenCalledTimes(1);
    });

    it('coalesces concurrent cache misses into one Stripe round trip', async () => {
      let releasePrice: (() => void) | undefined;
      stripeService.getPrice.mockImplementation(
        async () =>
          await new Promise<{ metadata: Record<string, string> }>((resolve) => {
            releasePrice = () =>
              resolve({ metadata: { included_monthly_credits: '5900' } });
          }),
      );

      const first = service.resolveMonthlyCredits(SCALE_MONTHLY_PRICE_ID);
      const second = service.resolveMonthlyCredits(SCALE_MONTHLY_PRICE_ID);
      releasePrice?.();

      await expect(Promise.all([first, second])).resolves.toEqual([
        5_900, 5_900,
      ]);
      expect(stripeService.getPrice).toHaveBeenCalledTimes(1);
    });

    it('coalesces a failed Stripe lookup before applying the tier fallback', async () => {
      stripeService.getPrice.mockRejectedValue(new Error('stripe unavailable'));

      await expect(
        Promise.all([
          service.resolveMonthlyCredits(SCALE_MONTHLY_PRICE_ID),
          service.resolveMonthlyCredits(SCALE_MONTHLY_PRICE_ID),
        ]),
      ).resolves.toEqual([
        TIER_INCLUDED_MONTHLY_CREDITS.scale,
        TIER_INCLUDED_MONTHLY_CREDITS.scale,
      ]);
      expect(stripeService.getPrice).toHaveBeenCalledTimes(1);
    });

    it('re-reads the price once the cache entry expires', async () => {
      vi.useFakeTimers();

      await service.resolveMonthlyCredits(SCALE_MONTHLY_PRICE_ID);
      vi.advanceTimersByTime(5 * 60 * 1000 + 1);
      await service.resolveMonthlyCredits(SCALE_MONTHLY_PRICE_ID);

      expect(stripeService.getPrice).toHaveBeenCalledTimes(2);
    });
  });

  describe('resolvePlanCredits', () => {
    beforeEach(() => {
      stripeService.getPrice.mockResolvedValue({
        metadata: { included_monthly_credits: '5900' },
      });
    });

    it('grants one month for a monthly plan', async () => {
      await expect(
        service.resolvePlanCredits(
          SubscriptionPlan.MONTHLY,
          SCALE_MONTHLY_PRICE_ID,
        ),
      ).resolves.toBe(5_900);
    });

    it('grants twelve months up front for a yearly plan', async () => {
      await expect(
        service.resolvePlanCredits(
          SubscriptionPlan.YEARLY,
          SCALE_MONTHLY_PRICE_ID,
        ),
      ).resolves.toBe(5_900 * 12);
    });

    it('resolves null for a plan that carries no recurring allowance', async () => {
      await expect(
        service.resolvePlanCredits(
          SubscriptionPlan.PAYG,
          SCALE_MONTHLY_PRICE_ID,
        ),
      ).resolves.toBeNull();
    });

    it('resolves null when the price itself is unresolvable', async () => {
      stripeService.getPrice.mockResolvedValue({ metadata: {} });

      await expect(
        service.resolvePlanCredits(SubscriptionPlan.MONTHLY, 'price_unmapped'),
      ).resolves.toBeNull();
    });
  });

  describe('resolvePlanGrant', () => {
    const period = {
      end: new Date('2026-09-01T00:00:00.000Z'),
      start: new Date('2026-08-01T00:00:00.000Z'),
    };
    const grant = (
      fields: Partial<Parameters<typeof service.resolvePlanGrant>[0]> = {},
    ) =>
      service.resolvePlanGrant({
        now: new Date('2026-08-01T00:05:00.000Z'),
        period,
        plan: SubscriptionPlan.MONTHLY,
        stripePriceId: CREATOR_MONTHLY_PRICE_ID,
        stripeSubscriptionId: 'sub_1',
        ...fields,
      });

    it('grants the whole period while the weekly limit is off', async () => {
      const metadata = { planEndsAt: '2026-09-01T00:00:00.000Z' };
      await expect(grant()).resolves.toEqual({ credits: 1_900, metadata });
      await expect(grant({ plan: SubscriptionPlan.YEARLY })).resolves.toEqual({
        credits: 22_800,
        metadata,
      });
    });

    it('grants one week of a monthly plan and marks when it ends', async () => {
      setWeeklyLimit(true);

      await expect(grant()).resolves.toEqual({
        credits: 475,
        metadata: {
          usageWeek: {
            monthlyCredits: 1_900,
            periodEndAt: '2026-09-01T00:00:00.000Z',
            periodMonths: 1,
            periodStartAt: '2026-08-01T00:00:00.000Z',
            stripeSubscriptionId: 'sub_1',
            weekEndsAt: '2026-08-08T00:00:00.000Z',
          },
        },
      });
    });

    it('gives a yearly plan the same week as a monthly one', async () => {
      setWeeklyLimit(true);

      const yearly = await grant({
        period: { ...period, end: new Date('2027-08-01T00:00:00.000Z') },
        plan: SubscriptionPlan.YEARLY,
      });

      expect(yearly).toMatchObject({
        credits: 475,
        metadata: { usageWeek: { periodMonths: 12 } },
      });
    });

    it.each([
      ['missing', undefined],
      ['reversed', { end: period.start, start: period.end }],
    ])(
      'grants the whole period and warns when its dates are %s',
      async (_label, dates) => {
        setWeeklyLimit(true);

        await expect(grant({ period: dates })).resolves.toEqual({
          credits: 1_900,
          metadata: {},
        });
        expect(loggerService.warn).toHaveBeenCalledWith(
          expect.stringContaining('granting the whole period'),
          { stripeSubscriptionId: 'sub_1' },
        );
      },
    );

    it('resolves null for an unmapped price or a plan without an allowance', async () => {
      setWeeklyLimit(true);

      await expect(
        grant({ stripePriceId: 'price_unmapped' }),
      ).resolves.toBeNull();
      await expect(grant({ plan: SubscriptionPlan.PAYG })).resolves.toBeNull();
    });
  });

  describe('resolveTierFromPriceId', () => {
    it('maps a configured price id to its tier', () => {
      expect(service.resolveTierFromPriceId(SCALE_MONTHLY_PRICE_ID)).toBe(
        SubscriptionTier.SCALE,
      );
    });

    it('maps the Creator price id to the Creator tier', () => {
      expect(service.resolveTierFromPriceId(CREATOR_MONTHLY_PRICE_ID)).toBe(
        SubscriptionTier.CREATOR,
      );
    });

    it('resolves null for an unmapped or missing price id', () => {
      expect(service.resolveTierFromPriceId('price_unmapped')).toBeNull();
      expect(service.resolveTierFromPriceId(null)).toBeNull();
    });

    it('resolves null when no price env is configured at all', () => {
      configService.get.mockReturnValue('');

      expect(service.resolveTierFromPriceId(SCALE_MONTHLY_PRICE_ID)).toBeNull();
    });
  });

  describe('logUnresolvedGrant', () => {
    it('warns with the price and the two ways to fix it', () => {
      service.logUnresolvedGrant('test', {
        organizationId: 'org_1',
        stripePriceId: 'price_unmapped',
      });

      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('credit grant unresolved'),
        expect.objectContaining({
          metadataKey: 'included_monthly_credits',
          organizationId: 'org_1',
          outcome: 'missing_price_credit_metadata',
          stripePriceId: 'price_unmapped',
        }),
      );
    });
  });
});
