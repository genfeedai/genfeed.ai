import { StripeCheckoutWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-checkout-webhook.handler';
import type { StripeCustomerWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-customer-webhook.handler';
import type { StripeInvoiceWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-invoice-webhook.handler';
import type { StripePaymentWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-payment-webhook.handler';
import type { StripeSubscriptionWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-subscription-webhook.handler';
import { StripeWebhookService } from '@api/endpoints/webhooks/stripe/webhooks.stripe.service';
import type { EventFulfilmentService } from '@api/events/event-fulfilment.service';
import { stripeWebhookWorld } from '@api-test/fixtures/stripe-webhook.world';
import { AGENT_SIGNUP_OFFER } from '@genfeedai/pricing';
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
        'applyEarlierReversals',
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

  it.each([
    ['a payment intent id', 'pi_1'],
    ['an expanded payment intent', { id: 'pi_1' }],
  ])(
    'applies refunds and disputes that came before a paid checkout once it is recorded (%s)',
    async (_label, paymentIntent) => {
      const session = {
        id: 'cs_1',
        mode: 'payment',
        payment_intent: paymentIntent,
      };

      await service.handleWebhookEvent(
        eventOf('checkout.session.completed', session),
        'test',
      );

      expect(routed).toEqual([
        { args: [session, 'test'], route: 'checkout.handleCheckoutCompleted' },
        {
          args: [{ paymentIntentId: 'pi_1' }],
          route: 'payment.applyEarlierReversals',
        },
      ]);
    },
  );

  it('applies refunds and disputes that came before a paid invoice once it is recorded', async () => {
    const invoice = { id: 'in_1' };

    await service.handleWebhookEvent(eventOf('invoice.paid', invoice), 'test');

    expect(routed).toEqual([
      { args: [invoice, 'test'], route: 'invoice.handleInvoicePaid' },
      { args: [{ invoiceId: 'in_1' }], route: 'payment.applyEarlierReversals' },
    ]);
  });

  it('leaves a subscription checkout to its invoice', async () => {
    const session = { id: 'cs_1', mode: 'subscription', payment_intent: null };

    await service.handleWebhookEvent(
      eventOf('checkout.session.completed', session),
      'test',
    );

    expect(routed).toEqual([
      { args: [session, 'test'], route: 'checkout.handleCheckoutCompleted' },
    ]);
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

  it.each([
    ['film', { orderId: 'order_1', product: 'film', type: 'event-pack' }],
    ['photo', { orderId: 'order_1', type: 'event-pack' }],
  ])(
    'fulfils a %s order when its delayed payment settles',
    async (_, metadata) => {
      const session = { id: 'cs_event', metadata };

      await service.handleWebhookEvent(
        eventOf('checkout.session.async_payment_succeeded', session),
        'test',
      );

      expect(routed).toEqual([
        { args: [session], route: 'events.handleCheckoutCompleted' },
      ]);
    },
  );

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
      // The workspace an agent registered, and each time its payment lands.
      const signup = { id: 'signup_1', paidAt: null as Date | null };
      const signupPayments: string[] = [];
      const signupTables = {
        agentSignup: {
          findFirst: async () => (signup.paidAt ? null : { id: signup.id }),
          updateMany: async ({
            data,
          }: {
            data: { checkoutSessionId: string; paidAt: Date };
          }) => {
            if (signup.paidAt) return { count: 0 };
            signup.paidAt = data.paidAt;
            signupPayments.push(data.checkoutSessionId);
            return { count: 1 };
          },
        },
        apiKey: { updateManyAndReturn: async () => [] },
      };
      const prisma = {
        ...c.prisma,
        ...signupTables,
        $transaction: async (run: (tx: typeof signupTables) => unknown) =>
          run(signupTables),
      } as unknown as typeof c.prisma;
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
        prisma,
        c.accessBootstrap,
        unused,
        unused,
        w.support,
        unused,
        { recordCheckoutCompleted: async () => undefined } as never,
        unused,
        { recordPaygPurchase: async () => undefined } as never,
      );
      return { service: serviceWith(checkoutHandler), signupPayments, w };
    }

    const deliveries = [
      [COMPLETED, SETTLED, COMPLETED, SETTLED],
      [SETTLED, COMPLETED, SETTLED, COMPLETED],
    ];
    const checkouts = [
      { kind: 'organization pack', metadata: { credits: '500' } },
      { kind: 'user pack', metadata: { credits: '500', type: 'user' } },
      {
        kind: 'first agent payment',
        metadata: { credits: '500', offer: AGENT_SIGNUP_OFFER },
      },
    ];

    it.each(
      deliveries.flatMap((order) =>
        checkouts.flatMap((checkout) =>
          [false, true].map((isCacheDown) => ({
            ...checkout,
            first: order[0],
            isCacheDown,
            order,
          })),
        ),
      ),
    )(
      'grants the $kind once when $first arrives first and both are resent (cache down: $isCacheDown)',
      async ({ isCacheDown, metadata, order }) => {
        const { service: live, signupPayments, w } = creditWorld(isCacheDown);

        for (const type of order) {
          await live.handleWebhookEvent(
            eventOf(type, {
              amount_subtotal: 500,
              amount_total: 500,
              created: 1_790_000_000,
              currency: 'usd',
              customer: 'cus_1',
              id: 'cs_1',
              metadata: { ...metadata, userId: 'user_1' },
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
        expect(signupPayments).toEqual('offer' in metadata ? ['cs_1'] : []);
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
