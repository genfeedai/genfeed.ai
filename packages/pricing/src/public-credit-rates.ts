import { KLING_45_OFFER } from '@genfeedai/contracts/constants';
import type {
  ModelBillablePricingProfile,
  PublicModelCreditRate,
} from '@genfeedai/contracts/interfaces';
import {
  ceilDecimalPricingRatio,
  multiplyDecimalPricing,
} from './decimal-pricing';
import { customerPricing } from './model-billable-quote';
import { CREDIT_VALUE_DOLLARS, MINIMUM_CHARGE_CREDITS } from './plans-pricing';

const CREDITS_PER_DOLLAR = 1 / CREDIT_VALUE_DOLLARS;

function variantKey(unit: string, when: PublicModelCreditRate['when']): string {
  return JSON.stringify([
    unit,
    ...Object.entries(when)
      .map(([key, value]) => `${key}=${String(value).toLowerCase()}`)
      .sort(),
  ]);
}

/**
 * What a customer pays per unit of output of the model `key`, per variant, from
 * the approved rates of the offers that can serve it. Like admission, the offer
 * with the lowest expense wins a variant; `profiles` is in tie-break order.
 *
 * Output only: reference media is billed on top. A rate that is not a plain
 * price per unit (an included or minimum quantity, a rounding step) is left
 * out, because multiplying it by a quantity would state a wrong price.
 */
export function listPublicCreditRates(
  key: string,
  profiles: readonly ModelBillablePricingProfile[],
  marginMultiplier: number,
): PublicModelCreditRate[] {
  // Kling 4.5 compares its offers on a corrected expense at admission.
  if (key === KLING_45_OFFER.modelKey) return [];
  const cheapest = new Map<
    string,
    { expense: number; rate: PublicModelCreditRate }
  >();
  for (const profile of profiles) {
    const pricing = profile.reviewedPricing;
    if (!pricing || profile.isFree) continue;
    const tariff = customerPricing({ ...profile, key }, pricing);
    for (const [index, provider] of pricing.rates.entries()) {
      const customer = tariff.rates[index];
      if (
        !customer ||
        provider.component !== 'output' ||
        provider.includedUnits !== undefined ||
        provider.minimumUnits !== undefined ||
        provider.roundUnitsTo !== undefined ||
        provider.durationFormula !== undefined
      )
        continue;
      const variant = variantKey(provider.unit, provider.when);
      const current = cheapest.get(variant);
      if (current && current.expense <= provider.unitPriceUsd) continue;
      cheapest.set(variant, {
        expense: provider.unitPriceUsd,
        rate: {
          creditsPerUnit: multiplyDecimalPricing(
            customer.unitPriceUsd,
            marginMultiplier,
            CREDITS_PER_DOLLAR,
          ),
          unit: provider.unit,
          when: { ...provider.when },
        },
      });
    }
  }
  return [...cheapest.values()].map(({ rate }) => rate);
}

/** The credits one job of `quantity` units is charged at a public rate. */
export function creditsForUnits(
  creditsPerUnit: number,
  quantity: number,
): number {
  return Math.max(
    ceilDecimalPricingRatio([creditsPerUnit, quantity], 1),
    MINIMUM_CHARGE_CREDITS,
  );
}
