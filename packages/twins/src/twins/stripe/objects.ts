import {
  nextId,
  nowSeconds,
  type StripeObject,
  type StripeState,
  type TwinPrice,
  type TwinPromotionCode,
} from './state.js';

const MONTH_SECONDS = 30 * 24 * 60 * 60;
const YEAR_SECONDS = 365 * 24 * 60 * 60;

export function periodSeconds(price: StripeObject): number {
  const recurring = price.recurring as { interval?: string } | null;
  return recurring?.interval === 'year' ? YEAR_SECONDS : MONTH_SECONDS;
}

export function seedCatalog(
  state: StripeState,
  prices: readonly TwinPrice[],
  promotionCodes: readonly TwinPromotionCode[],
): void {
  const created = nowSeconds();
  for (const price of prices) {
    state.products[price.productId] = {
      active: true,
      created,
      description: null,
      id: price.productId,
      livemode: false,
      metadata: {},
      name: price.productName,
      object: 'product',
    };
    state.prices[price.id] = {
      active: true,
      billing_scheme: 'per_unit',
      created,
      currency: price.currency,
      id: price.id,
      livemode: false,
      metadata: {},
      nickname: null,
      object: 'price',
      product: price.productId,
      recurring: price.interval
        ? {
            interval: price.interval,
            interval_count: 1,
            usage_type: price.usageType ?? 'licensed',
          }
        : null,
      type: price.interval ? 'recurring' : 'one_time',
      unit_amount: price.unitAmount,
    };
  }
  for (const code of promotionCodes) {
    state.promotionCodes[code.id] = {
      active: code.isActive,
      code: code.code,
      coupon: {
        id: `coupon_${code.id}`,
        object: 'coupon',
        percent_off: code.percentOff,
        valid: true,
      },
      created,
      customer: null,
      id: code.id,
      livemode: false,
      metadata: {},
      object: 'promotion_code',
    };
  }
}

export function buildCustomer(
  state: StripeState,
  input: { email?: string; name?: string; metadata?: Record<string, string> },
): StripeObject {
  const customer: StripeObject = {
    created: nowSeconds(),
    default_source: null,
    deleted: false,
    email: input.email ?? null,
    id: nextId(state, 'customer'),
    invoice_settings: { default_payment_method: null },
    livemode: false,
    metadata: input.metadata ?? {},
    name: input.name ?? null,
    object: 'customer',
  };
  state.customers[customer.id] = customer;
  return customer;
}

export function buildPaymentMethod(state: StripeState): StripeObject {
  const method: StripeObject = {
    card: { brand: 'visa', exp_month: 12, exp_year: 2030, last4: '4242' },
    created: nowSeconds(),
    id: nextId(state, 'paymentMethod'),
    livemode: false,
    object: 'payment_method',
    type: 'card',
  };
  state.paymentMethods[method.id] = method;
  return method;
}

export function buildCharge(
  state: StripeState,
  input: {
    amount: number;
    currency: string;
    customer: string | null;
    paymentIntent: string;
    paymentMethod: string;
    isPaid: boolean;
    failureCode?: string;
  },
): StripeObject {
  const fee = Math.round(input.amount * 0.029) + 30;
  const transaction: StripeObject = {
    amount: input.amount,
    created: nowSeconds(),
    currency: input.currency,
    fee,
    id: nextId(state, 'balanceTransaction'),
    net: input.amount - fee,
    object: 'balance_transaction',
    type: 'charge',
  };
  if (input.isPaid) {
    state.balanceTransactions[transaction.id] = transaction;
  }
  const charge: StripeObject = {
    amount: input.amount,
    amount_captured: input.isPaid ? input.amount : 0,
    amount_refunded: 0,
    balance_transaction: input.isPaid ? transaction.id : null,
    created: nowSeconds(),
    currency: input.currency,
    customer: input.customer,
    failure_code: input.failureCode ?? null,
    id: nextId(state, 'charge'),
    livemode: false,
    object: 'charge',
    paid: input.isPaid,
    payment_intent: input.paymentIntent,
    payment_method: input.paymentMethod,
    refunded: false,
    status: input.isPaid ? 'succeeded' : 'failed',
  };
  state.charges[charge.id] = charge;
  return charge;
}

export function buildPaymentIntent(
  state: StripeState,
  input: {
    amount: number;
    currency: string;
    customer: string | null;
    metadata?: Record<string, string>;
  },
): StripeObject {
  const intent: StripeObject = {
    amount: input.amount,
    amount_received: 0,
    created: nowSeconds(),
    currency: input.currency,
    customer: input.customer,
    id: nextId(state, 'paymentIntent'),
    last_payment_error: null,
    latest_charge: null,
    livemode: false,
    metadata: input.metadata ?? {},
    object: 'payment_intent',
    payment_method: null,
    status: 'requires_payment_method',
  };
  state.paymentIntents[intent.id] = intent;
  return intent;
}

export function lineAmount(price: StripeObject, quantity: number): number {
  return Number(price.unit_amount ?? 0) * quantity;
}

export function buildInvoice(
  state: StripeState,
  input: {
    customer: string;
    subscription: string | null;
    paymentIntent: string | null;
    lines: Array<{
      amount: number;
      description: string;
      priceId: string;
      quantity: number;
      periodStart: number;
      periodEnd: number;
    }>;
    currency: string;
    billingReason: string;
    isPaid: boolean;
    id?: string;
  },
): StripeObject {
  const total = input.lines.reduce((sum, line) => sum + line.amount, 0);
  const id = input.id ?? nextId(state, 'invoice');
  const invoice: StripeObject = {
    amount_due: input.isPaid ? 0 : total,
    amount_paid: input.isPaid ? total : 0,
    billing_reason: input.billingReason,
    created: nowSeconds(),
    currency: input.currency,
    customer: input.customer,
    id,
    lines: {
      data: input.lines.map((line) => ({
        amount: line.amount,
        currency: input.currency,
        description: line.description,
        id: nextId(state, 'line'),
        object: 'line_item',
        parent: {
          subscription_item_details: { subscription: input.subscription },
          type: 'subscription_item_details',
        },
        period: { end: line.periodEnd, start: line.periodStart },
        pricing: { price_details: { price: line.priceId } },
        quantity: line.quantity,
      })),
      has_more: false,
      object: 'list',
      url: `/v1/invoices/${id}/lines`,
    },
    livemode: false,
    object: 'invoice',
    parent: input.subscription
      ? {
          subscription_details: { subscription: input.subscription },
          type: 'subscription_details',
        }
      : null,
    status: input.isPaid ? 'paid' : 'open',
    total,
  };
  state.invoices[id] = invoice;
  if (input.paymentIntent) {
    state.invoicePayments.push({
      invoice: id,
      paymentIntent: input.paymentIntent,
    });
  }
  return invoice;
}
