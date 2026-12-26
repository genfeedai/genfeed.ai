import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandsService } from '@api/collections/brands/services/brands.service';
import type { buildPromptBrandingFromBrand } from '@api/collections/brands/utils/brand-context.util';
import type { BrandGenerationReference } from '@api/collections/brands/utils/brand-kit-generation-references.util';
import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import type { PromptsService } from '@api/collections/prompts/services/prompts.service';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import type { KleinGrants } from '@api/helpers/utils/credits/klein-reference.util';
import type { ImageGenerationBriefDispatch } from '@api/services/generation-brief/image-generation-brief-registry';
import type { SharedService } from '@api/shared/services/shared/shared.service';
import type { IngredientStatus, ModelProvider } from '@genfeedai/contracts';
import type { ImageGenerationBrief } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import type { GenerationBriefPersistedEvidence } from '@genfeedai/contracts/api-types/contracts/generation-brief-compiler.contract';
import type { ImageEditSize } from '@genfeedai/contracts/constants';
import type {
  GenerationHarnessReceipt,
  ImageEditingRecipe,
} from '@genfeedai/contracts/interfaces';

/** Server-owned admission result; public create requests cannot choose this operation. */
export interface ImageEditingContext {
  sourceIds: string[];
  sourceUrls: string[];
  maskUrl?: string;
  size: ImageEditSize;
  width: number;
  height: number;
  /** Character the sources belong to, when one was admitted (#6040). */
  personaId?: string | null;
  recipe: ImageEditingRecipe;
}

export type ImageGenerationProvider =
  | 'crun'
  | 'higgsfield'
  | 'klingai'
  | 'fal'
  | 'fliq'
  | 'leonardo'
  | 'replicate'
  | 'sdxl';

type ImageGenerationCompletionKind =
  | 'poll-single'
  | 'poll-multiple'
  | 'background-only'
  | 'none';

type ImageGenerationOutputStrategy = 'single' | 'sequential' | 'batch';

export type ImageGenerationResolvedBrand = NonNullable<
  Awaited<ReturnType<BrandsService['findOne']>>
>;
export type ImageGenerationResolvedPrompt = Awaited<
  ReturnType<PromptsService['create']>
>;
export type ImageGenerationSaveDocumentsResult = Awaited<
  ReturnType<SharedService['createMediaDocuments']>
>;
export type ImageGenerationSavedIngredient =
  ImageGenerationSaveDocumentsResult['ingredientData'];
export type ImageGenerationSavedMetadata =
  ImageGenerationSaveDocumentsResult['metadataData'];

/** How a settled provider output leaves PROCESSING, with the columns it writes. */
export interface ImageOutputDisposition {
  data: Record<string, unknown>;
  to: IngredientStatus;
}

export interface ImageGenerationContext {
  kleinGrants?: KleinGrants;
  routedDispatch?: import('@genfeedai/contracts/interfaces').RoutedModelDispatch;
  routedInput?: Record<string, unknown>;
  editing?: ImageEditingContext;
  generationHarness?: GenerationHarnessReceipt;
  providerInput?: Record<string, unknown>;
  brand: ImageGenerationResolvedBrand;
  brandPromptBranding: ReturnType<typeof buildPromptBrandingFromBrand>;
  briefEvidence?: GenerationBriefPersistedEvidence;
  compiledDispatch?: ImageGenerationBriefDispatch;
  createImageDto: CreateImageDto;
  generationBrief?: ImageGenerationBrief;
  generationSource?: string;
  height: number;
  ingredientData: ImageGenerationSavedIngredient;
  metadataData: ImageGenerationSavedMetadata;
  model: string;
  modelEndpoint?: string;
  modelInputSchema?: Record<string, unknown>;
  modelProvider?: ModelProvider | string;
  modelSchemaFamily?: string;
  outputs: number;
  pendingIngredientIds: string[];
  /** Character admitted for this request; every output links to it (#6040). */
  personaId?: string | null;
  promptBuilderBrand: {
    description?: string;
    label: string;
    primaryColor?: string;
    secondaryColor?: string;
    text?: string;
  };
  promptData: ImageGenerationResolvedPrompt;
  referenceIds: string[];
  referenceImageUrl: string | null;
  referenceImageUrls: string[];
  request: Request;
  style?: string;
  user: User;
  waitForCompletion: boolean;
  websocketUrl: string;
  width: number;
  abortSignal: AbortSignal;
}

export interface ImageGenerationCompletionPlan {
  generationPromise: Promise<unknown>;
  kind: 'poll-single' | 'poll-multiple' | 'background-only';
  pollIds?: string[];
}

