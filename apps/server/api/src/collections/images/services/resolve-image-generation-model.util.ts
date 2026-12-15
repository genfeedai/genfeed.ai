import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import type { EditImageDto } from '@api/collections/images/dto/edit-image.dto';
import type { ImageGenerationResolvedBrand } from '@api/collections/images/services/image-generation.types';
import type { RouterService } from '@api/services/router/router.service';
import { ModelCategory } from '@genfeedai/contracts';
import { resolveDefaultImageEditModel } from '@genfeedai/contracts/constants';
import type { GenerationAutoModelChoice } from '@genfeedai/contracts/interfaces';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

export interface ResolveImageGenerationModelDependencies {
  routerService: RouterService;
  loggerService: LoggerService;
  constructorName: string;
}

export interface ResolvedImageGenerationModel {
  model: string;
  /** Why Auto picked it; absent when the request or a default named it. */
  autoModel?: GenerationAutoModelChoice;
}

export async function resolveImageGenerationModel(
  dependencies: ResolveImageGenerationModelDependencies,
  createImageDto: CreateImageDto,
  promptOriginalText: string,
  brand: ImageGenerationResolvedBrand,
  organizationSettings: { defaultImageModel?: unknown } | null,
  organizationId?: string,
  modelCategory: ModelCategory = ModelCategory.IMAGE,
): Promise<ResolvedImageGenerationModel> {
  if (modelCategory === ModelCategory.IMAGE_EDIT) {
    if (createImageDto.model) return { model: createImageDto.model };
    const resolution = await dependencies.routerService.resolveModelKey({
      category: ModelCategory.IMAGE_EDIT,
      organizationId,
    });
    return { model: resolution.key };
  }
  if (createImageDto.autoSelectModel) {
    // Auto model routing - let RouterService pick the best model
    const recommendation = await dependencies.routerService.selectModel({
      category: ModelCategory.IMAGE,
      dimensions: {
        height: createImageDto.height,
        width: createImageDto.width,
      },
      organizationId,
      outputs: createImageDto.outputs,
      prioritize: createImageDto.prioritize || 'balanced',
      prompt: promptOriginalText,
    });

    dependencies.loggerService.log('Auto model routing selected', {
      promptPreview: promptOriginalText.substring(0, 100),
      reason: recommendation.reason,
      selectedModel: recommendation.selectedModel,
      service: dependencies.constructorName,
    });

    return {
      autoModel: recommendation.autoModel,
      model: recommendation.selectedModel,
    };
  }

  // Manual selection runs through the one registry policy (#2422 Phase C):
  // each candidate is honoured only if the registry carries it as an active,
  // non-legacy row, so a request naming a retired key — or a brand still
  // pointing at one — falls through to the registry default instead of being
  // waved past a hard-coded MODEL_KEYS allowlist.
  const resolution = await dependencies.routerService.resolveModelKey({
    candidates: [
      createImageDto.model as string | undefined,
      brand.defaultImageModel as string | undefined,
      organizationSettings?.defaultImageModel as string | undefined,
    ],
    category: ModelCategory.IMAGE,
    organizationId,
  });

  if (resolution.source === 'fallback-constant') {
    dependencies.loggerService.error(
      'Image model resolved from constant fallback',
      {
        model: resolution.key,
        service: dependencies.constructorName,
      },
    );
  }

  return { model: resolution.key };
}

/** The editor an edit request that names no model runs on: the registry default, unless the request needs a control only another editor accepts. */
export const resolveImageEditDefaultModel = traced(
  'resolveImageEditDefaultModel',
  async (
    routerService: RouterService,
    dto: EditImageDto,
    organizationId: string,
  ): Promise<string> => {
    const { key } = await routerService.resolveModelKey({
      category: ModelCategory.IMAGE_EDIT,
      organizationId,
    });
    return resolveDefaultImageEditModel(key, dto);
  },
);
