export type ProviderBillingUnit =
  | 'request'
  | 'output'
  | 'second'
  | 'input-second'
  | 'megapixel'
  | 'input-megapixel'
  | 'frame'
  | 'input-token'
  | 'output-token'
  | 'video-token'
  | 'input-video-token'
  | 'character'
  | 'reference';

export interface ProviderQuoteDimensions {
  requests?: number;
  duration?: number;
  width?: number;
  height?: number;
  outputs?: number;
  inputDuration?: number;
  /** Opaque SHA-256 of authorized source identity, bytes and measured usage. */
  referenceEvidenceHash?: string;
  inputMegapixels?: number;
  frames?: number;
  inputTokens?: number;
  outputTokens?: number;
  /** Native video-token quantity: width × height × (seconds × fps + extraFrames) / 1024. */
  framesPerSecond?: number;
  /** Output frames the provider bills beyond seconds × fps. */
  extraFrames?: number;
  characters?: number;
  references?: number;
  selectors?: Record<string, string | number | boolean>;
}

export interface ReviewedProviderRate {
  component: string;
  unit: ProviderBillingUnit;
  unitPriceUsd: number;
  when: Record<string, string | number | boolean>;
  isPerOutput?: boolean;
  includedUnits?: number;
  minimumUnits?: number;
  /** Bill output + max(total input video, output) seconds at this rate. */
  durationFormula?: 'output-plus-max-input-output';
  roundUnitsTo?: number;
}

export type VariantScalar = string | number | boolean;

export interface VariantFieldDerive {
  kind: 'field';
  field: string;
  valueMap: Record<string, VariantScalar>;
}

export interface VariantPresenceDerive {
  kind: 'presence';
  field: string;
  whenPresent: VariantScalar;
  whenAbsent: VariantScalar;
}

export interface VariantCompositePart {
  field: string;
  mode: 'value' | 'presence';
}

export interface VariantCompositeCase {
  when: VariantScalar[];
  selector: VariantScalar;
}

export interface VariantCompositeDerive {
  kind: 'composite';
  parts: VariantCompositePart[];
  cases: VariantCompositeCase[];
}

export interface ReplicateVariantSelector {
  criterionTitle: string;
  selectorKey: string;
  derive: VariantFieldDerive | VariantPresenceDerive | VariantCompositeDerive;
}

export interface ReviewedVariantFieldDerive extends VariantFieldDerive {
  fieldType: 'string' | 'number' | 'boolean';
  default?: VariantScalar;
}

export interface ReviewedVariantPresenceDerive extends VariantPresenceDerive {
  fieldType: 'array' | 'string';
}

export interface ReviewedVariantCompositePart extends VariantCompositePart {
  fieldType: 'array' | 'string' | 'number' | 'boolean';
  default?: VariantScalar;
}

export interface ReviewedVariantCompositeDerive {
  kind: 'composite';
  parts: ReviewedVariantCompositePart[];
  cases: VariantCompositeCase[];
}

export interface ReviewedVariantRule {
  criterionTitle: string;
  selectorKey: string;
  derive:
    | ReviewedVariantFieldDerive
    | ReviewedVariantPresenceDerive
    | ReviewedVariantCompositeDerive;
}

export type VariantEvidence =
  | { kind: 'dispatch'; input: Readonly<Record<string, unknown>> }
  | { kind: 'frozen' };

export type VariantSelectorResolution =
  | { status: 'ok'; selectors: Record<string, VariantScalar> }
  | { status: 'unresolved'; reason: string };

export interface ReviewedProviderPricing {
  version?: string;
  invariantSelectors?: string[];
  currency: string;
  sourceUrl: string;
  verifiedAt: string;
  reviewStatus: string;
  isFree?: boolean;
  rates: ReviewedProviderRate[];
  variantRules?: ReviewedVariantRule[];
}

export type ProviderCostQuote =
  | { status: 'priced'; providerCostUsd: number; credits: number }
  | { status: 'unresolved'; reason: string };

export interface ModelPricingEvidence {
  version: string;
  reviewStatus: string;
  currency: string | null;
  billingUnit: string | null;
  unitPrice: string | null;
  conditionalDimensions: Record<string, unknown>;
  mappingStatus: string;
  observedAt: string;
  source: string | null;
  sourceUrl: string | null;
  verifiedAt: string | null;
  rates: ReviewedProviderRate[] | null;
}

/** One variant whose provider price differs between two rate sets. */
export interface ModelPricingRateChange {
  /** Stable selector label, for example `duration=6 · resolution=768P`. */
  variant: string;
  component: string;
  unit: ProviderBillingUnit;
  /** Null when the variant is new. */
  oldPriceUsd: number | null;
  /** Null when the variant disappeared. */
  newPriceUsd: number | null;
  /** Included units, minimums, rounding or per-output billing changed. */
  hasTermsChange?: boolean;
}

/** Red = the model cannot be priced. Orange = a price needs an operator's review. */
export type ModelPricingAttentionLevel = 'red' | 'orange';

export type ModelPricingAttentionCode =
  | 'price_missing'
  | 'zero_credits'
  | 'unpriceable'
  | 'price_change_pending'
  | 'provider_delisted'
  | 'provider_removed'
  | 'refresh_failed'
  | 'refresh_stale';

export interface ModelPricingAttention {
  level: ModelPricingAttentionLevel;
  code: ModelPricingAttentionCode;
  reason: string;
}

