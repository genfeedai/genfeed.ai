import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { GenerationBillingRequest } from '@api/collections/credits/services/generation-billing.service';
import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import type {
  ImageGenerationContext,
  ImageGenerationResolvedBrand,
  ImageGenerationResolvedPrompt,
  ImageGenerationSavedIngredient,
  ImageGenerationSavedMetadata,
} from '@api/collections/images/services/image-generation.types';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import type { DeferredCreditsRequest } from '@api/helpers/utils/credits/generation-credit-cost.util';
import type { ByokService } from '@api/services/byok/byok.service';
import { resolveModelByokProvider } from '@api/services/byok/byok-provider-map.util';
import type {
  ImageGenerationJobData,
  ImageGenerationQueuedDocumentRef,
} from '@genfeedai/contracts/queue';
import { traced } from '@libs/tracing/traced';

function sanitizeJobIdSegment(value: string): string {
  const sanitized = value.replace(/[^a-zA-Z0-9_-]/g, '_');
  return sanitized.length > 0 ? sanitized : 'unknown';
}

/**
 * Deterministic, colon-free BullMQ v5 job id for a background image generation
 * job keyed by its primary ingredient id.
 */
export function buildImageGenerationJobId(ingredientId: string): string {
  return `image-gen-${sanitizeJobIdSegment(ingredientId)}`;
}

