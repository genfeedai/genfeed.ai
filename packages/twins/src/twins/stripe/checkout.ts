import { invalidRequest, missingResource } from './errors.js';
import { emitEvent } from './events.js';
import { asList, asString, type FormValue, toFormRecord } from './form.js';
import {
  buildCharge,
  buildCustomer,
  buildInvoice,
  buildPaymentIntent,
  buildPaymentMethod,
  lineAmount,
  periodSeconds,
} from './objects.js';
import {
  nextId,
  nowSeconds,
  type StripeObject,
  type StripeState,
  type StripeTwinOptions,
} from './state.js';

const SESSION_LIFETIME_SECONDS = 24 * 60 * 60;
const CHECKOUT_ORIGIN = 'https://checkout.stripe.com';

function stringMap(value: FormValue | undefined): Record<string, string> {
  return Object.fromEntries(
    Object.entries(toFormRecord(value)).flatMap(([key, entry]) =>
      typeof entry === 'string' ? [[key, entry]] : [],
    ),
  );
}

export function createSession(
  state: StripeState,
  form: Record<string, FormValue>,
): StripeObject {
  const mode = asString(form.mode);
  if (mode !== 'payment' && mode !== 'subscription' && mode !== 'setup') {
    throw invalidRequest(
      'Invalid mode: must be one of payment, setup, or subscription',
      'mode',
    );
  }
  const lines = asList(form.line_items).map((raw) => {
    const item = toFormRecord(raw);
    const inline = toFormRecord(item.price_data);
    let priceId = asString(item.price) ?? '';
    if (!priceId && asString(inline.unit_amount)) {
      // Inline price_data: Stripe makes a one-off price for the session.
      priceId = nextId(state, 'price');
      state.prices[priceId] = {
        active: false,
        currency: asString(inline.currency) ?? 'usd',
        id: priceId,
        object: 'price',
        product: null,
        recurring: null,
        type: 'one_time',
        unit_amount: Number(asString(inline.unit_amount)),
      };
    }
    if (!state.prices[priceId]) {
      throw missingResource('price', priceId);
    }
    return { priceId, quantity: Number(asString(item.quantity) ?? 1) };
  });
  if (mode !== 'setup' && lines.length === 0) {
    throw invalidRequest('Missing required param: line_items.', 'line_items');
  }
  const customer = asString(form.customer) ?? null;
  if (customer && !state.customers[customer]) {
    throw missingResource('customer', customer);
  }
  const currency =
    (state.prices[lines[0]?.priceId ?? '']?.currency as string | undefined) ??
    'usd';
  const amountTotal = lines.reduce(
    (sum, line) => sum + lineAmount(state.prices[line.priceId], line.quantity),
    0,
  );
  const id = nextId(state, 'session');
  const session: StripeObject = {
    amount_subtotal: mode === 'setup' ? null : amountTotal,
    amount_total: mode === 'setup' ? null : amountTotal,
    cancel_url: asString(form.cancel_url) ?? null,
    client_reference_id: asString(form.client_reference_id) ?? null,
    created: nowSeconds(),
    currency,
    customer,
    customer_email: asString(form.customer_email) ?? null,
    expires_at: nowSeconds() + SESSION_LIFETIME_SECONDS,
    id,
    livemode: false,
    metadata: stringMap(form.metadata),
    mode,
    object: 'checkout.session',
    payment_intent: null,
    payment_status: 'unpaid',
    setup_intent: null,
    status: 'open',
    subscription: null,
    subscription_data: {
      metadata: stringMap(toFormRecord(form.subscription_data).metadata),
      trial_period_days:
        asString(toFormRecord(form.subscription_data).trial_period_days) ??
        null,
    },
    success_url: asString(form.success_url) ?? null,
    url: `${CHECKOUT_ORIGIN}/c/pay/${id}`,
  };
  state.sessions[id] = session;
  state.sessionLines[id] = lines;
  return session;
}

export type CheckoutOutcome = 'complete' | 'decline' | 'expire';

export interface CheckoutResult {
  outcome: CheckoutOutcome;
  /** Where the page sends the browser next. */
  redirectUrl: string | null;
  message: string;
}

/**
 * The twin's payment page decides the outcome: pay, decline the card, or let
 * the session expire. The real webhook handler then sees the same events the
 * provider would send.
 */
