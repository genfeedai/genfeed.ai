import type { ReviewedProviderRate } from './model-pricing.interface';

export interface AdminModelProviderOffer {
  id: string;
  executionModelId: string;
  executionModelKey: string;
  provider: string;
  endpoint: string;
  isActive: boolean;
  isProviderActive: boolean;
  priority: number;
  hasReviewedPricing: boolean;
  isRegistrationActive: boolean;
  rates: ReviewedProviderRate[];
  sourceUrl: string | null;
  verifiedAt: string | null;
}
export interface AdminModelUsagePoint {
  date: string;
  provider: string;
  generations: number;
  vendorCostUsd: number;
}
export type ModelPriceObservationEventType =
  | 'PRICE_CHANGED'
  | 'PROMO_DETECTED'
  | 'PROMO_ENDED'
  | 'SEEDED'
  | 'VERIFIED';

export interface ModelPriceObservationPoint {
  billingUnit: string | null;
  contractVersion: string | null;
  currency: string;
  endpoint: string;
  eventType: ModelPriceObservationEventType | string;
  id: string;
  isPromotion: boolean;
  maxUnitPriceUsd: number | null;
  minUnitPriceUsd: number | null;
  observedAt: string;
  promoDiscountPct: number | null;
  promoEndsAt: string | null;
  provider: string;
  rates: ReviewedProviderRate[];
  sourceUrl: string | null;
}

/** An endpoint that can serve a public model. It never says what it charges. */
export interface PublicModelProviderOffer {
  endpoint: string;
  id: string;
  isActive: boolean;
  isPrimary: boolean;
  provider: string;
}

export interface PublicModelSampleOutput {
  category: 'IMAGE' | 'VIDEO';
  cdnUrl: string | null;
  createdAt: string;
  duration: number | null;
  height: number | null;
  id: string;
  modelKey: string;
  prompt: string | null;
  thumbnailUrl?: string | null;
  width: number | null;
}

/** What a customer pays for one unit of a model's output, for one variant. */
export interface PublicModelCreditRate {
  /** Not rounded: a job's total is rounded up once, after the quantity. */
  creditsPerUnit: number;
  /** `output`, `second`, `character` and so on. */
  unit: string;
  /** The settings this price applies to, such as `{ resolution: '1k' }`. */
  when: Record<string, string | number | boolean>;
}

export interface PublicModelDetail {
  aspectRatios: string[];
  capabilities: string[];
  category: string;
  costTier?: string;
  /** What a customer pays, per variant. Our own cost is not public. */
  creditRates: PublicModelCreditRate[];
  defaultAspectRatio?: string;
  defaultDuration?: number;
  description?: string;
  durations: number[];
  hasAudioToggle: boolean;
  hasEndFrame: boolean;
  hasResolutionOptions: boolean;
  id: string;
  isDefault: boolean;
  isHighlighted: boolean;
  key: string;
  label: string;
  maxOutputs?: number;
  maxReferences?: number;
  pricingType?: string;
  provider: string;
  providers: PublicModelProviderOffer[];
  qualityTier?: string;
  recommendedFor: string[];
  sampleOutputs?: PublicModelSampleOutput[];
  slug: string;
  speedTier?: string;
  supportsFeatures: string[];
}

export interface AdminModelDetail {
  description: string | null;
  marginMultiplier: number;
  id: string;
  label: string;
  key: string;
  category: string;
  isActive: boolean;
  pinnedProvider: string | null;
  offers: AdminModelProviderOffer[];
  candidates: AdminProviderRegistrationCandidate[];
  usage: AdminModelUsagePoint[];
  priceHistory?: ModelPriceObservationPoint[];
  periodDays: number;
}
export interface UpdateModelProviderRouting {
  label?: string;
  description?: string;
  isModelActive?: boolean;
  pinnedProvider?: string | null;
  executionModelId?: string;
  isActive?: boolean;
  priority?: number;
}
export interface RoutedModelDispatch {
  fallback?: Omit<RoutedModelDispatch, 'fallback'> & {
    rateVersion: string | null;
    providerCostUsd: number;
  };
  offerId: string;
  executionModelKey: string;
  endpoint: string;
  provider: string;
  schemaFamily: string | null;
}

export interface AdminProviderRegistrationCandidate {
  id: string;
  key: string;
  provider: string;
  label: string;
}
