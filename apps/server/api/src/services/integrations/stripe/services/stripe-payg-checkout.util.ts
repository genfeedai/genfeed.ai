import { classifyStripeFailure } from '@api/services/integrations/stripe/services/stripe-error.util';
import {
  type CheckoutOffer,
  creditPackTotalCredits,
  ONBOARDING_STARTER_PACK,
  PAYG_CENTS_PER_100_CREDITS,
  PAYG_CREDITS_PER_USD,
  PAYG_MAX_PURCHASE_USD,
  PAYG_MIN_PURCHASE_USD,
  resolvePaygCreditPack,
} from '@genfeedai/pricing';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';
import type Stripe from 'stripe';

/**
 * Whether the Stripe credits price (with `currency_options` expanded) still
 * charges what `PAYG_CENTS_PER_100_CREDITS` says in each currency. The webhook
 * grants credits by those rates, so a price edited only in Stripe would have
 * payments refused.
 */
function matchesPaygRates(
  price: Pick<Stripe.Price, 'currency' | 'currency_options'>,
): boolean {
  return (
    price.currency === 'usd' &&
    Object.entries(PAYG_CENTS_PER_100_CREDITS).every(
      ([currency, centsPer100]) => {
        const amount = price.currency_options?.[currency]?.unit_amount_decimal;
        return (
          amount != null && Math.abs(Number(amount) * 100 - centsPer100) < 1e-6
        );
      },
    )
  );
}

/**
 * Reports a credits price edited in Stripe but not in `@genfeedai/pricing` on
 * every production start, before a buyer is charged and refused. It only
 * reports: one drifted currency must not stop the API or the other currencies.
 */
export const reportPaygPriceDrift = traced(
  'reportPaygPriceDrift',
  async (
    stripe: Pick<Stripe, 'prices'>,
    logger: Pick<LoggerService, 'error'>,
    paygPriceId: string | undefined,
  ): Promise<void> => {
    if (!paygPriceId) return;
    try {
      const price = await stripe.prices.retrieve(paygPriceId, {
        expand: ['currency_options'],
      });
      if (!matchesPaygRates(price)) {
        logger.error('Stripe credits price differs from the published rates', {
          category: 'configuration',
        });
      }
    } catch (error: unknown) {
      logger.error('Stripe credits price check failed', {
        category: classifyStripeFailure(error),
      });
    }
  },
);

/**
 * Guard a PAYG credit top-up quantity against the flat top-up bounds.
 *
 * Credits are billed at 1 credit = $0.01, so the dollar bounds
 * (`PAYG_MIN_PURCHASE_USD` / `PAYG_MAX_PURCHASE_USD`) map to credit bounds by
 * the canonical credits-per-dollar rate. Presets and custom amounts both flow through here, so the
 * server is the single source of truth for min/max — the UI bound is a
 * convenience, not the enforcement point.
 *
 * @throws BadRequestException when `quantity` (in credits) is outside range.
 */
export function assertPaygQuantityWithinBounds(quantity: number): void {
  const minCredits = PAYG_MIN_PURCHASE_USD * PAYG_CREDITS_PER_USD;
  const maxCredits = PAYG_MAX_PURCHASE_USD * PAYG_CREDITS_PER_USD;

  if (
    !Number.isInteger(quantity) ||
    quantity < minCredits ||
    quantity > maxCredits
  ) {
    throw new BadRequestException(
      `Credit top-up must be between $${PAYG_MIN_PURCHASE_USD.toLocaleString()} and $${PAYG_MAX_PURCHASE_USD.toLocaleString()} ` +
        `(${minCredits.toLocaleString()}–${maxCredits.toLocaleString()} credits).`,
    );
  }
}

/**
 * What a PAYG checkout sells: the credits paid for and the credits granted,
 * bonus included. A first-payment offer sets its own $5 amount below the top-up
 * minimum (the caller already checked the organization never paid); any other
 * amount must sit within the top-up bounds.
 */
export function resolvePaygCheckout(
  quantity: number,
  offer?: CheckoutOffer,
): { paidCredits: number; totalCredits: number } {
  const paidCredits = offer ? ONBOARDING_STARTER_PACK.credits : quantity;
  if (!offer) assertPaygQuantityWithinBounds(paidCredits);
  const pack = resolvePaygCreditPack(paidCredits, offer);
  return {
    paidCredits,
    totalCredits: pack ? creditPackTotalCredits(pack) : paidCredits,
  };
}
