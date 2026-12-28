import type { SeedanceVideoReferenceEvidence } from '@api/collections/videos/services/seedance-reference-evidence.util';
import type { RequestWithSelectedModel } from '@api/helpers/guards/models/request-with-selected-model.interface';
export type PromptInput = Record<string, unknown> & {
  prompt?: string;
  resolution?: string;
};

/**
 * Parameters passed to the single provider-dispatch helper. The same shape is
 * reused for the first output and every additional output, so provider routing
 * lives in exactly one place.
 */
export interface PreparedFalVideoDispatch {
  endpoint: string;
  input: Record<string, unknown>;
}

/**
 * What the Replicate adapter reads. It carries no organization, user or credit
 * state, so a caller that funds the job another way can dispatch through it.
 */
export type ReplicateVideoGenerationParams = Pick<
  DispatchVideoGenerationParams,
  | 'apiKeyOverride'
  | 'model'
  | 'modelEndpoint'
  | 'modelInputSchema'
  | 'onProviderSubmissionStarted'
  | 'promptParams'
> & {
  /** The workflow step the completion webhook names. */
  workflowContinuationId?: string;
  /** The caller waits for the output itself, so no completion webhook is set. */
  isCompletionAwaitedByCaller?: boolean;
};

export interface DispatchVideoGenerationParams {
  isRoutedOffer?: boolean;
  abortSignal?: AbortSignal;
  preparedFalDispatch?: PreparedFalVideoDispatch;
  onProviderSubmissionStarted?: () => unknown;
  /**
   * The provider queued the job but has not finished it. Stores a reference a
   * later cancel can use, without marking the output accepted.
   */
  onProviderJobQueued?: (externalRef: string) => Promise<void>;
  /**
   * Stable identity of this logical generation. A provider that supports
   * idempotent submission reuses it, so retrying the same generation cannot
   * start a second paid job.
   */
  idempotencyKey?: string;
  duration?: number;
  height: number;
  imageUrl?: string;
  /**
   * The org's own resolved BYOK key (#5294), set only when the credits
   * decision actually bypassed platform credits for this dispatch. Replicate
   * and Fal adapters must forward it as `apiKeyOverride`; providers that
   * cannot honor it always charge credits (see `resolveModelByokProvider`).
   */
  apiKeyOverride?: string;
  byokProvider?: string;
  model: string;
  modelEndpoint?: string;
  modelInputSchema?: Record<string, unknown>;
  modelProvider?: ModelProvider | string;
  modelSchemaFamily?: string;
  organizationId?: string;
  prompt: string;
  promptParams: Record<string, unknown>;
  width: number;
  /** The workflow step waiting for this video; a completion webhook names it. */
  workflowContinuationId?: string;
}

type VideoGenerationProvider =
  | 'beatapi'
  | 'fliq'
  | 'fal'
  | 'heygen'
  | 'higgsfield'
  | 'klingai'
  | 'replicate'
  | 'voyager';

export interface VideoGenerationProviderResult {
  completion: 'polling' | 'remote-output';
  externalId: string | null;
  provider: VideoGenerationProvider;
  /** Actual provider output evidence; never copied from request dimensions. */
  completionQuantities?: Pick<
    ProviderQuoteDimensions,
    'width' | 'height' | 'duration'
  >;
}

export interface VideoGenerationProviderAdapter {
  readonly provider: VideoGenerationProvider;
  generate(
    params: DispatchVideoGenerationParams,
  ): Promise<VideoGenerationProviderResult>;
  supports(model: string, provider?: ModelProvider | string): boolean;
}

export interface CreateVideoPlaceholderActivityParams {
  brandId: string;
  ingredientId: string;
  model: string;
  organizationId: string;
  userId: string;
}

type VideoGenerationResolvedBrand = NonNullable<
  Awaited<ReturnType<BrandsService['findOne']>>
>;
type VideoGenerationResolvedPrompt = Awaited<
  ReturnType<PromptsService['create']>
>;
export type VideoGenerationSaveDocumentsResult = Awaited<
  ReturnType<SharedService['createMediaDocuments']>
>;

export interface ResolvedVideoGenerationRequest {
  hasNativeSound?: boolean;
  /** Why Auto picked the model; absent when the request or a default named it. */
  autoModel?: GenerationHarnessReceipt['autoModel'];
  sourceVideo?: import('@genfeedai/contracts/api-types/contracts/generation-brief.contract').SourceVideoEdit;
  audioReferenceUrls?: ReadonlyMap<string, string>;
  brand: VideoGenerationResolvedBrand;
  createVideoDto: CreateVideoDto;
  model: string;
  modelEndpoint?: string;
  modelInputSchema?: Record<string, unknown>;
  modelProvider?: ModelProvider | string;
  modelSchemaFamily?: string;
  /** Reference images of characters granted by another organization (#6037). */
  grantedAvatarOwners?: ReadonlyMap<string, string>;
  /** Character admitted for this request; the output links to it (#6040). */
  personaId?: string | null;
  referenceIds: string[];
  request: RequestWithSelectedModel<Request>;
  user: User;
}

export interface VideoGenerationContext extends ResolvedVideoGenerationRequest {
  nativeVideoReferences?: readonly SeedanceVideoReferenceEvidence[];
  /** Stored duration of every reference video in the dispatch, in seconds. */
  referenceVideoSeconds?: number;
  preparedFalDispatch?: PreparedFalVideoDispatch;
  generationHarness?: GenerationHarnessReceipt;
  abortSignal: AbortSignal;
  briefEvidence?: VideoGenerationBriefPersistedEvidence;
  compiledDispatch?: Record<string, unknown>;
  generationBrief?: VideoGenerationBrief;
  generationSource?: string;
  height: number;
  ingredientData: VideoGenerationSaveDocumentsResult['ingredientData'];
  /** Every output was refused or failed for certain: none can still finish. */
  isFailureConfirmed?: boolean;
  metadataData: VideoGenerationSaveDocumentsResult['metadataData'];
  pendingIngredientIds: string[];
  promptData: VideoGenerationResolvedPrompt;
  promptInput: PromptInput;
  promptParams: Record<string, unknown>;
  referenceImageUrls: string[];
  width: number;
}

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandsService } from '@api/collections/brands/services/brands.service';
import type { PromptsService } from '@api/collections/prompts/services/prompts.service';
import type { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import type { SharedService } from '@api/shared/services/shared/shared.service';
import type { ModelProvider } from '@genfeedai/contracts';
import type { VideoGenerationBrief } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import type { VideoGenerationBriefPersistedEvidence } from '@genfeedai/contracts/api-types/contracts/video-generation-brief-compiler.contract';
import type {
  GenerationHarnessReceipt,
  ProviderQuoteDimensions,
} from '@genfeedai/contracts/interfaces';
