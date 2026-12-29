import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { buildPromptBrandingFromBrand } from '@api/collections/brands/utils/brand-context.util';
import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import type {
  ImageEditingContext,
  ImageGenerationContext,
  ImageGenerationResolvedBrand,
  ImageGenerationResolvedPrompt,
  ImageGenerationSavedIngredient,
  ImageGenerationSavedMetadata,
} from '@api/collections/images/services/image-generation.types';
import { imageGenerationPromptSettings } from '@api/collections/images/services/image-generation-prompt-settings.util';
import type { ImagesService } from '@api/collections/images/services/images.service';
import { PromptEntity } from '@api/collections/prompts/entities/prompt.entity';
import type { PromptsService } from '@api/collections/prompts/services/prompts.service';
import {
  canonicalPromptSlotColumns,
  promptRenderRecord,
  promptSlotColumns,
} from '@api/collections/prompts/utils/prompt-slots.util';
import type { GenerationPlaceholderScope } from '@api/common/interfaces/generation-placeholder-lifecycle.interface';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { toRedactedGenerationBriefProviderData } from '@api/services/generation-brief';
import type { ImageGenerationBriefDispatch } from '@api/services/generation-brief/image-generation-brief-registry';
import { buildFlux3ImageInput } from '@api/services/prompt-builder/builders/replicate/flux-3-image.builder';
import { buildIdeogramImageEditInput } from '@api/services/prompt-builder/builders/replicate/ideogram-image-edit.builder';
import type { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { alignVocabularyWithSubmission } from '@api/services/prompt-enhancement/production-vocabulary.util';
import type { SharedService } from '@api/shared/services/shared/shared.service';
import {
  IngredientCategory,
  IngredientOrigin,
  MetadataExtension,
  ModelCategory,
  PromptCategory,
  PromptStatus,
} from '@genfeedai/contracts';
import type { GenerationBriefPersistedEvidence } from '@genfeedai/contracts/api-types/contracts/generation-brief-compiler.contract';
import { isFlux3ImageModel } from '@genfeedai/contracts/constants';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';

export interface ImageGenerationPersistenceParams {
  editing?: ImageEditingContext;
  brand: ImageGenerationResolvedBrand;
  brandPromptBranding: ReturnType<typeof buildPromptBrandingFromBrand>;
  briefEvidence?: GenerationBriefPersistedEvidence;
  compiledDispatch?: ImageGenerationBriefDispatch;
  createImageDto: CreateImageDto;
  generationSource: string;
  generationHarness: GenerationHarnessReceipt;
  height: number;
  model: string;
  modelInputSchema?: Record<string, unknown>;
  /** A trained model's trigger word; the provider prompt must contain it. */
  modelTriggerWord?: string;
  promptBuilderBrand: ImageGenerationContext['promptBuilderBrand'];
  promptOriginalText: string;
  /** Character admitted for this request; the output links to it. */
  personaId?: string | null;
  /** Admitted shared characters' reference ids, by owning organization. */
  grantedAvatarOwners?: ReadonlyMap<string, string>;
  referenceIds: string[];
  referenceImageUrls: string[];
  placeholderScope?: GenerationPlaceholderScope;
  style?: string;
  user: User;
  width: number;
}
export interface ImageGenerationPersistenceResult {
  ingredientData: ImageGenerationSavedIngredient;
  metadataData: ImageGenerationSavedMetadata;
  promptData: ImageGenerationResolvedPrompt;
  providerInput?: Record<string, unknown>;
}
export interface ImageGenerationPersistenceDependencies {
  promptsService: PromptsService;
  promptBuilderService: PromptBuilderService;
  sharedService: SharedService;
  imagesService: ImagesService;
}
/**
 * A trained model draws its subject only when the prompt names the word it
 * learned the subject by, so the provider prompt gets it when it lacks it.
 */
function withTriggerWord(prompt: string, triggerWord?: string): string {
  const word = triggerWord?.trim();
  if (!word) return prompt;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const isNamed = new RegExp(
    `(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`,
    'iu',
  ).test(prompt);
  return isNamed ? prompt : `${word} ${prompt}`;
}

async function resolveGenerationPrompt(
  promptsService: PromptsService,
  user: User,
  createImageDto: CreateImageDto,
  model: string,
  promptOriginalText: string,
  style?: string,
): Promise<ImageGenerationResolvedPrompt> {
  const submittedPromptId = isEntityId(createImageDto.promptId)
    ? createImageDto.promptId
    : undefined;
  const submittedPrompt = submittedPromptId
    ? await promptsService.findOne({
        id: submittedPromptId,
        isDeleted: false,
        organizationId: user.organizationId,
        userId: user.userId ?? user.id,
      })
    : null;
  const isReviewedPrompt =
    submittedPrompt?.status === PromptStatus.GENERATED &&
    !submittedPrompt.isSkipEnhancement &&
    submittedPrompt.enhanced === promptOriginalText;
  return isReviewedPrompt
    ? submittedPrompt
    : submittedPrompt
      ? await promptsService.patch(submittedPrompt.id, {
          model,
          status: PromptStatus.PROCESSING,
        })
      : await promptsService.create(
          new PromptEntity({
            brandId: isEntityId(createImageDto.brandId)
              ? createImageDto.brandId
              : user.brandId,
            category: PromptCategory.MODELS_PROMPT_IMAGE,
            model,
            organizationId: user.organizationId,
            original: promptOriginalText,
            status: PromptStatus.PROCESSING,
            userId: user.userId ?? user.id,
            ...promptSlotColumns({
              ...createImageDto,
              style: style ?? createImageDto.style,
            }),
          }),
        );
}

function buildLegacyImagePromptInput(
  params: ImageGenerationPersistenceParams,
): Parameters<PromptBuilderService['buildPrompt']>[1] {
  const {
    createImageDto,
    promptBuilderBrand,
    brandPromptBranding,
    height,
    modelInputSchema,
    model,
    generationHarness,
    referenceImageUrls,
    style,
    width,
  } = params;
  return {
    ...imageGenerationPromptSettings(
      model,
      { ...createImageDto, height, width },
      modelInputSchema,
    ),
    action: createImageDto.action,
    blacklist: createImageDto.blacklist,
    brand: promptBuilderBrand,
    branding: brandPromptBranding,
    brandingMode: createImageDto.brandingMode,
    camera: createImageDto.camera,
    // With a layer, code sets the headline: a named font makes the model draw text.
    fontFamily: generationHarness.brandLayer
      ? undefined
      : createImageDto.fontFamily,
    isBrandingEnabled: createImageDto.isBrandingEnabled,
    lens: createImageDto.lens,
    lighting: createImageDto.lighting,
    modelCategory: ModelCategory.IMAGE,
    mood: createImageDto.mood,
    prompt: generationHarness.enhancedPrompt,
    promptTemplate: createImageDto.promptTemplate,
    references: referenceImageUrls,
    scene: createImageDto.scene,
    seed: createImageDto.seed,
    style: style || createImageDto.style,
    subject: createImageDto.subject,
    tags: createImageDto.tags?.map((tag) => tag.toString()) || [],
    useTemplate: createImageDto.useTemplate,
  };
}
/**
 * A reference can be an Ingredient or a brand-kit Asset (logo, banner, kit
 * reference), but `sources` links Ingredients only. Connecting an Asset id
 * makes Prisma reject the whole create, so lineage keeps just the ids that
 * are Ingredients of the organization or admitted shared characters.
 */
async function resolveLineageSourceIds(
  params: ImageGenerationPersistenceParams,
  imagesService: ImagesService,
): Promise<string[]> {
  if (params.editing || params.referenceIds.length === 0) {
    return params.referenceIds;
  }
  const granted = params.grantedAvatarOwners;
  const candidateIds = params.referenceIds.filter((id) => !granted?.has(id));
  const ingredients =
    candidateIds.length > 0
      ? await imagesService.findByIds(candidateIds, params.user.organizationId)
      : [];
  const found = new Set(ingredients.map((ingredient) => String(ingredient.id)));
  return params.referenceIds.filter((id) => granted?.has(id) || found.has(id));
}

export async function persistImageDocuments(
  params: ImageGenerationPersistenceParams,
  dependencies: ImageGenerationPersistenceDependencies,
): Promise<ImageGenerationPersistenceResult> {
  const {
    brand,
    briefEvidence,
    compiledDispatch,
    createImageDto,
    generationSource,
    generationHarness,
    height,
    model,
    promptOriginalText,
    user,
    referenceImageUrls,
    placeholderScope,
    style,
    width,
  } = params;
  const editing = params.editing;
  const sourceIds = await resolveLineageSourceIds(
    params,
    dependencies.imagesService,
  );

  const promptData = await resolveGenerationPrompt(
    dependencies.promptsService,
    user,
    createImageDto,
    model,
    promptOriginalText,
    style,
  );

  let providerInput: Record<string, unknown> | undefined =
    editing && isFlux3ImageModel(model)
      ? buildFlux3ImageInput(
          generationHarness.enhancedPrompt,
          referenceImageUrls,
          createImageDto.resolution ?? '1k',
          createImageDto.aspectRatio ?? 'auto',
        )
      : editing
        ? buildIdeogramImageEditInput(
            generationHarness.enhancedPrompt,
            editing,
            createImageDto.outputs ?? 1,
            createImageDto.seed,
          )
        : undefined;
  let imageTemplateUsed: string | undefined;
  let imageTemplateVersion: number | undefined;
  if (!compiledDispatch && !editing) {
    const builtPrompt = await dependencies.promptBuilderService.buildPrompt(
      model,
      buildLegacyImagePromptInput(params),
      user.organizationId,
    );
    providerInput = builtPrompt.input;
    imageTemplateUsed = builtPrompt.templateUsed;
    imageTemplateVersion = builtPrompt.templateVersion;
  }

  const compiledPrompt = compiledDispatch?.prompt ?? providerInput?.prompt;
  if (
    generationHarness.status === 'applied' &&
    typeof compiledPrompt === 'string'
  ) {
    generationHarness.enhancedPrompt = compiledPrompt;
  }
  if (providerInput) {
    generationHarness.enhancedPrompt = withTriggerWord(
      generationHarness.enhancedPrompt,
      params.modelTriggerWord,
    );
    providerInput.prompt = generationHarness.enhancedPrompt;
  }
  alignVocabularyWithSubmission(generationHarness);

  // Keep the text the model was sent next to the slots it was rendered from,
  // syncing enhanced + user-locked canonical slots onto the Prompt row (#12590).
  await dependencies.promptsService.patch(promptData.id, {
    ...canonicalPromptSlotColumns(
      generationHarness.structuredPrompt,
      generationHarness.slotProvenance,
    ),
    ...promptRenderRecord(generationHarness.enhancedPrompt),
  });

  const { metadataData, ingredientData } =
    await dependencies.sharedService.createMediaDocuments(user, {
      origin: IngredientOrigin.GENERATED,
      brandId: brand.id,
      category: IngredientCategory.IMAGE,
      extension: MetadataExtension.JPEG,
      generationPrompt: generationHarness.enhancedPrompt,
      generationHarness,
      generationSeed: createImageDto.seed,
      generationSource,
      groupId: placeholderScope?.groupId,
      groupIndex: placeholderScope?.groupIndex,
      height,
      isDefault: createImageDto.isDefault,
      model,
      negativePrompt: createImageDto.negativePrompt,
      organizationId: user.organizationId,
      parentId: isEntityId(createImageDto.parentId)
        ? createImageDto.parentId
        : undefined,
      promptId: promptData.id,
      promptTemplate: imageTemplateUsed,
      providerData: editing
        ? { imageEdit: { ...editing.recipe } }
        : briefEvidence
          ? toRedactedGenerationBriefProviderData(briefEvidence)
          : {},
      scope: createImageDto.scope,
      sourceActionId: createImageDto.sourceActionId,
      sourceIds,
      style,
      tagIds: createImageDto.tags,
      templateVersion: imageTemplateVersion,
      width,
    });

  const personaId = params.personaId ?? null;
  await dependencies.imagesService.patch(ingredientData.id, {
    promptId: promptData.id,
    ...(personaId ? { personaId } : {}),
  });

  return { ingredientData, metadataData, promptData, providerInput };
}
