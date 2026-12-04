import type { EmulatorContext } from 'emulate';
import {
  type CheckoutOutcome,
  createSession,
  resolveSession,
} from './checkout.js';
import { invalidRequest, missingResource, StripeApiError } from './errors.js';
import { deliverEvent } from './events.js';
import { expand, listOf } from './expand.js';
import {
  asString,
  type FormValue,
  parseStripeForm,
  toFormRecord,
} from './form.js';
import { buildCustomer } from './objects.js';
import { checkoutPage, portalPage } from './pages.js';
import {
  nextId,
  nowSeconds,
  type StripeObject,
  type StripeState,
  type StripeTwinOptions,
} from './state.js';
import { previewInvoice, updateSubscription } from './subscriptions.js';

type Context = Parameters<
  Parameters<EmulatorContext<StripeState>['app']['get']>[1]
>[0];

const SEARCH_CLAUSE = /metadata\['([^']+)'\]:'((?:[^'\\]|\\.)*)'/gu;
const EMAIL_CLAUSE = /email:'((?:[^'\\]|\\.)*)'/u;

function expandPaths(form: Record<string, FormValue>): string[] {
  const value = form.expand;
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

function queryOf(c: Context): Record<string, FormValue> {
  return parseStripeForm(new URL(c.req.url).search.slice(1));
}

function metadataOf(form: Record<string, FormValue>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(toFormRecord(form.metadata)).flatMap(([key, value]) =>
      typeof value === 'string' ? [[key, value]] : [],
    ),
  );
}

