import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { createProxyAgent } from '../../testing/proxy-agent.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import { DEFAULT_STRIPE_PRICES } from './default-catalog.js';
import { createStripeTwin, type StripeState } from './index.js';

const WEBHOOK_SECRET = 'whsec_twin_fixture_secret';

interface Received {
  id: string;
  type: string;
  isVerified: boolean;
  object: Record<string, unknown>;
}

let engine: TwinsEngine;
let stripe: Stripe;
let receiver: Server;
let received: Received[] = [];

beforeAll(async () => {
  const verifier = new Stripe('sk_test_twin');
  receiver = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', async () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        const event = await verifier.webhooks.constructEventAsync(
          raw,
          String(request.headers['stripe-signature']),
          WEBHOOK_SECRET,
        );
        received.push({
          id: event.id,
          isVerified: true,
          object: event.data.object as unknown as Record<string, unknown>,
          type: event.type,
        });
        response.writeHead(200).end('{"success":true}');
      } catch {
        response.writeHead(400).end('bad signature');
      }
    });
  });
  await new Promise<void>((resolve) =>
    receiver.listen(0, '127.0.0.1', resolve),
  );
  const { port } = receiver.address() as AddressInfo;

  engine = await startTwins({
    twins: [
      createStripeTwin({
        prices: [
          {
            currency: 'usd',
            id: 'price_scale_monthly',
            interval: 'month',
            productId: 'prod_scale',
            productName: 'Scale',
            unitAmount: 9900,
          },
          {
            currency: 'usd',
            id: 'price_pro_monthly',
            interval: 'month',
            productId: 'prod_pro',
            productName: 'Pro',
            unitAmount: 2900,
          },
          {
            currency: 'usd',
            id: 'price_credits_pack',
            productId: 'prod_credits',
            productName: 'Credits',
            unitAmount: 1500,
          },
        ],
        promotionCodes: [
          {
            code: 'WELCOME20',
            id: 'promo_welcome',
            isActive: true,
            percentOff: 20,
          },
        ],
        webhookSecret: WEBHOOK_SECRET,
        webhookUrl: `http://127.0.0.1:${port}/webhooks/stripe`,
      }),
    ],
  });
  stripe = new Stripe('sk_test_twin', {
    httpAgent: createProxyAgent(engine),
    maxNetworkRetries: 0,
  });
});

afterAll(async () => {
  await engine.close();
  await new Promise((resolve) => receiver.close(resolve));
});

beforeEach(async () => {
  await engine.reset();
  received = [];
});

async function pay(
  sessionId: string,
  action: 'complete' | 'decline' | 'expire',
) {
  return proxiedRequest(
    engine,
    `https://checkout.stripe.com/c/pay/${sessionId}/${action}`,
    { method: 'POST' },
  );
}

async function subscribe(priceId = 'price_scale_monthly') {
  const customer = await stripe.customers.create({
    email: 'buyer@example.com',
    metadata: { organizationId: 'org_1', type: 'organization' },
  });
  const session = await stripe.checkout.sessions.create({
    customer: customer.id,
    line_items: [{ price: priceId, quantity: 1 }],
    metadata: { organizationId: 'org_1' },
    mode: 'subscription',
    success_url: 'https://app.example.com/done?session={CHECKOUT_SESSION_ID}',
  });
  return { customer, session };
}

const types = () => received.map((event) => event.type);

describe('stripe twin: catalog and customers', () => {
  it('finds a customer by metadata the way the app searches', async () => {
    const created = await stripe.customers.create({
      email: 'a@example.com',
      metadata: { organizationId: 'org_1', type: 'organization' },
    });
    await stripe.customers.create({
      metadata: { organizationId: 'org_2', type: 'organization' },
    });

    const found = await stripe.customers.search({
      limit: 10,
      query:
        "metadata['organizationId']:'org_1' AND metadata['type']:'organization'",
    });

    expect(found.data.map((customer) => customer.id)).toEqual([created.id]);
    expect((await stripe.customers.retrieve(created.id)).id).toBe(created.id);
  });

  it('serves a price with its product expanded', async () => {
    const price = await stripe.prices.retrieve('price_scale_monthly', {
      expand: ['product'],
    });

    expect(price.unit_amount).toBe(9900);
    expect(price.recurring?.interval).toBe('month');
    expect((price.product as Stripe.Product).name).toBe('Scale');
  });

  it('answers a missing price with resource_missing', async () => {
    await expect(stripe.prices.retrieve('price_nope')).rejects.toMatchObject({
      code: 'resource_missing',
      statusCode: 404,
    });
  });

  it('lists only the active promotion code asked for', async () => {
    const codes = await stripe.promotionCodes.list({
      active: true,
      code: 'WELCOME20',
      limit: 10,
    });

    expect(codes.data.map((code) => code.id)).toEqual(['promo_welcome']);
  });

  it('answers 599 for an endpoint the twin does not implement', async () => {
    await expect(stripe.refunds.list()).rejects.toMatchObject({
      statusCode: 599,
    });
  });
});

