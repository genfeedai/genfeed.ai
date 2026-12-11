/**
 * What the first payment costs and what it buys: "$5" for "$10" of credits.
 *
 * These are literals on purpose. The top bar is a client component on every
 * page, and importing the pricing package there added about 9 kB of
 * first-load JavaScript to every route. `first-payment.test.ts` pins them to
 * the pricing package, so a change to the starter pack fails a test here
 * instead of drifting.
 */
export const FIRST_PAYMENT_PRICE = '$5';
export const FIRST_PAYMENT_CREDITS = '$10';
