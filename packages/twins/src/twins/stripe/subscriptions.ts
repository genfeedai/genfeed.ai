import { missingResource } from './errors.js';
import { emitEvent } from './events.js';
import { asList, asString, type FormValue, toFormRecord } from './form.js';
import { buildInvoice, lineAmount, periodSeconds } from './objects.js';
import {
  nowSeconds,
  type StripeObject,
  type StripeState,
  type StripeTwinOptions,
} from './state.js';

interface Item {
  id: string;
  price: StripeObject;
  quantity: number;
  current_period_start: number;
  current_period_end: number;
}

function itemsOf(subscription: StripeObject): Item[] {
  return (subscription.items as { data: Item[] }).data;
}

export async function updateSubscription(
  state: StripeState,
  options: StripeTwinOptions,
  id: string,
  form: Record<string, FormValue>,
): Promise<StripeObject> {
  const subscription = state.subscriptions[id];
  if (!subscription) {
    throw missingResource('subscription', id);
  }
  const previous: Record<string, unknown> = {};
  const cancel = asString(form.cancel_at_period_end);
  if (cancel !== undefined) {
    previous.cancel_at_period_end = subscription.cancel_at_period_end;
    subscription.cancel_at_period_end = cancel === 'true';
  }
  const requested = asList(form.items).map(toFormRecord);
  if (requested.length > 0) {
    previous.items = JSON.parse(JSON.stringify(subscription.items));
    for (const change of requested) {
      const item = itemsOf(subscription).find(
        (candidate) => candidate.id === asString(change.id),
      );
      if (!item) {
        throw missingResource('subscription_item', asString(change.id) ?? '');
      }
      const priceId = asString(change.price);
      if (priceId !== undefined) {
        if (!state.prices[priceId]) {
          throw missingResource('price', priceId);
        }
        item.price = structuredClone(state.prices[priceId]);
      }
      const quantity = asString(change.quantity);
      if (quantity !== undefined) {
        item.quantity = Number(quantity);
      }
    }
  }
  await emitEvent(
    state,
    options,
    'customer.subscription.updated',
    subscription,
    previous,
  );
  return subscription;
}

export function previewInvoice(
  state: StripeState,
  form: Record<string, FormValue>,
): StripeObject {
  const subscriptionId = asString(form.subscription) ?? '';
  const subscription = state.subscriptions[subscriptionId];
  if (!subscription) {
    throw missingResource('subscription', subscriptionId);
  }
  const change = toFormRecord(
    asList(toFormRecord(form.subscription_details).items)[0],
  );
  const item =
    itemsOf(subscription).find(
      (candidate) => candidate.id === asString(change.id),
    ) ?? itemsOf(subscription)[0];
  const currentPrice = state.prices[item.price.id];
  const newPrice = state.prices[asString(change.price) ?? item.price.id];
  if (!newPrice) {
    throw missingResource('price', asString(change.price) ?? '');
  }
  const quantity = Number(asString(change.quantity) ?? item.quantity);
  const total = periodSeconds(currentPrice);
  const remaining = Math.max(
    0,
    Math.min(1, (item.current_period_end - nowSeconds()) / total),
  );
  const isProrated =
    asString(toFormRecord(form.subscription_details).proration_behavior) !==
    'none';
  const lines = [
    ...(isProrated
      ? [
          {
            amount: -Math.round(
              lineAmount(currentPrice, item.quantity) * remaining,
            ),
            description: 'Unused time on current plan',
            periodEnd: item.current_period_end,
            periodStart: nowSeconds(),
            priceId: item.price.id,
            quantity: item.quantity,
          },
          {
            amount: Math.round(lineAmount(newPrice, quantity) * remaining),
            description: 'Remaining time on new plan',
            periodEnd: item.current_period_end,
            periodStart: nowSeconds(),
            priceId: String(newPrice.id),
            quantity,
          },
        ]
      : []),
    {
      amount: lineAmount(newPrice, quantity),
      description: 'Next period on new plan',
      periodEnd: item.current_period_end + periodSeconds(newPrice),
      periodStart: item.current_period_end,
      priceId: String(newPrice.id),
      quantity,
    },
  ];
  const upcomingId = `upcoming_in_twin${String(Object.keys(state.invoices).length + 1).padStart(6, '0')}`;
  const invoice = buildInvoice(state, {
    billingReason: 'upcoming',
    currency: String(newPrice.currency),
    customer: String(subscription.customer),
    id: upcomingId,
    isPaid: false,
    lines,
    paymentIntent: null,
    subscription: subscriptionId,
  });
  invoice.amount_due = Math.max(0, Number(invoice.total));
  invoice.status = 'draft';
  return invoice;
}
