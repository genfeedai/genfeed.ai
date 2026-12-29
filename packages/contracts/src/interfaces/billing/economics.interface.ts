/**
 * Platform-admin economics reports (superadmin only). Money is USD; credits are
 * ledger credits (1 credit = $0.01 retail). Revenue comes from
 * `billing_revenue_events` (net of tax), provider cost from the
 * `llm_vendor_costs` / `media_vendor_costs` ledgers (BYOK rows cost 0), and
 * credits from the `credit_transactions` usage rows.
 *
 * Every report covers whole UTC days from `from` to `to` inclusive.
 */

export interface IEconomicsQuery {
  from?: string;
  to?: string;
}

/** Operations whose credit spend is compared against recorded provider cost. */
export type EconomicsOperation =
  | 'agent_chat'
  | 'avatar'
  | 'image'
  | 'music'
  | 'other'
  | 'video'
  | 'voice';

export type EconomicsLedgerKey = 'credits' | 'llm' | 'media' | 'revenue';

export type EconomicsOperationStatus = 'missing' | 'tracked';

export interface IEconomicsTotals {
  /** Organizations that spent credits in the period. */
  activeOrganizations: number;
  creditsConsumed: number;
  /** Retail value of the credits consumed. */
  creditValueUsd: number;
  /**
   * Credits sold in the period: paid sales (credit packs and subscription
   * invoices, net of tax) at $0.01 a credit. Null when nothing was sold.
   */
  creditsPurchased: number | null;
  /** Cash margin: revenue minus provider cost. */
  grossMarginUsd: number;
  grossMarginPercent: number | null;
  llmCalls: number;
  llmCostUsd: number;
  mediaCostUsd: number;
  mediaGenerations: number;
  /** Organizations with a Stripe payment in the period. */
  payingOrganizations: number;
  /** Pricing margin: retail value of credits consumed minus provider cost. */
  pricingMarginUsd: number;
  pricingMarginPercent: number | null;
  providerCostUsd: number;
  revenueEvents: number;
  revenueUsd: number;
}

export interface IEconomicsDailyPoint {
  creditValueUsd: number;
  /** UTC day, `YYYY-MM-DD`. */
  date: string;
  llmCostUsd: number;
  mediaCostUsd: number;
  revenueUsd: number;
}

export interface IEconomicsOverviewReport {
  daily: IEconomicsDailyPoint[];
  from: string;
  previousFrom: string;
  previousTo: string;
  previousTotals: IEconomicsTotals;
  to: string;
  totals: IEconomicsTotals;
}

export interface IEconomicsRevenueTotals {
  averageRevenuePerEventUsd: number;
  events: number;
  payingOrganizations: number;
  /** Stripe processing fees recorded in the period, as a positive amount. */
  processingFeesUsd: number;
  /** Refunds and disputes recorded in the period, as a positive amount. */
  refundsAndDisputesUsd: number;
  /** Revenue divided by paying organizations; null without a paying one. */
  revenuePerPayingOrganizationUsd: number | null;
  revenueUsd: number;
}

export interface IEconomicsRevenueDailyPoint {
  /** Refunds and disputes, zero or negative. */
  adjustmentsUsd: number;
  creditPackUsd: number;
  date: string;
  subscriptionUsd: number;
}

export interface IEconomicsRevenueSourceRow {
  events: number;
  revenueUsd: number;
  /** `BillingRevenueSource` value. */
  source: string;
}

export interface IEconomicsRevenueOrganizationRow {
  events: number;
  id: string;
  label: string;
  revenueUsd: number;
}

export interface IEconomicsRevenueEvent {
  amountUsd: number;
  id: string;
  occurredAt: string;
  organizationId: string;
  organizationLabel: string;
  source: string;
  stripeObjectId: string;
}

export interface IEconomicsRevenueReport {
  daily: IEconomicsRevenueDailyPoint[];
  from: string;
  /** Newest events in the period, capped at `latestEventsLimit`. */
  latestEvents: IEconomicsRevenueEvent[];
  latestEventsLimit: number;
  /** When the revenue ledger recorded its first payment; null when empty. */
  ledgerStartedAt: string | null;
  /** Payments in the period in a currency other than USD (not in totals). */
  nonUsdEvents: number;
  sources: IEconomicsRevenueSourceRow[];
  to: string;
  topOrganizations: IEconomicsRevenueOrganizationRow[];
  totals: IEconomicsRevenueTotals;
}

export type EconomicsCostKind = 'llm' | 'media';