describe('stripe twin: checkout to subscription', () => {
  it('turns a paid session into an active subscription and signed webhooks', async () => {
    const { customer, session } = await subscribe();

    const page = await proxiedRequest(engine, String(session.url));
    const paid = await pay(session.id, 'complete');
    const finished = await stripe.checkout.sessions.retrieve(session.id);
    const subscription = await stripe.subscriptions.retrieve(
      String(finished.subscription),
      { expand: ['items.data.price', 'customer'] },
    );

    expect(page.status).toBe(200);
    expect(page.body).toContain('Pay with declined card');
    expect(paid.status).toBe(303);
    expect(paid.headers.location).toBe(
      `https://app.example.com/done?session=${session.id}`,
    );
    expect(finished).toMatchObject({
      payment_status: 'paid',
      status: 'complete',
    });
    expect(subscription.status).toBe('active');
    expect(subscription.items.data[0].price.id).toBe('price_scale_monthly');
    expect((subscription.customer as Stripe.Customer).id).toBe(customer.id);
    expect(types()).toEqual([
      'customer.subscription.created',
      'invoice.paid',
      'invoice.payment_succeeded',
      'payment_intent.succeeded',
      'charge.succeeded',
      'checkout.session.completed',
    ]);
    expect(received.every((event) => event.isVerified)).toBe(true);
  });

  it('delivers the same event again, with the same id, on request', async () => {
    const { session } = await subscribe();
    await pay(session.id, 'complete');
    const first = received.find((event) => event.type === 'invoice.paid');

    await proxiedRequest(
      engine,
      `https://api.stripe.com/__twin/events/${first?.id}/redeliver`,
      { method: 'POST' },
    );

    expect(received.filter((event) => event.id === first?.id)).toHaveLength(2);
  });

  it('grants nothing when the card is declined', async () => {
    const { session } = await subscribe();

    const declined = await pay(session.id, 'decline');
    const after = await stripe.checkout.sessions.retrieve(session.id);

    expect(declined.status).toBe(402);
    expect(declined.body).toContain('Your card was declined.');
    expect(after).toMatchObject({
      payment_status: 'unpaid',
      status: 'open',
      subscription: null,
    });
    expect(types()).toEqual(['payment_intent.payment_failed']);
  });

  it('expires a session and refuses to pay it afterwards', async () => {
    const { session } = await subscribe();

    await pay(session.id, 'expire');
    const late = await pay(session.id, 'complete');

    expect(types()).toEqual(['checkout.session.expired']);
    expect(late.status).toBe(400);
  });

  it('completes a one-time purchase and exposes its payment', async () => {
    const session = await stripe.checkout.sessions.create({
      line_items: [{ price: 'price_credits_pack', quantity: 2 }],
      mode: 'payment',
      success_url: 'https://app.example.com/done',
    });
    await pay(session.id, 'complete');
    const done = await stripe.checkout.sessions.retrieve(session.id);

    const intent = await stripe.paymentIntents.retrieve(
      String(done.payment_intent),
      {
        expand: ['latest_charge.balance_transaction'],
      },
    );
    const listed = await stripe.checkout.sessions.list({
      limit: 1,
      payment_intent: String(done.payment_intent),
    });
    const charges = await stripe.charges.list({ limit: 10 });

    expect(intent).toMatchObject({
      amount: 3000,
      amount_received: 3000,
      status: 'succeeded',
    });
    expect(
      (
        (intent.latest_charge as Stripe.Charge)
          .balance_transaction as Stripe.BalanceTransaction
      ).net,
    ).toBe(3000 - 117);
    expect(listed.data.map((entry) => entry.id)).toEqual([session.id]);
    expect(charges.data.map((charge) => charge.paid)).toEqual([true]);
    expect(types()).toEqual([
      'payment_intent.succeeded',
      'charge.succeeded',
      'checkout.session.completed',
    ]);
  });

  it('sells the app credits at one cent each and states the subtotal the grant is bound by', async () => {
    const credits = DEFAULT_STRIPE_PRICES.filter(
      ({ id }) => id === 'price_twinPayg',
    );
    const shop = await startTwins({
      twins: [
        createStripeTwin({
          prices: credits,
          webhookSecret: WEBHOOK_SECRET,
          webhookUrl: 'http://127.0.0.1:9/webhooks/stripe',
        }),
      ],
    });
    try {
      const session = await new Stripe('sk_test_twin', {
        httpAgent: createProxyAgent(shop),
        maxNetworkRetries: 0,
      }).checkout.sessions.create({
        line_items: [{ price: 'price_twinPayg', quantity: 500 }],
        mode: 'payment',
        success_url: 'https://app.example.com/done',
      });
      expect(session.amount_subtotal).toBe(500);
    } finally {
      await shop.close();
    }
  });

  it('saves a card in setup mode and expands the payment method', async () => {
    const customer = await stripe.customers.create({
      email: 'trial@example.com',
    });
    const session = await stripe.checkout.sessions.create({
      customer: customer.id,
      mode: 'setup',
      success_url: 'https://app.example.com/trial',
    });

    await pay(session.id, 'complete');
    const done = await stripe.checkout.sessions.retrieve(session.id, {
      expand: ['setup_intent.payment_method'],
    });

    const method = (done.setup_intent as Stripe.SetupIntent)
      .payment_method as Stripe.PaymentMethod;
    expect(method.card?.last4).toBe('4242');
    expect(types()).toEqual([
      'setup_intent.succeeded',
      'checkout.session.completed',
    ]);
  });

  it('links the invoice to its payment', async () => {
    const { session } = await subscribe();
    await pay(session.id, 'complete');
    const intent = String(
      Object.values(
        (engine.state<StripeState>('stripe') as StripeState).paymentIntents,
      )[0].id,
    );

    const payments = await stripe.invoicePayments.list({
      limit: 1,
      payment: { payment_intent: intent, type: 'payment_intent' },
    });

    expect(payments.data).toHaveLength(1);
  });
});

