import { defineTwin, type Twin } from '../../twin.js';
import { seedCatalog } from './objects.js';
import { registerStripeRoutes } from './routes.js';
import {
  emptyState,
  type StripeState,
  type StripeTwinOptions,
} from './state.js';

export type {
  StripeState,
  StripeTwinOptions,
  TwinPrice,
  TwinPromotionCode,
} from './state.js';
export { signStripePayload } from './webhook-signature.js';

export const STRIPE_HOSTS = [
  'api.stripe.com',
  'checkout.stripe.com',
  'billing.stripe.com',
] as const;

/**
 * A stateful twin of the Stripe surface Genfeed calls: customers, prices,
 * Checkout (payment, subscription and setup), subscriptions, upcoming invoices,
 * the billing portal and signed webhooks. The checkout page is served by the
 * twin, so a person or Playwright can pay, decline or let a session expire.
 */
export function createStripeTwin(options: StripeTwinOptions): Twin {
  return defineTwin<StripeState>({
    hosts: STRIPE_HOSTS,
    name: 'stripe',
    routes(context) {
      registerStripeRoutes(context, options);
    },
    state() {
      const state = emptyState();
      seedCatalog(state, options.prices, options.promotionCodes ?? []);
      return state;
    },
  });
}