export interface IEconomicsCostTotals {
  byokCalls: number;
  /**
   * Generation cost divided by the generations we paid a known price for
   * (not BYOK, not recorded at $0). Null when there are none, so unpriced and
   * BYOK rows never pull the average toward zero.
   */
  costPerGenerationUsd: number | null;
  /** Retail value of the credits spent on generation operations (1 credit = $0.01). */
  generationCreditValueUsd: number;
  llmCalls: number;
  llmCostUsd: number;
  /**
   * Agent-chat LLM cost divided by the chat completions we paid a known price
   * for (not BYOK, not recorded at $0). Null when there are none.
   */
  llmCostPerCompletionUsd: number | null;
  /**
   * Generation credit value minus generation provider cost, per charged
   * generation. Negative when prices do not cover cost. Null without charged
   * generations. Unpriced rows carry credits but no cost, so they overstate it.
   */
  marginPerGenerationUsd: number | null;
  /** Generations that spent credits: not BYOK. */
  mediaChargedGenerations: number;
  mediaCostUsd: number;
  mediaGenerations: number;
  /** Generations with a known provider price: not BYOK, not recorded at $0. */
  mediaPricedGenerations: number;
  /** Calls that were not BYOK: LLM completions plus generations. */
  nonByokCalls: number;
  providerCostUsd: number;
  /**
   * Share of the provider cost spent on the three most expensive models, in
   * percent. Null without any provider cost.
   */
  topModelsCostSharePercent: number | null;
  /** Non-BYOK calls the ledger recorded at $0: the price was unknown. */
  unpricedCalls: number;
  /** Unpriced calls over non-BYOK calls, in percent. Null without such calls. */
  unpricedSharePercent: number | null;
}

export interface IEconomicsCostDailyPoint {
  date: string;
  llmCostUsd: number;
  mediaCostUsd: number;
}

export interface IEconomicsCostModelRow {
  averageCostUsd: number;
  byokCalls: number;
  calls: number;
  /** LLM completion tokens; 0 for media. */
  completionTokens: number;
  costUsd: number;
  kind: EconomicsCostKind;
  model: string;
  /** LLM prompt tokens; 0 for media. */
  promptTokens: number;
  provider: string;
  unpricedCalls: number;
}

export interface IEconomicsCostCategoryRow {
  /** Ingredient category of the generation, e.g. `IMAGE`. */
  category: string;
  /** Cost over priced generations; null when none were priced. */
  costPerGenerationUsd: number | null;
  costUsd: number;
  generations: number;
  /** Generations with a known provider price: not BYOK, not recorded at $0. */
  pricedGenerations: number;
}

export interface IEconomicsCostReport {
  daily: IEconomicsCostDailyPoint[];
  from: string;
  mediaCategories: IEconomicsCostCategoryRow[];
  models: IEconomicsCostModelRow[];
  to: string;
  totals: IEconomicsCostTotals;
}

export interface IEconomicsLedgerCoverage {
  byokRows: number;
  /** First and last row ever written to the ledger; null when it is empty. */
  firstRecordedAt: string | null;
  key: EconomicsLedgerKey;
  lastRecordedAt: string | null;
  /** Provider-cost rows still waiting for a settled cost. */
  pendingRows: number;
  periodRows: number;
  /** Non-BYOK provider-cost rows recorded at $0. */
  unpricedRows: number;
}

export interface IEconomicsOperationCoverage {
  /** Provider cost recorded for the operation. */
  costUsd: number;
  credits: number;
  creditValueUsd: number;
  operation: EconomicsOperation;
  pricingMarginUsd: number;
  /** `missing`: credits were spent but no provider cost was recorded. */
  status: EconomicsOperationStatus;
}

export interface IEconomicsCoverageReport {
  from: string;
  ledgers: IEconomicsLedgerCoverage[];
  operations: IEconomicsOperationCoverage[];
  to: string;
}

/**
 * Which revenue-ledger row a Stripe payment was recorded under, and what the
 * customer paid for it (tax included), so a refund or dispute can take the
 * same net share back out.
 */
export interface IStripePaymentRevenueReference {
  /** Gross charged amount in minor units, tax included. */
  grossAmountMinor: number;
  /** `billing_revenue_events.stripeObjectId`: the checkout session or invoice id. */
  revenueObjectId: string;
}

/** The Stripe processing fee on one payment, in its balance transaction's currency. */
export interface IStripeProcessingFee {
  currency: string;
  /** Minor units, always positive. */
  feeMinor: number;
}

/** Accounts covered by the platform balance report when their keys are configured. */
export const PLATFORM_BALANCE_PROVIDERS = [
  'fal',
  'twitter',
  'replicate',
  'heygen',
  'elevenlabs',
  'openrouter',
  'beatapi',
  'crun',
  'hedra',
  'leonardoai',
  'mureka',
  'twilio',
  'giphy',
  'anthropic',
  'apify',
  'argil',
  'fliq',
  'higgsfield',
  'klingai',
  'newsapi',
  'openai',
  'opuspro',
  'typesafe',
] as const;

/** A current platform account reading. Activity covers the last 30 days. */
export interface IProviderBalance {
  provider: (typeof PLATFORM_BALANCE_PROVIDERS)[number];
  name: string;
  balance: number | null;
  unit:
    | 'USD'
    | 'EUR'
    | 'GBP'
    | 'JPY'
    | 'AUD'
    | 'CAD'
    | 'BRL'
    | 'INR'
    | 'credits'
    | 'characters'
    | 'tokens'
    | null;
  status: 'ok' | 'low' | 'out-of-credit' | 'unavailable' | 'error';
  reason: string;
  checkedAt: string;
  estimatedSpendUsd: number | null;
  lastSuccessAt: string | null;
  lastRefusalAt: string | null;
  refusalSince?: string | null;
}

export interface IProviderBalanceReport {
  providers: IProviderBalance[];
}
