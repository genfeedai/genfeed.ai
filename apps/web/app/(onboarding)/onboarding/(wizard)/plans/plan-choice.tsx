'use client';

import {
  formatPlanIncludedCredits,
  formatPrice,
  getLaunchPrice,
  getLaunchPriceTerm,
  getPlanByTier,
  ONBOARDING_STARTER_OFFER,
  ONBOARDING_STARTER_PACK,
  PAYG_CREDITS_PER_USD,
} from '@genfeedai/pricing';
import { EnvironmentService } from '@services/core/environment.service';
import { Badge } from '@ui/primitives/badge';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import type {
  PlanChoice,
  PlanChoiceOption,
  PlanChoiceTilesProps,
} from '@/features/onboarding/props/plan-choice.props';
import { useStartCheckout } from '@/hooks/data/subscription/use-start-checkout/use-start-checkout';
import { ONBOARDING_STORAGE_KEYS } from '@/lib/onboarding/onboarding-access.util';

/** What the $5 start costs, and the credits it buys with its bonus. */
export const STARTER_PAY_USD =
  ONBOARDING_STARTER_PACK.credits / PAYG_CREDITS_PER_USD;
export const STARTER_CREDITS =
  ONBOARDING_STARTER_PACK.credits + (ONBOARDING_STARTER_PACK.bonus ?? 0);
export const STARTER_VALUE_USD = STARTER_CREDITS / PAYG_CREDITS_PER_USD;

/**
 * The plan the member picked before signing up, kept in storage through the
 * brand step so the payment step opens with it selected. It is the Stripe price
 * the pricing page handed over; anything else, or nothing, is the $5 start.
 */
export function readStoredPlanChoice(): PlanChoice {
  if (typeof window === 'undefined') return 'starter';
  const priceId = window.localStorage
    .getItem(ONBOARDING_STORAGE_KEYS.selectedPlan)
    ?.trim();
  if (!priceId) return 'starter';
  for (const tier of ['creator', 'pro', 'scale'] as const)
    if (getPlanByTier(tier).stripePriceId === priceId) return tier;
  return 'starter';
}

/**
 * The plan choice shared by the onboarding's trial step and the plans page:
 * the $5 start ($10 of credits, offered only before the first payment) or a
 * plan, and the checkout that opens it.
 */
export function usePlanChoice(): {
  options: PlanChoiceOption[];
  startCheckout: (
    choice: PlanChoice,
    urls: { cancelUrl?: string; successUrl: string },
  ) => Promise<void>;
} {
  const translate = useTranslations('pages.onboarding.plans');
  const openCheckout = useStartCheckout();
  const creator = getPlanByTier('creator');
  const pro = getPlanByTier('pro');
  const scale = getPlanByTier('scale');
  const proLaunchPrice = getLaunchPrice('pro');
  const proLaunchTerm = getLaunchPriceTerm('pro');
  const paygPriceId = EnvironmentService.plans.payg;

  const options: PlanChoiceOption[] = [
    {
      cta: translate('pay', { price: formatPrice(STARTER_PAY_USD) }),
      description: translate('starterDescription', {
        credits: STARTER_CREDITS.toLocaleString('en-US'),
        pay: formatPrice(STARTER_PAY_USD),
        value: formatPrice(STARTER_VALUE_USD),
      }),
      isUnavailable: !paygPriceId,
      price: translate('starterPrice', {
        price: formatPrice(STARTER_PAY_USD),
      }),
      title: translate('starterTitle'),
      value: 'starter',
    },
    {
      cta: translate('continue', { plan: creator.label }),
      description: translate('planCredits', {
        credits: formatPlanIncludedCredits('creator'),
        target: creator.target ?? '',
      }),
      isUnavailable: !creator.stripePriceId,
      price: translate('perMonth', { price: formatPrice(creator.price) }),
      title: creator.label,
      value: 'creator',
    },
    {
      cta: translate('continue', { plan: pro.label }),
      description: [
        translate('planCredits', {
          credits: formatPlanIncludedCredits('pro'),
          target: pro.target ?? '',
        }),
        proLaunchTerm,
      ]
        .filter(Boolean)
        .join(' '),
      isUnavailable: !pro.stripePriceId,
      price: translate('perMonth', {
        price: formatPrice(proLaunchPrice ?? pro.price),
      }),
      title: pro.label,
      value: 'pro',
    },
    {
      cta: translate('continue', { plan: scale.label }),
      description: translate('planCredits', {
        credits: formatPlanIncludedCredits('scale'),
        target: scale.target ?? '',
      }),
      isUnavailable: !scale.stripePriceId,
      price: translate('perMonth', { price: formatPrice(scale.price) }),
      title: scale.label,
      value: 'scale',
    },
  ];

  const startCheckout = useCallback(
    async (
      choice: PlanChoice,
      { cancelUrl, successUrl }: { cancelUrl?: string; successUrl: string },
    ) => {
      const stripePriceId =
        choice === 'starter'
          ? paygPriceId
          : getPlanByTier(choice).stripePriceId;
      if (!stripePriceId) throw new Error(`No price for ${choice}`);
      await openCheckout({
        cancelUrl,
        // A plan bills one seat of a fixed price; the $5 start is its paid credits.
        quantity: choice === 'starter' ? ONBOARDING_STARTER_PACK.credits : null,
        stripePriceId,
        successUrl,
        ...(choice === 'starter' ? { offer: ONBOARDING_STARTER_OFFER } : {}),
      });
    },
    [openCheckout, paygPriceId],
  );

  return { options, startCheckout };
}

export function PlanChoiceTiles({
  choice,
  onChoiceChange,
  options,
  pickedChoice,
}: PlanChoiceTilesProps) {
  const translate = useTranslations('pages.onboarding.plans');
  return (
    <OptionTileGroup<PlanChoice>
      ariaLabel={translate('choiceLabel')}
      onValueChange={onChoiceChange}
      testId="onboarding-plan-choice"
      value={choice}
    >
      {options.map((option) => (
        <OptionTile
          description={
            option.isUnavailable ? translate('unavailable') : option.description
          }
          isUnavailable={option.isUnavailable}
          key={option.value}
          testId={`onboarding-plan-${option.value}`}
          title={option.title}
          trailing={
            <span className="flex shrink-0 items-center gap-2">
              {option.value === pickedChoice && (
                <Badge variant="outline">{translate('yourPick')}</Badge>
              )}
              <span className="text-sm font-semibold tabular-nums text-foreground">
                {option.price}
              </span>
            </span>
          }
          value={option.value}
        />
      ))}
    </OptionTileGroup>
  );
}
