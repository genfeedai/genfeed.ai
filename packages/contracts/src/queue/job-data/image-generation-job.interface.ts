import type { ActivitySource, ByokProvider } from '../..';
import type { ImageGenerationBrief } from '../../api-types/contracts/generation-brief.contract';
import type { GenerationBriefPersistedEvidence } from '../../api-types/contracts/generation-brief-compiler.contract';
import type { ImageEditSize } from '../../constants';
import type {
  CreditsPricingMetadata,
  GenerationHarnessReceipt,
  ImageEditingRecipe,
  ModelBillableQuoteSnapshot,
  RoutedModelDispatch,
} from '../../interfaces';

export interface ImageGenerationQueuedBilling {
  amount?: number;
  byokProvider?: ByokProvider;
  description?: string;
  isByokBypass?: boolean;
  isPoolReleaseDeferred?: boolean;
  modelKey?: string;
  modelQuote?: ModelBillableQuoteSnapshot;
  pricingMetadata?: CreditsPricingMetadata;
  reservationId?: string;
  settlement?: 'completion';
  source?: ActivitySource;
}

export interface ImageGenerationQueuedBrand {
  description?: string | null;
  id: string;
  label?: string | null;
  organizationId?: string | null;
  primaryColor?: string | null;
  secondaryColor?: string | null;
  text?: string | null;
}

export interface ImageGenerationQueuedDocumentRef {
  ingredientId: string;
  metadataId: string;
}

export interface ImageGenerationQueuedEditing {
  height: number;
  maskUrl?: string;
  personaId?: string | null;
  recipe: ImageEditingRecipe;
  size: ImageEditSize;
  sourceIds: string[];
  sourceUrls: string[];
  width: number;
}

export interface ImageGenerationQueuedUser {
  apiKeyId?: string;
  brandId?: string;
  id: string;
  isApiKey?: boolean;
  organizationId: string;
  scopes?: string[];
  userId: string;
}

/**
 * Pure JSON-serializable execution payload for background image generation
 * jobs on `IMAGE_GENERATION_QUEUE`. Never includes raw Express requests,
 * AbortSignals, functions, or plaintext BYOK secrets.
 */
export interface ImageGenerationJobData {
  billing: ImageGenerationQueuedBilling;
  brand: ImageGenerationQueuedBrand;
  brandPromptBranding?: Record<string, unknown>;
  briefEvidence?: GenerationBriefPersistedEvidence;
  compiledDispatch?: Record<string, unknown>;
  createImageDto: Record<string, unknown>;
  editing?: ImageGenerationQueuedEditing;
  externalProvider?: string;
  generationBrief?: ImageGenerationBrief;
  generationHarness?: GenerationHarnessReceipt;
  generationSource?: string;
  height: number;
  ingredientId: string;
  metadataId: string;
  model: string;
  modelEndpoint?: string;
  modelInputSchema?: Record<string, unknown>;
  modelProvider?: string;
  modelSchemaFamily?: string;
  outputs: number;
  parentId?: string | null;
  pendingIngredientIds: string[];
  personaId?: string | null;
  preallocatedDocuments?: ImageGenerationQueuedDocumentRef[];
  promptBuilderBrand: {
    description?: string;
    label: string;
    primaryColor?: string;
    secondaryColor?: string;
    text?: string;
  };
  promptData: {
    id: string;
    original: string;
  };
  providerInput?: Record<string, unknown>;
  referenceIds: string[];
  referenceImageUrl: string | null;
  referenceImageUrls: string[];
  routedDispatch?: RoutedModelDispatch;
  routedInput?: Record<string, unknown>;
  style?: string;
  user: ImageGenerationQueuedUser;
  websocketUrl: string;
  width: number;
}