export interface ImageGenerationProviderRequest {
  isRoutedOffer?: boolean;
  routedInput?: Record<string, unknown>;
  ingredientId?: string;
  crunProviderRequest?: import('@api/services/integrations/crun/crun-task.schema').CrunProviderRequest;
  providerInput?: Record<string, unknown>;
  /**
   * The org's own resolved BYOK key (#5294), set only when the credits
   * decision actually bypassed platform credits for this dispatch. Replicate
   * and Fal adapters must forward it as `apiKeyOverride`; providers that
   * cannot honor it always charge credits (see `resolveModelByokProvider`).
   */
  apiKeyOverride?: string;
  byokProvider?: string;
  brandPromptBranding: ImageGenerationContext['brandPromptBranding'];
  compiledDispatch?: ImageGenerationBriefDispatch;
  createImageDto: CreateImageDto;
  height: number;
  model: string;
  modelEndpoint?: string;
  modelInputSchema?: Record<string, unknown>;
  modelProvider?: ModelProvider | string;
  modelSchemaFamily?: string;
  organizationId: string;
  outputs: number;
  prompt: string;
  promptBuilderBrand: ImageGenerationContext['promptBuilderBrand'];
  promptId: string;
  referenceImageUrl: string | null;
  referenceImageUrls: string[];
  style?: string;
  width: number;
  abortSignal?: AbortSignal;
  onExternalJobCreated?: (externalId: string) => Promise<void>;
  /**
   * The provider queued the job but has not finished it. Stores a reference a
   * later cancel can use, without marking the output accepted: acceptance
   * still waits for the finished output.
   */
  onProviderJobQueued?: (externalRef: string) => Promise<void>;
  onProviderOutput?: (output: unknown) => Promise<void>;
  onProviderSubmissionStarted?: () => unknown;
}

/**
 * What the Replicate adapter reads. It carries no organization, user or credit
 * state, so a caller that funds the job another way can dispatch through it.
 */
export type ReplicateImageGenerationRequest = Pick<
  ImageGenerationProviderRequest,
  | 'abortSignal'
  | 'apiKeyOverride'
  | 'compiledDispatch'
  | 'isRoutedOffer'
  | 'model'
  | 'modelEndpoint'
  | 'onExternalJobCreated'
  | 'onProviderOutput'
  | 'onProviderSubmissionStarted'
  | 'outputs'
  | 'providerInput'
  | 'routedInput'
> & {
  /**
   * The caller stores the external id and waits for the output itself, so the
   * job is submitted without a completion webhook and returned at once.
   */
  isCompletionAwaitedByCaller?: boolean;
};

export interface WaitForReplicatePredictionOptions {
  apiKeyOverride?: string;
  onProviderOutput?: (output: unknown) => Promise<void>;
  predictionId: string;
  signal?: AbortSignal;
  timeoutMs: number;
}

export type ImageGenerationProviderResult = {
  externalId: string;
  kind: 'external-id';
  outputUrls?: string[];
  promptId?: string;
};

export interface PreparedImageGenerationProvider {
  tracksSubmissionStarted?: boolean;
  additionalActivityFailure: 'fail' | 'ignore';
  additionalFailureLabel: string;
  additionalPlaceholderFailureLabel: string;
  completionKind: ImageGenerationCompletionKind;
  failureLabel: string;
  generate(): Promise<ImageGenerationProviderResult>;
  outputStrategy: ImageGenerationOutputStrategy;
  trackAdditionalOutputsInResponse: boolean;
}

export interface ImageGenerationProviderAdapter {
  readonly provider: ImageGenerationProvider;
  prepare(
    request: ImageGenerationProviderRequest,
  ): Promise<PreparedImageGenerationProvider>;
}

export interface ResolvedImageGenerationRequest {
  /** Why Auto picked the model; absent when the request or a default named it. */
  autoModel?: GenerationHarnessReceipt['autoModel'];
  brand: ImageGenerationResolvedBrand;
  model: string;
  modelEndpoint: string;
  modelInputSchema?: Record<string, unknown>;
  modelProvider?: string;
  modelSchemaFamily?: string;
  /** The word a trained model learned its subject by; its prompts carry it. */
  modelTriggerWord?: string;
  promptOriginalText: string;
}

export interface ImageReferenceInputs {
  /** Brand references added because the caller attached none, with their roles. */
  brandReferences?: readonly BrandGenerationReference[];
  generationHarness: GenerationHarnessReceipt;
  /** The caller's references, then any brand defaults. */
  referenceIds: string[];
  referenceImageUrls: string[];
  kleinGrants?: KleinGrants;
}

export interface ImageGenerationPreparedInputs extends ImageReferenceInputs {
  /** Character admitted for this request; outputs link to it. */
  personaId: string | null;
  /** Reference images of characters granted by another organization. */
  grantedAvatarOwners: ReadonlyMap<string, string>;
}
