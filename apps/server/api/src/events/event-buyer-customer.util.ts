import { traced } from '@libs/tracing/traced';
import type StripeConstructor from 'stripe';

/** Stripe customers and products made for event orders are told apart by this metadata. */
export const EVENT_BUYER_CUSTOMER_TYPE = 'event-buyer';

/** The event-buyer customer already made for this address, if there is one. */
export const findEventBuyerCustomerId = traced(
  'findEventBuyerCustomerId',
  async (
    customers: InstanceType<typeof StripeConstructor>['customers'],
    email: string,
  ): Promise<string | undefined> => {
    const escaped = email.replaceAll('\\', '\\\\').replaceAll("'", "\\'");
    const found = await customers.search({
      limit: 1,
      query: `email:'${escaped}' AND metadata['type']:'${EVENT_BUYER_CUSTOMER_TYPE}'`,
    });
    return found.data[0]?.id;
  },
);