function toJsonValue<T>(value: T): T {
  if (value === undefined) {
    return undefined as T;
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Projects an in-request {@link ImageGenerationContext} into a strictly
 * JSON-serializable BullMQ job payload. Strips the Express request,
 * AbortSignal, class instances, functions, and any plaintext BYOK API keys.
 */
export function serializeImageGenerationJobData(
  context: ImageGenerationContext,
  preallocatedDocuments?: ReadonlyArray<{
    ingredientData: { id: string };
    metadataData: { id: string };
  }>,
  externalProvider?: string,
): ImageGenerationJobData {
  const creditsConfig = (
    context.request as unknown as DeferredCreditsRequest &
      GenerationBillingRequest
  )?.creditsConfig;

  const billing: ImageGenerationJobData['billing'] = {
    ...(creditsConfig?.amount !== undefined
      ? { amount: creditsConfig.amount }
      : {}),
    ...(creditsConfig?.provider
      ? { byokProvider: creditsConfig.provider }
      : {}),
    ...(creditsConfig?.description !== undefined
      ? { description: creditsConfig.description }
      : {}),
    ...(creditsConfig?.isByokBypass !== undefined
      ? { isByokBypass: creditsConfig.isByokBypass }
      : {}),
    ...(creditsConfig?.isPoolReleaseDeferred !== undefined
      ? { isPoolReleaseDeferred: creditsConfig.isPoolReleaseDeferred }
      : {}),
    ...(creditsConfig?.modelKey !== undefined
      ? { modelKey: creditsConfig.modelKey }
      : {}),
    ...(creditsConfig?.modelQuote !== undefined
      ? { modelQuote: toJsonValue(creditsConfig.modelQuote) }
      : {}),
    ...(creditsConfig?.pricingMetadata !== undefined
      ? { pricingMetadata: toJsonValue(creditsConfig.pricingMetadata) }
      : {}),
    ...(creditsConfig?.reservationId !== undefined
      ? { reservationId: creditsConfig.reservationId }
      : {}),
    ...(creditsConfig?.settlement !== undefined
      ? { settlement: creditsConfig.settlement }
      : {}),
    ...(creditsConfig?.source !== undefined
      ? { source: creditsConfig.source }
      : {}),
  };

  const preallocated: ImageGenerationQueuedDocumentRef[] | undefined =
    preallocatedDocuments && preallocatedDocuments.length > 0
      ? preallocatedDocuments.map(({ ingredientData, metadataData }) => ({
          ingredientId: String(ingredientData.id),
          metadataId: String(metadataData.id),
        }))
      : undefined;

  return {
    billing,
    brand: {
      description: context.brand.description ?? null,
      id: String(context.brand.id),
      label: context.brand.label ?? null,
      organizationId: context.brand.organizationId ?? null,
      primaryColor: context.brand.primaryColor ?? null,
      secondaryColor: context.brand.secondaryColor ?? null,
      text: context.brand.text ?? null,
    },
    ...(context.brandPromptBranding
      ? {
          brandPromptBranding: toJsonValue(
            context.brandPromptBranding as unknown as Record<string, unknown>,
          ),
        }
      : {}),
    ...(context.briefEvidence
      ? { briefEvidence: toJsonValue(context.briefEvidence) }
      : {}),
    ...(context.compiledDispatch
      ? {
          compiledDispatch: toJsonValue(
            context.compiledDispatch as unknown as Record<string, unknown>,
          ),
        }
      : {}),
    createImageDto: toJsonValue(
      context.createImageDto as unknown as Record<string, unknown>,
    ),
    ...(context.editing ? { editing: toJsonValue(context.editing) } : {}),
    ...(externalProvider ? { externalProvider } : {}),
    ...(context.generationBrief
      ? { generationBrief: toJsonValue(context.generationBrief) }
      : {}),
    ...(context.generationHarness
      ? { generationHarness: toJsonValue(context.generationHarness) }
      : {}),
    ...(context.generationSource
      ? { generationSource: context.generationSource }
      : {}),
    height: context.height,
    ingredientId: String(context.ingredientData.id),
    metadataId: String(context.metadataData.id),
    model: context.model,
    ...(context.modelEndpoint ? { modelEndpoint: context.modelEndpoint } : {}),
    ...(context.modelInputSchema
      ? { modelInputSchema: toJsonValue(context.modelInputSchema) }
      : {}),
    ...(context.modelProvider
      ? { modelProvider: String(context.modelProvider) }
      : {}),
    ...(context.modelSchemaFamily
      ? { modelSchemaFamily: context.modelSchemaFamily }
      : {}),
    outputs: context.outputs,
    parentId: context.ingredientData.parentId ?? null,
    pendingIngredientIds: [...context.pendingIngredientIds],
    ...(context.personaId !== undefined
      ? { personaId: context.personaId }
      : {}),
    ...(preallocated ? { preallocatedDocuments: preallocated } : {}),
    promptBuilderBrand: toJsonValue(context.promptBuilderBrand),
    promptData: {
      id: String(context.promptData.id),
      original: context.promptData.original,
    },
    ...(context.providerInput
      ? { providerInput: toJsonValue(context.providerInput) }
      : {}),
    referenceIds: [...context.referenceIds],
    referenceImageUrl: context.referenceImageUrl,
    referenceImageUrls: [...context.referenceImageUrls],
    ...(context.routedDispatch
      ? { routedDispatch: toJsonValue(context.routedDispatch) }
      : {}),
    ...(context.routedInput
      ? { routedInput: toJsonValue(context.routedInput) }
      : {}),
    ...(context.style ? { style: context.style } : {}),
    user: {
      ...(context.user.apiKeyId ? { apiKeyId: context.user.apiKeyId } : {}),
      ...(context.user.brandId ? { brandId: context.user.brandId } : {}),
      id: context.user.id,
      ...(context.user.isApiKey !== undefined
        ? { isApiKey: context.user.isApiKey }
        : {}),
      organizationId: context.user.organizationId,
      ...(context.user.scopes ? { scopes: [...context.user.scopes] } : {}),
      userId: context.user.userId,
    },
    websocketUrl: context.websocketUrl,
    width: context.width,
  };
}

/**
 * Rebuilds an {@link ImageGenerationContext} inside the workers runtime from a
 * deserialized BullMQ {@link ImageGenerationJobData} payload.
 */
export function hydrateImageGenerationContext(
  jobData: ImageGenerationJobData,
): ImageGenerationContext {
  const user = {
    ...jobData.user,
  } as unknown as AuthenticatedUser;

  const billingRequest: GenerationBillingRequest & DeferredCreditsRequest = {
    creditsConfig: {
      ...(jobData.billing.amount !== undefined
        ? { amount: jobData.billing.amount }
        : {}),
      description: jobData.billing.description ?? 'Image generation',
      ...(jobData.billing.isByokBypass !== undefined
        ? { isByokBypass: jobData.billing.isByokBypass }
        : {}),
      ...(jobData.billing.isPoolReleaseDeferred !== undefined
        ? { isPoolReleaseDeferred: jobData.billing.isPoolReleaseDeferred }
        : {}),
      ...(jobData.billing.modelKey !== undefined
        ? { modelKey: jobData.billing.modelKey }
        : {}),
      ...(jobData.billing.modelQuote !== undefined
        ? { modelQuote: jobData.billing.modelQuote }
        : {}),
      ...(jobData.billing.pricingMetadata !== undefined
        ? { pricingMetadata: jobData.billing.pricingMetadata }
        : {}),
      ...(jobData.billing.byokProvider !== undefined
        ? { provider: jobData.billing.byokProvider }
        : {}),
      ...(jobData.billing.reservationId !== undefined
        ? { reservationId: jobData.billing.reservationId }
        : {}),
      ...(jobData.billing.settlement !== undefined
        ? { settlement: jobData.billing.settlement }
        : {}),
      ...(jobData.billing.source !== undefined
        ? { source: jobData.billing.source }
        : {}),
    },
    user,
  };

  return {
    abortSignal: new AbortController().signal,
    brand: { ...jobData.brand } as unknown as ImageGenerationResolvedBrand,
    brandPromptBranding: (jobData.brandPromptBranding ??
      undefined) as unknown as ImageGenerationContext['brandPromptBranding'],
    briefEvidence: jobData.briefEvidence,
    compiledDispatch:
      jobData.compiledDispatch as ImageGenerationContext['compiledDispatch'],
    createImageDto: { ...jobData.createImageDto } as unknown as CreateImageDto,
    editing: jobData.editing,
    generationBrief: jobData.generationBrief,
    generationHarness: jobData.generationHarness,
    generationSource: jobData.generationSource,
    height: jobData.height,
    ingredientData: {
      id: jobData.ingredientId,
      parentId: jobData.parentId ?? null,
      toString: () => jobData.ingredientId,
    } as unknown as ImageGenerationSavedIngredient,
    metadataData: {
      id: jobData.metadataId,
    } as unknown as ImageGenerationSavedMetadata,
    model: jobData.model,
    modelEndpoint: jobData.modelEndpoint,
    modelInputSchema: jobData.modelInputSchema,
    modelProvider: jobData.modelProvider,
    modelSchemaFamily: jobData.modelSchemaFamily,
    outputs: jobData.outputs,
    pendingIngredientIds: [...jobData.pendingIngredientIds],
    personaId: jobData.personaId,
    promptBuilderBrand: jobData.promptBuilderBrand,
    promptData: {
      ...jobData.promptData,
    } as unknown as ImageGenerationResolvedPrompt,
    providerInput: jobData.providerInput,
    referenceIds: [...jobData.referenceIds],
    referenceImageUrl: jobData.referenceImageUrl,
    referenceImageUrls: [...jobData.referenceImageUrls],
    request: billingRequest as unknown as RequestWithContext,
    routedDispatch: jobData.routedDispatch,
    routedInput: jobData.routedInput,
    style: jobData.style,
    user,
    waitForCompletion: false,
    websocketUrl: jobData.websocketUrl,
    width: jobData.width,
  };
}

export type QueuedByokResolution =
  | { apiKeyOverride: string | undefined; ok: true }
  | { ok: false; reason: string };

/**
 * Re-resolves an organization's BYOK key at worker execution time so plaintext
 * provider keys are never persisted in Redis job payloads. Fails closed when a
 * BYOK-bypassed job can no longer read its key (never falls back to platform).
 */
export const resolveQueuedByokKey = traced(
  'resolveQueuedByokKey',
  async (
    byokService: Pick<ByokService, 'lookupApiKey'> | undefined,
    jobData: ImageGenerationJobData,
  ): Promise<QueuedByokResolution> => {
    if (!jobData.billing.isByokBypass) {
      return { apiKeyOverride: undefined, ok: true };
    }

    const provider =
      jobData.billing.byokProvider ??
      resolveModelByokProvider(jobData.model, jobData.modelProvider);
    if (!byokService || !provider) {
      return {
        ok: false,
        reason:
          'The BYOK key that started this generation is no longer available',
      };
    }

    const credential = await byokService.lookupApiKey(
      jobData.user.organizationId,
      provider,
    );
    if (!credential?.apiKey) {
      return {
        ok: false,
        reason:
          'The BYOK key that started this generation is no longer available',
      };
    }

    return { apiKeyOverride: credential.apiKey, ok: true };
  },
);