export interface AdminModelPricingRow {
  id: string;
  key: string;
  provider: string;
  category: string;
  isActive: boolean;
  isFree: boolean;
  lifecycle: string;
  pricingType: string | null;
  configuredCost: number;
  configuredCostPerUnit: number | null;
  configuredMinCost: number | null;
  configuredProviderCostUsd: number | null;
  inputCostPerMillionTokens: number | null;
  outputCostPerMillionTokens: number | null;
  effectiveUnitCredits: number | null;
  /** Sell/cost ratio for this row’s billing path. */
  marginMultiplier: number | null;
  effectiveSampleCredits: number | null;
  sampleDuration: number | null;
  dimensions: Record<string, unknown>;
  reviewed: ModelPricingEvidence | null;
  pending: ModelPricingEvidence | null;
  status: 'verified' | 'discrepant' | 'unresolved';
  reasons: string[];
  /** Highest-severity attention item, or null when the model needs nothing. */
  attentionLevel: ModelPricingAttentionLevel | null;
  /** Red items first, then orange. */
  attention: ModelPricingAttention[];
  /** Variant-level difference between the reviewed and the pending provider rates. */
  pendingRateChanges: ModelPricingRateChange[];
  /** True when the pending contract holds different, parseable rates an operator can approve. */
  isRateApprovalAvailable: boolean;
  providerSyncStatus: string | null;
  providerSyncFailureCode: string | null;
  providerPricingSyncedAt: string | null;
}

/** One model touched by a "Fix pricing" run. */
export interface ModelPricingFixEntry {
  id: string;
  key: string;
}

export interface ModelPricingFixUnresolved extends ModelPricingFixEntry {
  /** Why nothing could be done automatically (needs a manual price). */
  reason: string;
}

/**
 * What a "Fix pricing" run did. Pending provider rates are approved on the
 * spot; models with no rates yet get a provider price sync queued; the rest
 * need an operator to set the price by hand.
 */
export interface ModelPricingFixResult {
  /** Pending provider rates approved, so the model now bills at them. */
  approved: ModelPricingFixEntry[];
  /** The reviewed rate sheet was re-applied, so the model prices again. */
  repaired: ModelPricingFixEntry[];
  /** No rates loaded yet: the provider price import was queued for these. */
  syncQueued: Array<ModelPricingFixEntry & { provider: string }>;
  /** The model's rates changed while fixing; run it again. */
  changed: ModelPricingFixEntry[];
  unresolved: ModelPricingFixUnresolved[];
}

export interface AdminModelPricingReport {
  id: string;
  retrievedAt: string;
  source: string;
  isConversionPolicyConfigured: boolean;
  marginMultiplierGeneration: number | null;
  rows: AdminModelPricingRow[];
}

/** What one platform model ran and cost the vendor over a period, across every organization. */
export interface AdminModelUsageRow {
  id: string;
  key: string;
  generations: number;
  vendorCostUsd: number;
}

export interface AdminModelUsageReport {
  periodDays: number;
  rows: AdminModelUsageRow[];
}

export interface ModelBillablePricingProfile {
  key: string;
  provider: string;
  isActive: boolean;
  isDeleted: boolean;
  isFree: boolean;
  pricingType: string | null;
  providerCostUsd: number | null;
  cost: number;
  costPerUnit: number | null;
  minCost: number | null;
  reviewedPricing: ReviewedProviderPricing | null;
  rateVersion: string | null;
  hasPendingRate: boolean;
  requiresReviewedRates: boolean;
  requiredSelectorKeys: string[];
  /** Trusted admission policy, frozen with the quote; never inferred at settlement. */
  requestCompletionPolicy?: 'successful-request' | 'fractional-subsidy';
}

export interface ModelBillableQuoteRequest extends ProviderQuoteDimensions {
  modelKey: string;
  provider: string;
}

/** Internal frozen provider acceptance tariff; never exposed by public serializers. */
export interface CrunProviderQuoteSnapshot {
  provider: 'crun';
  estimated: false;
  providerCreditsPerTask: string;
  quoteHash: string;
  inputHash: string;
  contractVersion: string;
  creditsPerUsd: string | null;
  acquisitionRateVersion: string | null;
  credentialSource: 'hosted' | 'byok';
  credentialId: string | null;
  credentialFingerprint: string;
}

export interface ModelBillableQuoteSnapshot {
  routedDispatch?: import('./model-provider-offer.interface').RoutedModelDispatch;
  modelKey: string;
  provider: string;
  rateVersion: string | null;
  quotedAt: string;
  marginMultiplier: number | null;
  quantities: ProviderQuoteDimensions;
  costSource:
    | 'reviewed-provider'
    | 'configured-provider'
    | 'legacy-credits'
    | 'explicit-free';
  providerCostUsd: number | null;
  credits: number;
  allocationBasis: 'request' | 'output';
  /** Reservation allocation only; never sum these positions for partial settlement. */
  allocatedCredits: number[];
  /** Internal immutable rate inputs; public quote serializers must omit these. */
  pricingProfile: ModelBillablePricingProfile;
  providerQuote?: CrunProviderQuoteSnapshot;
}

export type ModelBillableQuote =
  | { status: 'priced'; snapshot: ModelBillableQuoteSnapshot }
  | { status: 'unresolved'; reason: string };

export interface ModelBillableCompletionInput extends ProviderQuoteDimensions {
  /** Provider-reported units bound to one verified workflow prediction. */
  reportedUnits?: number;
  completedOutputs: number;
  successfulRequests: number;
}

export type ModelBillableCompletionQuote =
  | {
      status: 'priced';
      credits: number;
      billableProviderCostUsd: number | null;
    }
  | { status: 'unresolved'; reason: string };
