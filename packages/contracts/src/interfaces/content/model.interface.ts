import type { CrunInputControls } from '@genfeedai/contracts/interfaces/content/crun-contract.interface';
import type {
  CostTier,
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
  PricingType,
  QualityTier,
  SpeedTier,
} from '../..';
import type { IBaseEntity } from '../index';

/** Whether an operator approved a model for the catalog (`Model.reviewStatus`). */
export type ModelReviewStatus = 'approved' | 'legacy' | 'pending' | 'rejected';

/** Whether an imported provider contract maps onto a supported schema (`ModelProviderContract.mappingStatus`). */
export type ModelProviderContractMappingStatus = 'quarantined' | 'supported';

/** Operator review of an imported provider contract (`ModelProviderContract.reviewStatus`). */
export type ModelProviderContractReviewStatus =
  | 'approved'
  | 'pending'
  | 'quarantined'
  | 'rejected';

/** Freshness of a model's provider contract sync (`Model.providerSyncStatus`). */
export type ModelProviderSyncStatus =
  /** The provider's public price page is gone but its API still serves the model. */
  | 'delisted'
  | 'failed'
  | 'fresh'
  | 'quarantined'
  /** The provider's API says the model no longer exists. */
  | 'removed'
  | 'review_required';

export interface IModel extends IBaseEntity {
  aliases?: string[];
  label: string;
  key: string;
  category: ModelCategory;
  provider: ModelProvider;
  cost: number;
  /** Server-validated positive, complete and fresh conditional tariff terms. */
  hasReviewedPricing?: boolean;
  isActive: boolean;
  isDefault: boolean;
  lifecycle: ModelLifecycle;
  description?: string;
  isHighlighted?: boolean;
  trigger?: string;
  capabilities?: string[];
  inputControls?: CrunInputControls;
  costTier?: CostTier;
  recommendedFor?: string[];
  speedTier?: SpeedTier;
  qualityTier?: QualityTier;
  supportsFeatures?: string[];
  minDimensions?: { width: number; height: number };
  maxDimensions?: { width: number; height: number };
  pricingType?: PricingType | 'conditional';
  costPerUnit?: number;
  minCost?: number;
  providerCostUsd?: number;
  providerConfig?: Record<string, unknown>;
  reviewedProviderContractVersion?: string;
  pendingProviderContractVersion?: string;
  providerSchemaFamily?: string;
  providerSyncStatus?: ModelProviderSyncStatus;
  providerSchemaSyncedAt?: Date;
  providerPricingSyncedAt?: Date;
  providerSyncFailedAt?: Date;
  /** Vendor USD per million tokens, for text models billed per token. */
  inputCostPerMillionTokens?: number | null;
  outputCostPerMillionTokens?: number | null;

  // Output capability fields (from DB)
  aspectRatios?: string[];
  defaultAspectRatio?: string;
  maxOutputs?: number;
  maxReferences?: number;
  maxVideoReferences?: number;
  isBatchSupported?: boolean;
  /** Cheaper siblings a video draft runs on, tried in order. */
  draftModelKeys?: string[];
  durations?: number[];
  /** Lengths the provider runs per resolution (lowercase keys), from its reviewed rates. */
  durationsByResolution?: Record<string, number[]>;
  defaultDuration?: number;
  /** Resolution choices from the provider schema or an operator; a code table wins for curated models. */
  resolutions?: string[];
  defaultResolution?: string | null;
  hasEndFrame?: boolean;
  hasInterpolation?: boolean;
  hasNativeExtend?: boolean;
  hasSpeech?: boolean;
  hasVideoReferences?: boolean;
  hasAudioToggle?: boolean;
  hasAudioReferences?: boolean;
  maxAudioReferences?: number;
  hasResolutionOptions?: boolean;
  isImagenModel?: boolean;
  isReferencesMandatory?: boolean;
  usesOrientation?: boolean;
  hasDurationEditing?: boolean;

  // Lifecycle fields
  predecessorOf?: string;

  // Provider auto-discovery fields (issue #93)
  organizationId?: string;
  parentModelId?: string;
  trainingId?: string;
  isPublic?: boolean;
  isLegacy?: boolean;
  isFree?: boolean;
  isDiscovered?: boolean;
  discoveredAt?: Date;
  lastSyncedAt?: Date;
  margin?: number;
  rejectionReason?: string;
  reviewedAt?: Date;
  reviewedBy?: string;
  reviewStatus?: ModelReviewStatus;
  /**
   * Confidence the typed decision had in `category` itself, taken at
   * discovery time (#4869). Absent on seeded rows, on deterministic keyword
   * answers, in shadow mode, and whenever a sub-threshold provider answer
   * named a different category than the one kept — the number always
   * describes the category beside it. A low value is why a draft needs an
   * operator.
   */
  categoryConfidence?: number;
}

export interface IModelProviderContractSnapshot {
  billingUnit?: string;
  conditionalDimensions: Record<string, unknown>;
  currency?: string;
  discoveredAt: Date | string;
  inputSchema: Record<string, unknown>;
  lastSeenAt: Date | string;
  mappingStatus: string;
  outputSchema: Record<string, unknown>;
  pricingType?: string;
  reviewStatus: string;
  schemaFamily?: string;
  unitPrice?: string;
  unsupportedReason?: string;
  version: string;
}

export interface IModelProviderContracts {
  endpoint: string;
  pending: IModelProviderContractSnapshot | null;
  provider: string;
  reviewed: IModelProviderContractSnapshot | null;
}
