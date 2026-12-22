/**
 * Stripe currencies with no minor unit — the integer amount Stripe sends
 * already equals the major unit, so it must not be divided by 100.
 * https://docs.stripe.com/currencies#zero-decimal
 *
 * ISK and UGX are deliberately excluded even though both are real-world
 * zero-decimal currencies today: Stripe's documented special case for each
 * requires the `amount` to keep arriving in two-decimal form for backward
 * compatibility (e.g. `500` means 5 ISK / 5 UGX, not 500), so they use the
 * standard 100 scale below. HUF and TWD have their own special case, but
 * it only affects manual *payouts* — charge/invoice amounts for both stay
 * two-decimal, so neither belongs in this set either.
 * https://docs.stripe.com/currencies#special-cases
 */
const ZERO_DECIMAL_CURRENCIES: ReadonlySet<string> = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'JPY',
  'KMF',
  'KRW',
  'MGA',
  'PYG',
  'RWF',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);

/**
 * Stripe currencies with a three-digit minor unit (1000 minor units per
 * major unit) instead of the usual two.
 * https://docs.stripe.com/currencies#special-cases
 */
const THREE_DECIMAL_CURRENCIES: ReadonlySet<string> = new Set([
  'BHD',
  'JOD',
  'KWD',
  'OMR',
  'TND',
]);

/** Stripe's minor-unit scale for `currency` — 1, 100, or 1000 per major unit. */
export function resolveMinorUnitScale(currency: string): number {
  if (ZERO_DECIMAL_CURRENCIES.has(currency)) {
    return 1;
  }
  if (THREE_DECIMAL_CURRENCIES.has(currency)) {
    return 1000;
  }
  return 100;
}
