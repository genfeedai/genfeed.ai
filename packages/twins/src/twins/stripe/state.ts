export type StripeObject = Record<string, unknown> & { id: string };

export interface TwinPrice {
  id: string;
  productId: string;
  productName: string;
  unitAmount: number;
  currency: string;
  /** Omit for a one-time price. */
  interval?: 'month' | 'year';
  usageType?: 'licensed' | 'metered';
}

export interface TwinPromotionCode {
  id: string;
  code: string;
  percentOff: number;
  isActive: boolean;
}

export interface StripeTwinOptions {
  prices: readonly TwinPrice[];
  promotionCodes?: readonly TwinPromotionCode[];
  /** The app's real webhook route, for example `http://127.0.0.1:3010/v1/webhooks/stripe`. */
  webhookUrl: string;
  /** Signing secret shared with the app's `STRIPE_WEBHOOK_SIGNING_SECRET`. */
  webhookSecret: string;
  /** API version stamped on events. */
  apiVersion?: string;
}

export interface WebhookDelivery {
  eventId: string;
  type: string;
  status: number | null;
  error?: string;
}

export interface StripeState {
  counters: Record<string, number>;
  customers: Record<string, StripeObject>;
  products: Record<string, StripeObject>;
  prices: Record<string, StripeObject>;
  promotionCodes: Record<string, StripeObject>;
  sessions: Record<string, StripeObject>;
  /** Line items asked for at session creation. */
  sessionLines: Record<string, Array<{ priceId: string; quantity: number }>>;
  subscriptions: Record<string, StripeObject>;
  invoices: Record<string, StripeObject>;
  paymentIntents: Record<string, StripeObject>;
  setupIntents: Record<string, StripeObject>;
  paymentMethods: Record<string, StripeObject>;
  charges: Record<string, StripeObject>;
  balanceTransactions: Record<string, StripeObject>;
  /** Which payment paid which invoice, served as `invoice_payments`. */
  invoicePayments: Array<{ invoice: string; paymentIntent: string }>;
  events: StripeObject[];
  deliveries: WebhookDelivery[];
}

export function emptyState(): StripeState {
  return {
    balanceTransactions: {},
    charges: {},
    counters: {},
    customers: {},
    deliveries: [],
    events: [],
    invoicePayments: [],
    invoices: {},
    paymentIntents: {},
    paymentMethods: {},
    prices: {},
    products: {},
    promotionCodes: {},
    sessionLines: {},
    sessions: {},
    setupIntents: {},
    subscriptions: {},
  };
}

const ID_PREFIX: Record<string, string> = {
  balanceTransaction: 'txn_',
  charge: 'ch_',
  customer: 'cus_',
  event: 'evt_',
  invoice: 'in_',
  line: 'il_',
  paymentIntent: 'pi_',
  paymentMethod: 'pm_',
  portal: 'bps_',
  session: 'cs_test_',
  setupIntent: 'seti_',
  subscription: 'sub_',
  subscriptionItem: 'si_',
};

/** Deterministic ids, so a journal read back after reset matches run to run. */
export function nextId(state: StripeState, kind: string): string {
  const count = (state.counters[kind] ?? 0) + 1;
  state.counters[kind] = count;
  return `${ID_PREFIX[kind] ?? `${kind}_`}twin${String(count).padStart(6, '0')}`;
}

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
