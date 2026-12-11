import {
  creditPackTotalCredits,
  formatPrice,
  ONBOARDING_STARTER_PACK,
} from '@genfeedai/pricing';
import { describe, expect, it } from 'vitest';
import { FIRST_PAYMENT_CREDITS, FIRST_PAYMENT_PRICE } from './first-payment';

describe('first payment', () => {
  it('matches what the pricing package sells', () => {
    expect(FIRST_PAYMENT_PRICE).toBe(ONBOARDING_STARTER_PACK.label);
    expect(FIRST_PAYMENT_CREDITS).toBe(
      formatPrice(creditPackTotalCredits(ONBOARDING_STARTER_PACK) * 0.01),
    );
  });
});
