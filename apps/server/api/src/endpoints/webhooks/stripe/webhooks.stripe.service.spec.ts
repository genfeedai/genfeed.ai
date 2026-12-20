import { StripeCheckoutWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-checkout-webhook.handler';
import type { StripeCustomerWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-customer-webhook.handler';
import type { StripeInvoiceWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-invoice-webhook.handler';
import type { StripePaymentWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-payment-webhook.handler';
import type { StripeSubscriptionWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-subscription-webhook.handler';
import { StripeWebhookService } from '@api/endpoints/webhooks/stripe/webhooks.stripe.service';
import type { EventFulfilmentService } from '@api/events/event-fulfilment.service';
import { stripeWebhookWorld } from '@api-test/fixtures/stripe-webhook.world';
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

  function serviceWith(
    checkoutHandler: StripeCheckoutWebhookHandler,
  ): StripeWebhookService {
    return new StripeWebhookService(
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
      checkoutHandler,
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
  }

  beforeEach(() => {
    routed = [];
    logs = [];
    service = serviceWith(
      handler<StripeCheckoutWebhookHandler>('checkout', [
        'handleCheckoutCompleted',
      ]),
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

  it('fulfils a film order when its delayed payment settles', async () => {
    const session = {
      id: 'cs_film',
      metadata: { orderId: 'order_1', product: 'film', type: 'event-pack' },
    };

    await service.handleWebhookEvent(
      eventOf('checkout.session.async_payment_succeeded', session),
      'test',
    );

    expect(routed).toEqual([
      { args: [session], route: 'events.handleCheckoutCompleted' },
    ]);
  });

  describe('completed and delayed-payment events for one credit checkout', () => {
    const COMPLETED = 'checkout.session.completed';
    const SETTLED = 'checkout.session.async_payment_succeeded';

    /** The real checkout handler on the shared in-memory credit ledger. */
    function creditWorld(isCacheDown: boolean) {
      const w = stripeWebhookWorld();
      w.cache.isDown = isCacheDown;
      w.subscriptions.push({
        organizationId: 'org_1',
        stripeCustomerId: 'cus_1',
        userId: 'user_1',
      });
      w.users.push({ id: 'user_1', isDeleted: false });
      const c = w.collaborators;
      const unused = {} as never;
      const checkoutHandler = new StripeCheckoutWebhookHandler(
        c.logger,
        unused,
        unused,
        c.subscriptions,
        c.creditsUtils,
        unused,
        c.users,
        unused,
        { findOneSelect: async () => ({ id: 'org_1' }) } as never,
        { updateFromStripeSession: async () => undefined } as never,
        c.organizationSettings,
        c.prisma,
        c.accessBootstrap,
        unused,
        unused,
        w.support,
        unused,
        { recordCheckoutCompleted: async () => undefined } as never,
        unused,
        { recordPaygPurchase: async () => undefined } as never,
      );
      return { service: serviceWith(checkoutHandler), w };
    }

    const deliveries = [
      [COMPLETED, SETTLED, COMPLETED, SETTLED],
      [SETTLED, COMPLETED, SETTLED, COMPLETED],
    ];
    const metadata = [
      { credits: '500', userId: 'user_1' },
      { credits: '500', type: 'user', userId: 'user_1' },
    ];

    it.each(
      deliveries.flatMap((order) =>
        metadata.flatMap((fields) =>
          [false, true].map((isCacheDown) => ({
            first: order[0],
            isCacheDown,
            kind: fields.type ?? 'organization',
            metadata: fields,
            order,
          })),
        ),
      ),
    )(
      'grants a $kind pack once when $first arrives first and both are resent (cache down: $isCacheDown)',
      async ({ isCacheDown, metadata: fields, order }) => {
        const { service: live, w } = creditWorld(isCacheDown);

        for (const type of order) {
          await live.handleWebhookEvent(
            eventOf(type, {
              amount_subtotal: 500,
              amount_total: 500,
              created: 1_790_000_000,
              currency: 'usd',
              customer: 'cus_1',
              id: 'cs_1',
              metadata: fields,
              mode: 'payment',
              payment_status: 'paid',
            }),
            'test',
          );
        }

        expect(w.ledger).toEqual([
          expect.objectContaining({
            amount: 500,
            organizationId: 'org_1',
            referenceId: 'cs_1',
          }),
        ]);
      },
    );
  });

  it('logs unhandled event types without touching any handler', async () => {
    await service.handleWebhookEvent(eventOf('charge.dispute.updated'), 'test');

    expect(routed).toEqual([]);
    expect(logs).toContainEqual(
      expect.stringContaining('unhandled event type: charge.dispute.updated'),
    );
  });
});
