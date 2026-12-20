import type { StripeSubscription } from '@api/services/integrations/stripe/services/stripe.service';

/** The current paid period. Stripe keeps it on the subscription's items. */
export function getStripeSubscriptionPeriod(
  subscription: StripeSubscription,
): { end: Date; start: Date } | undefined {
  const item = subscription.items.data[0];
  return item?.current_period_start && item.current_period_end
    ? {
        end: new Date(item.current_period_end * 1000),
        start: new Date(item.current_period_start * 1000),
      }
    : undefined;
}