export function registerStripeRoutes(
  { app, state }: EmulatorContext<StripeState>,
  options: StripeTwinOptions,
): void {
  const guard =
    (handler: (c: Context) => Promise<Response> | Response) =>
    async (c: Context): Promise<Response> => {
      try {
        return await handler(c);
      } catch (error) {
        if (error instanceof StripeApiError) {
          return c.json(error.body, error.status);
        }
        throw error;
      }
    };
  const body = async (c: Context) => parseStripeForm(await c.req.text());

  app.post(
    '/v1/customers',
    guard(async (c) => {
      const form = await body(c);
      return c.json(
        buildCustomer(state, {
          email: asString(form.email),
          metadata: metadataOf(form),
          name: asString(form.name),
        }),
      );
    }),
  );

  app.get(
    '/v1/customers/search',
    guard((c) => {
      const query = asString(queryOf(c).query) ?? '';
      const clauses = [...query.matchAll(SEARCH_CLAUSE)].map((match) => [
        match[1],
        match[2].replaceAll("\\'", "'"),
      ]);
      const email = EMAIL_CLAUSE.exec(query)?.[1];
      const found = Object.values(state.customers).filter(
        (customer) =>
          clauses.every(
            ([key, value]) =>
              (customer.metadata as Record<string, string>)[key] === value,
          ) &&
          (email === undefined || customer.email === email),
      );
      return c.json({
        ...listOf(found, '/v1/customers/search'),
        next_page: null,
        object: 'search_result',
      });
    }),
  );

  app.get(
    '/v1/customers/:id',
    guard((c) => {
      const customer = state.customers[c.req.param('id')];
      if (!customer) {
        throw missingResource('customer', c.req.param('id'));
      }
      return c.json(customer);
    }),
  );

  app.get(
    '/v1/prices/:id',
    guard((c) => {
      const price = state.prices[c.req.param('id')];
      if (!price) {
        throw missingResource('price', c.req.param('id'));
      }
      return c.json(expand(state, price, expandPaths(queryOf(c))));
    }),
  );

  app.get(
    '/v1/promotion_codes',
    guard((c) => {
      const query = queryOf(c);
      const code = asString(query.code);
      const isActive = asString(query.active);
      const found = Object.values(state.promotionCodes).filter(
        (promotion) =>
          (code === undefined || promotion.code === code) &&
          (isActive === undefined || String(promotion.active) === isActive),
      );
      return c.json(
        listOf(
          found,
          '/v1/promotion_codes',
          Number(asString(query.limit) ?? 10),
        ),
      );
    }),
  );

  app.post(
    '/v1/checkout/sessions',
    guard(async (c) => c.json(createSession(state, await body(c)))),
  );

  app.get(
    '/v1/checkout/sessions',
    guard((c) => {
      const query = queryOf(c);
      const intent = asString(query.payment_intent);
      const found = Object.values(state.sessions).filter(
        (session) => intent === undefined || session.payment_intent === intent,
      );
      return c.json(
        listOf(
          found,
          '/v1/checkout/sessions',
          Number(asString(query.limit) ?? 10),
        ),
      );
    }),
  );

  app.get(
    '/v1/checkout/sessions/:id',
    guard((c) => {
      const session = state.sessions[c.req.param('id')];
      if (!session) {
        throw missingResource('checkout.session', c.req.param('id'));
      }
      return c.json(expand(state, session, expandPaths(queryOf(c))));
    }),
  );

  app.get(
    '/v1/subscriptions/:id',
    guard((c) => {
      const subscription = state.subscriptions[c.req.param('id')];
      if (!subscription) {
        throw missingResource('subscription', c.req.param('id'));
      }
      return c.json(expand(state, subscription, expandPaths(queryOf(c))));
    }),
  );

  app.post(
    '/v1/subscriptions/:id',
    guard(async (c) =>
      c.json(
        await updateSubscription(
          state,
          options,
          c.req.param('id'),
          await body(c),
        ),
      ),
    ),
  );

  app.post(
    '/v1/invoices/create_preview',
    guard(async (c) => c.json(previewInvoice(state, await body(c)))),
  );

  app.get(
    '/v1/invoices/:id/lines',
    guard((c) => {
      const invoice = state.invoices[c.req.param('id')];
      if (!invoice) {
        throw missingResource('invoice', c.req.param('id'));
      }
      const query = queryOf(c);
      const lines = (invoice.lines as { data: StripeObject[] }).data;
      const after = asString(query.starting_after);
      const start = after
        ? lines.findIndex((line) => line.id === after) + 1
        : 0;
      return c.json(
        listOf(
          lines.slice(start),
          `/v1/invoices/${invoice.id}/lines`,
          Number(asString(query.limit) ?? 10),
        ),
      );
    }),
  );

  app.get(
    '/v1/invoice_payments',
    guard((c) => {
      const intent = asString(toFormRecord(queryOf(c).payment).payment_intent);
      const found = state.invoicePayments
        .filter(
          (payment) => intent === undefined || payment.paymentIntent === intent,
        )
        .map((payment) => ({
          id: `inpay_${payment.invoice}`,
          invoice: payment.invoice,
          object: 'invoice_payment',
          payment: {
            payment_intent: payment.paymentIntent,
            type: 'payment_intent',
          },
          status: 'paid',
        }));
      return c.json(
        listOf(
          found,
          '/v1/invoice_payments',
          Number(asString(queryOf(c).limit) ?? 10),
        ),
      );
    }),
  );

  app.get(
    '/v1/payment_intents/:id',
    guard((c) => {
      const intent = state.paymentIntents[c.req.param('id')];
      if (!intent) {
        throw missingResource('payment_intent', c.req.param('id'));
      }
      return c.json(expand(state, intent, expandPaths(queryOf(c))));
    }),
  );

  app.get(
    '/v1/charges',
    guard((c) => {
      const query = queryOf(c);
      const since = Number(asString(toFormRecord(query.created).gte) ?? 0);
      const found = Object.values(state.charges).filter(
        (charge) => Number(charge.created) >= since,
      );
      return c.json(
        listOf(found, '/v1/charges', Number(asString(query.limit) ?? 10)),
      );
    }),
  );

  app.post(
    '/v1/billing_portal/sessions',
    guard(async (c) => {
      const form = await body(c);
      const customer = asString(form.customer) ?? '';
      if (!state.customers[customer]) {
        throw missingResource('customer', customer);
      }
      const id = nextId(state, 'portal');
      return c.json({
        created: nowSeconds(),
        customer,
        id,
        livemode: false,
        object: 'billing_portal.session',
        return_url: asString(form.return_url) ?? null,
        url: `https://billing.stripe.com/p/session/${id}`,
      });
    }),
  );

  app.get('/p/session/:id', (c) =>
    c.html(portalPage({ customer: 'customer', id: c.req.param('id') })),
  );

  app.get(
    '/c/pay/:id',
    guard((c) => {
      const session = state.sessions[c.req.param('id')];
      if (!session) {
        throw missingResource('checkout.session', c.req.param('id'));
      }
      return c.html(checkoutPage(session));
    }),
  );

  app.post(
    '/c/pay/:id/:action',
    guard(async (c) => {
      const action = c.req.param('action');
      const outcome: Record<string, CheckoutOutcome> = {
        complete: 'complete',
        decline: 'decline',
        expire: 'expire',
      };
      if (!outcome[action]) {
        throw invalidRequest(`Unknown checkout action: ${action}`);
      }
      const result = await resolveSession(
        state,
        options,
        c.req.param('id'),
        outcome[action],
      );
      if (result.redirectUrl) {
        return c.redirect(result.redirectUrl, 303);
      }
      return c.html(
        checkoutPage(state.sessions[c.req.param('id')], result.message),
        402,
      );
    }),
  );

  app.get('/__twin/events', (c) =>
    c.json({ data: state.events, deliveries: state.deliveries }),
  );
  app.post(
    '/__twin/events/:id/redeliver',
    guard(async (c) => {
      const event = state.events.find(
        (candidate) => candidate.id === c.req.param('id'),
      );
      if (!event) {
        throw missingResource('event', c.req.param('id'));
      }
      await deliverEvent(state, options, event);
      return c.json({ redelivered: event.id });
    }),
  );
}
