import type {
  ImageGenerationContext,
  ImageGenerationProviderResult,
  ImageGenerationSaveDocumentsResult,
} from '@api/collections/images/services/image-generation.types';
import type { ImagesService } from '@api/collections/images/services/images.service';
import { transitionIngredientStatus } from '@api/collections/ingredients/utils/ingredient-status-transition.util';
import { toRedactedGenerationBriefProviderData } from '@api/services/generation-brief';
import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';

/**
 * Gathers every batch output document, reusing the editing preallocation and
 * creating plus admitting the rest, so each output is funded before submit.
 */
export async function allocateBatchDocuments(
  context: ImageGenerationContext,
  preallocated: ImageGenerationSaveDocumentsResult[] | undefined,
  createAdditional: (
    context: ImageGenerationContext,
  ) => Promise<ImageGenerationSaveDocumentsResult>,
  admit: (
    context: ImageGenerationContext,
    ingredientId: ImageGenerationSaveDocumentsResult['ingredientData']['id'],
  ) => Promise<void>,
  onDocument: (document: ImageGenerationSaveDocumentsResult) => void,
): Promise<ImageGenerationSaveDocumentsResult[]> {
  const additionalDocuments: ImageGenerationSaveDocumentsResult[] = [];
  if (preallocated) {
    for (const output of preallocated.slice(1)) {
      additionalDocuments.push(output);
      onDocument(output);
    }
  }
  for (
    let index = preallocated ? context.outputs : 1;
    index < context.outputs;
    index += 1
  ) {
    const output = await createAdditional(context);
    additionalDocuments.push(output);
    onDocument(output);
    await admit(context, output.ingredientData.id);
  }
  return additionalDocuments;
}

export function requireExternalId(
  result: ImageGenerationProviderResult,
): string {
  if (result.kind !== 'external-id' || !result.externalId) {
    throw new Error('Image provider returned no external ID');
  }
  return result.externalId;
}

/** Claims a still-processing output the provider never produced and fails it. */
export async function failUnproducedBatchOutput(
  imagesService: ImagesService,
  context: ImageGenerationContext,
  ingredientId: string,
): Promise<boolean> {
  return transitionIngredientStatus(imagesService, {
    data: {
      generationError:
        'Provider completed without producing this requested output',
      isGenerationFailureConfirmed: true,
    },
    from: IngredientStatus.PROCESSING,
    id: ingredientId,
    organizationId: context.user.organizationId,
    to: IngredientStatus.FAILED,
  });
}

/** Builds the persistence payload for each additional output in a multi-output request. */
export function buildAdditionalImageDocumentParams(
  context: ImageGenerationContext,
) {
  return {
    origin: IngredientOrigin.GENERATED,
    brandId: context.brand.id,
    category: IngredientCategory.IMAGE,
    extension: MetadataExtension.JPG,
    generationPrompt:
      context.generationHarness?.enhancedPrompt ?? context.promptData.original,
    generationHarness: context.generationHarness,
    generationSeed: context.createImageDto.seed,
    ...(context.generationSource
      ? { generationSource: context.generationSource }
      : {}),
    ...(context.editing
      ? {
          providerData: { imageEdit: { ...context.editing.recipe } },
          width: context.width,
          height: context.height,
        }
      : context.briefEvidence
        ? {
            providerData: toRedactedGenerationBriefProviderData(
              context.briefEvidence,
            ),
          }
        : {}),
    model: context.model,
    negativePrompt: context.createImageDto.negativePrompt,
    organizationId: context.user.organizationId,
    parentId: context.ingredientData.parentId ?? undefined,
    personaId: context.personaId,
    promptId: context.promptData.id,
    scope: context.createImageDto.scope,
    sourceIds: context.referenceIds,
    ...(context.editing
      ? { sourceActionId: context.createImageDto.sourceActionId }
      : {}),
    status: IngredientStatus.PROCESSING,
    style: context.style,
    tagIds: context.createImageDto.tags,
  };
}