describe('stripe twin: subscription changes', () => {
  async function activeSubscription(priceId = 'price_scale_monthly') {
    const { customer, session } = await subscribe(priceId);
    await pay(session.id, 'complete');
    received = [];
    const done = await stripe.checkout.sessions.retrieve(session.id);
    const subscription = await stripe.subscriptions.retrieve(
      String(done.subscription),
    );
    return { customer, subscription };
  }

  it('schedules cancellation at period end and sends the update', async () => {
    const { subscription } = await activeSubscription();

    const updated = await stripe.subscriptions.update(subscription.id, {
      cancel_at_period_end: true,
    });

    expect(updated.cancel_at_period_end).toBe(true);
    expect(types()).toEqual(['customer.subscription.updated']);
    expect(received[0].object.cancel_at_period_end).toBe(true);
  });

  it('swaps the price on an item', async () => {
    const { subscription } = await activeSubscription();

    const updated = await stripe.subscriptions.update(subscription.id, {
      items: [
        { id: subscription.items.data[0].id, price: 'price_pro_monthly' },
      ],
      proration_behavior: 'create_prorations',
    });

    expect(updated.items.data[0].price.id).toBe('price_pro_monthly');
  });

  it('previews the change with prorated lines the app can page through', async () => {
    const { customer, subscription } =
      await activeSubscription('price_pro_monthly');

    const preview = await stripe.invoices.createPreview({
      customer: customer.id,
      subscription: subscription.id,
      subscription_details: {
        items: [
          { id: subscription.items.data[0].id, price: 'price_scale_monthly' },
        ],
        proration_behavior: 'create_prorations',
      },
    });
    const lines = await stripe.invoices.listLineItems(preview.id, {
      limit: 100,
    });

    expect(preview.id.startsWith('upcoming_in_')).toBe(true);
    expect(preview.lines.data.map((line) => line.description)).toEqual([
      'Unused time on current plan',
      'Remaining time on new plan',
      'Next period on new plan',
    ]);
    expect(lines.data).toHaveLength(3);
    expect(preview.amount_due).toBeGreaterThan(0);
  });

  it('opens a billing portal session for a customer and refuses an unknown one', async () => {
    const customer = await stripe.customers.create({ email: 'p@example.com' });

    const portal = await stripe.billingPortal.sessions.create({
      customer: customer.id,
      return_url: 'https://app.example.com/billing',
    });

    expect(portal.url.startsWith('https://billing.stripe.com/p/session/')).toBe(
      true,
    );
    await expect(
      stripe.billingPortal.sessions.create({
        customer: 'cus_unknown',
        return_url: 'https://app.example.com',
      }),
    ).rejects.toMatchObject({ code: 'resource_missing' });
  });
});

describe('stripe twin: signature', () => {
  it('is refused by the real check when the secret differs', async () => {
    const verifier = new Stripe('sk_test_twin');
    const payload = JSON.stringify({ id: 'evt_1', object: 'event', type: 'x' });
    const { signStripePayload } = await import('./index.js');
    const header = signStripePayload(
      payload,
      'whsec_other',
      Math.floor(Date.now() / 1000),
    );

    await expect(
      verifier.webhooks.constructEventAsync(payload, header, WEBHOOK_SECRET),
    ).rejects.toThrow(Stripe.errors.StripeSignatureVerificationError);
  });
});
