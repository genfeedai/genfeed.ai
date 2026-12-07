import {
  type CheckoutOffer,
  creditPackTotalCredits,
  ONBOARDING_STARTER_OFFER,
  ONBOARDING_STARTER_PACK,
  PAYG_CREDITS_PER_USD,
  PAYG_MAX_PURCHASE_USD,
  PAYG_MIN_PURCHASE_USD,
  resolvePaygCreditPack,
} from '@genfeedai/pricing';
import { BadRequestException } from '@nestjs/common';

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
 * bonus included. The $5 start sets its own amount below the top-up minimum
 * (the caller already checked the organization never paid); any other amount
 * must sit within the top-up bounds.
 */
export function resolvePaygCheckout(
  quantity: number,
  offer?: CheckoutOffer,
): { paidCredits: number; totalCredits: number } {
  const isStarterOffer = offer === ONBOARDING_STARTER_OFFER;
  const paidCredits = isStarterOffer
    ? ONBOARDING_STARTER_PACK.credits
    : quantity;
  if (!isStarterOffer) assertPaygQuantityWithinBounds(paidCredits);
  const pack = resolvePaygCreditPack(paidCredits, offer);
  return {
    paidCredits,
    totalCredits: pack ? creditPackTotalCredits(pack) : paidCredits,
  };
}
