import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { resolveIngredientProcessingUrl } from '@api/services/media-urls/processing-media-url.util';
import { categoryToPlural, IngredientCategory } from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

export type WorkflowAssetInputType = 'audio' | 'image' | 'video';

const CATEGORIES_BY_INPUT_TYPE: Record<
  WorkflowAssetInputType,
  ReadonlySet<string>
> = {
  audio: new Set<string>([
    IngredientCategory.AUDIO,
    IngredientCategory.MUSIC,
    IngredientCategory.VOICE,
  ]),
  image: new Set<string>([
    IngredientCategory.AVATAR,
    IngredientCategory.GIF,
    IngredientCategory.IMAGE,
    IngredientCategory.IMAGE_EDIT,
  ]),
  video: new Set<string>([
    IngredientCategory.VIDEO,
    IngredientCategory.VIDEO_EDIT,
  ]),
};

const URL_PATTERN = /^https?:\/\//i;

/**
 * Turns the value a client passes for an image, video or audio workflow input
 * into the URL the workflow fetches it from. A URL passes through; anything
 * else is a Library asset id of the caller's organization.
 */
@Traced()
@Injectable()
export class WorkflowInputAssetResolverService {
  constructor(
    private readonly ingredientsService: IngredientsService,
    private readonly configService: ConfigService,
    private readonly authorizedMediaUrls: AuthorizedMediaUrlService,
  ) {}

  async resolve(
    value: unknown,
    type: WorkflowAssetInputType,
    organizationId: string,
    inputKey: string,
  ): Promise<string> {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new BadRequestException(
        `Input ${inputKey} needs a Library asset id or a URL`,
      );
    }
    const trimmed = value.trim();
    if (URL_PATTERN.test(trimmed)) return trimmed;

    const ingredient = await this.ingredientsService.findOne({
      id: trimmed,
      isDeleted: false,
      organizationId,
    });
    if (
      !ingredient ||
      !CATEGORIES_BY_INPUT_TYPE[type].has(String(ingredient.category))
    ) {
      throw new BadRequestException(
        `Input ${inputKey} needs a ${type} from your Library: ${trimmed} is not one`,
      );
    }
    return resolveIngredientProcessingUrl(
      {
        authorizedMediaUrls: this.authorizedMediaUrls,
        configService: this.configService,
      },
      organizationId,
      trimmed,
      categoryToPlural(ingredient.category),
    );
  }
}
