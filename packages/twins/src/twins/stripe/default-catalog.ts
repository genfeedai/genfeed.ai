import type { TwinPrice } from './state.js';

/**
 * Prices `bun run twins` serves. Start the API with these ids in
 * `STRIPE_PRICE_SUBSCRIPTION_PRO_MONTHLY`, `..._SCALE_MONTHLY`,
 * `..._ENTERPRISE_MONTHLY`, `STRIPE_PRICE_PAYG` and `STRIPE_PRICE_SKILLS_PRO`.
 */
export const DEFAULT_STRIPE_PRICES: readonly TwinPrice[] = [
  {
    currency: 'usd',
    id: 'price_twinProMonthly',
    interval: 'month',
    productId: 'prod_twinPro',
    productName: 'Pro',
    unitAmount: 2900,
  },
  {
    currency: 'usd',
    id: 'price_twinScaleMonthly',
    interval: 'month',
    productId: 'prod_twinScale',
    productName: 'Scale',
    unitAmount: 9900,
  },
  {
    currency: 'usd',
    id: 'price_twinEnterpriseMonthly',
    interval: 'month',
    productId: 'prod_twinEnterprise',
    productName: 'Enterprise',
    unitAmount: 49900,
  },
  {
    currency: 'usd',
    id: 'price_twinPayg',
    productId: 'prod_twinPayg',
    productName: 'Credits',
    // One credit is one cent, sold by quantity.
    unitAmount: 1,
  },
  {
    currency: 'usd',
    id: 'price_twinSkillsPro',
    productId: 'prod_twinSkillsPro',
    productName: 'Skills Pro',
    unitAmount: 4900,
  },
];

/** The API environment variable that names each default price. */
export const STRIPE_PRICE_ENVIRONMENT: Readonly<Record<string, string>> = {
  STRIPE_PRICE_PAYG: 'price_twinPayg',
  STRIPE_PRICE_SKILLS_PRO: 'price_twinSkillsPro',
  STRIPE_PRICE_SUBSCRIPTION_ENTERPRISE_MONTHLY: 'price_twinEnterpriseMonthly',
  STRIPE_PRICE_SUBSCRIPTION_PRO_MONTHLY: 'price_twinProMonthly',
  STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY: 'price_twinScaleMonthly',
};