export async function resolveSession(
  state: StripeState,
  options: StripeTwinOptions,
  sessionId: string,
  outcome: CheckoutOutcome,
): Promise<CheckoutResult> {
  const session = state.sessions[sessionId];
  if (!session) {
    throw missingResource('checkout.session', sessionId);
  }
  if (session.status !== 'open') {
    throw invalidRequest(
      `This Checkout Session is no longer ${session.status === 'complete' ? 'open' : 'active'}.`,
    );
  }
  if (outcome === 'expire') {
    session.status = 'expired';
    await emitEvent(state, options, 'checkout.session.expired', session);
    return {
      message: 'Session expired.',
      outcome,
      redirectUrl: asString(session.cancel_url as string) ?? null,
    };
  }

  const lines = state.sessionLines[sessionId] ?? [];
  const mode = session.mode as string;
  const currency = session.currency as string;
  const amount = Number(session.amount_total ?? 0);
  let customerId = session.customer as string | null;
  const isDeclined = outcome === 'decline';

  if (!customerId) {
    customerId = buildCustomer(state, {
      email: (session.customer_email as string | null) ?? undefined,
    }).id;
    session.customer = customerId;
  }
  const method = buildPaymentMethod(state);

  if (mode === 'setup') {
    const setupIntent: StripeObject = {
      created: nowSeconds(),
      customer: customerId,
      id: nextId(state, 'setupIntent'),
      livemode: false,
      metadata: session.metadata,
      object: 'setup_intent',
      payment_method: isDeclined ? null : method.id,
      status: isDeclined ? 'requires_payment_method' : 'succeeded',
    };
    state.setupIntents[setupIntent.id] = setupIntent;
    session.setup_intent = setupIntent.id;
    if (isDeclined) {
      await emitEvent(state, options, 'setup_intent.setup_failed', setupIntent);
      return declined();
    }
    session.status = 'complete';
    session.payment_status = 'no_payment_required';
    const customer = state.customers[customerId];
    customer.invoice_settings = { default_payment_method: method.id };
    await emitEvent(state, options, 'setup_intent.succeeded', setupIntent);
    await emitEvent(state, options, 'checkout.session.completed', session);
    return completed(session);
  }

  const intent = buildPaymentIntent(state, {
    amount,
    currency,
    customer: customerId,
    metadata: session.metadata as Record<string, string>,
  });
  intent.payment_method = method.id;
  const charge = buildCharge(state, {
    amount,
    currency,
    customer: customerId,
    failureCode: isDeclined ? 'card_declined' : undefined,
    isPaid: !isDeclined,
    paymentIntent: intent.id,
    paymentMethod: method.id,
  });
  intent.latest_charge = charge.id;
  session.payment_intent = mode === 'payment' ? intent.id : null;

  if (isDeclined) {
    intent.status = 'requires_payment_method';
    intent.payment_method = null;
    intent.last_payment_error = {
      code: 'card_declined',
      decline_code: 'generic_decline',
      message: 'Your card was declined.',
      type: 'card_error',
    };
    await emitEvent(state, options, 'payment_intent.payment_failed', intent);
    return declined();
  }

  intent.status = 'succeeded';
  intent.amount_received = amount;

  if (mode === 'subscription') {
    const start = nowSeconds();
    const trialDays = Number(
      (session.subscription_data as { trial_period_days: string | null })
        .trial_period_days ?? 0,
    );
    const items = lines.map((line) => {
      const price = state.prices[line.priceId];
      return {
        created: start,
        current_period_end: start + periodSeconds(price),
        current_period_start: start,
        id: nextId(state, 'subscriptionItem'),
        object: 'subscription_item',
        price: structuredClone(price),
        quantity: line.quantity,
      };
    });
    const subscription: StripeObject = {
      cancel_at_period_end: false,
      collection_method: 'charge_automatically',
      created: start,
      currency,
      customer: customerId,
      default_payment_method: method.id,
      id: nextId(state, 'subscription'),
      items: {
        data: items,
        has_more: false,
        object: 'list',
        url: '/v1/subscription_items',
      },
      latest_invoice: null,
      livemode: false,
      metadata: (
        session.subscription_data as { metadata: Record<string, string> }
      ).metadata,
      object: 'subscription',
      start_date: start,
      status: trialDays > 0 ? 'trialing' : 'active',
      trial_end: trialDays > 0 ? start + trialDays * 86_400 : null,
    };
    const invoice = buildInvoice(state, {
      billingReason: 'subscription_create',
      currency,
      customer: customerId,
      isPaid: true,
      lines: lines.map((line, index) => ({
        amount: lineAmount(state.prices[line.priceId], line.quantity),
        description: `${line.quantity} × ${String(state.products[state.prices[line.priceId].product as string]?.name ?? line.priceId)}`,
        periodEnd: items[index].current_period_end,
        periodStart: start,
        priceId: line.priceId,
        quantity: line.quantity,
      })),
      paymentIntent: intent.id,
      subscription: subscription.id,
    });
    subscription.latest_invoice = invoice.id;
    state.subscriptions[subscription.id] = subscription;
    session.subscription = subscription.id;
    await emitEvent(
      state,
      options,
      'customer.subscription.created',
      subscription,
    );
    await emitEvent(state, options, 'invoice.paid', invoice);
    await emitEvent(state, options, 'invoice.payment_succeeded', invoice);
  }

  session.status = 'complete';
  session.payment_status = 'paid';
  await emitEvent(state, options, 'payment_intent.succeeded', intent);
  await emitEvent(state, options, 'charge.succeeded', charge);
  await emitEvent(state, options, 'checkout.session.completed', session);
  return completed(session);
}

function completed(session: StripeObject): CheckoutResult {
  const template = (session.success_url as string | null) ?? null;
  return {
    message: 'Payment complete.',
    outcome: 'complete',
    redirectUrl: template?.replace('{CHECKOUT_SESSION_ID}', session.id) ?? null,
  };
}

function declined(): CheckoutResult {
  return {
    message: 'Your card was declined.',
    outcome: 'decline',
    redirectUrl: null,
  };
}
