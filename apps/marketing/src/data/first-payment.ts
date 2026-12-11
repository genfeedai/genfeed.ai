import {
  creditPackTotalCredits,
  formatPrice,
  ONBOARDING_STARTER_PACK,
} from '@genfeedai/pricing';

/** What the first payment costs, as the pricing package sells it: "$5". */
export const FIRST_PAYMENT_PRICE = ONBOARDING_STARTER_PACK.label;

/** What it buys, in dollars of credits (one credit is one cent): "$10". */
export const FIRST_PAYMENT_CREDITS = formatPrice(
  creditPackTotalCredits(ONBOARDING_STARTER_PACK) * 0.01,
);
