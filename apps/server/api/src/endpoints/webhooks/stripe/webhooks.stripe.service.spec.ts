import type { StripeCheckoutWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-checkout-webhook.handler';
import type { StripeCustomerWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-customer-webhook.handler';
import type { StripeInvoiceWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-invoice-webhook.handler';
import type { StripePaymentWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-payment-webhook.handler';
import type { StripeSubscriptionWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-subscription-webhook.handler';
import { StripeWebhookService } from '@api/endpoints/webhooks/stripe/webhooks.stripe.service';
import type { EventFulfilmentService } from '@api/events/event-fulfilment.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { beforeEach, describe, expect, it } from 'vitest';

interface Routed {
  args: unknown[];
  route: string;
}

describe('StripeWebhookService', () => {
  let routed: Routed[];
  let logs: string[];
  let service: StripeWebhookService;

  // Each handler method records which route it served and its arguments.
  function handler<T>(name: string, methods: string[]): T {
    return Object.fromEntries(
      methods.map((method) => [
        method,
        async (...args: unknown[]) => {
          routed.push({ args, route: `${name}.${method}` });
        },
      ]),
    ) as T;
  }

  function eventOf(type: string, object: Record<string, unknown> = {}) {
    return { data: { object }, type };
  }

  beforeEach(() => {
    routed = [];
    logs = [];

    service = new StripeWebhookService(
      createMockLogger({
        log: (message: string) => {
          logs.push(message);
        },
      }),
      handler<StripeSubscriptionWebhookHandler>('subscription', [
        'handleSubscriptionCreated',
        'handleSubscriptionDeleted',
        'handleSubscriptionUpdated',
      ]),
      handler<StripeCheckoutWebhookHandler>('checkout', [
        'handleCheckoutCompleted',
      ]),
      handler<StripeInvoiceWebhookHandler>('invoice', [
        'handleInvoicePaid',
        'handleInvoicePaymentFailed',
      ]),
      handler<StripeCustomerWebhookHandler>('customer', [
        'handleCustomerCreated',
        'handleCustomerUpdated',
      ]),
      handler<StripePaymentWebhookHandler>('payment', [
        'handleChargeRefunded',
        'handleDisputeClosed',
        'handleDisputeCreated',
      ]),
      handler<EventFulfilmentService>('events', ['handleCheckoutCompleted']),
    );
  });

  it.each([
    ['customer.subscription.created', 'subscription.handleSubscriptionCreated'],
    ['customer.subscription.updated', 'subscription.handleSubscriptionUpdated'],
    ['customer.subscription.deleted', 'subscription.handleSubscriptionDeleted'],
    ['checkout.session.completed', 'checkout.handleCheckoutCompleted'],
    ['invoice.paid', 'invoice.handleInvoicePaid'],
    ['invoice.payment_failed', 'invoice.handleInvoicePaymentFailed'],
    ['customer.created', 'customer.handleCustomerCreated'],
    ['customer.updated', 'customer.handleCustomerUpdated'],
  ])('routes %s to %s with the request url', async (type, route) => {
    await service.handleWebhookEvent(eventOf(type, { id: 'obj_1' }), 'test');

    expect(routed).toEqual([{ args: [{ id: 'obj_1' }, 'test'], route }]);
  });

  it.each([
    ['charge.refunded', 'payment.handleChargeRefunded'],
    ['charge.dispute.created', 'payment.handleDisputeCreated'],
    ['charge.dispute.closed', 'payment.handleDisputeClosed'],
  ])('routes %s to %s', async (type, route) => {
    await service.handleWebhookEvent(eventOf(type, { id: 'obj_1' }), 'test');

    expect(routed).toEqual([{ args: [{ id: 'obj_1' }], route }]);
  });

  it('fulfils an event page checkout outside the billing handler', async () => {
    const session = {
      id: 'cs_event',
      metadata: { orderId: 'order_1', type: 'event-pack' },
    };

    await service.handleWebhookEvent(
      eventOf('checkout.session.completed', session),
      'test',
    );

    expect(routed).toEqual([
      { args: [session], route: 'events.handleCheckoutCompleted' },
    ]);
  });

  it('logs unhandled event types without touching any handler', async () => {
    await service.handleWebhookEvent(eventOf('charge.dispute.updated'), 'test');

    expect(routed).toEqual([]);
    expect(logs).toContainEqual(
      expect.stringContaining('unhandled event type: charge.dispute.updated'),
    );
  });
});
