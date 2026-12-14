import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { resolveIngredientProcessingUrls } from '@api/services/media-urls/processing-media-url.util';
import { categoryToPlural, IngredientCategory } from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

export type WorkflowAssetInputType = 'audio' | 'image' | 'video';

export type WorkflowAssetInput = {
  inputKey: string;
  type: WorkflowAssetInputType;
  value: unknown;
};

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
 * Turns the values a client passes for image, video or audio workflow inputs
 * into the URLs the workflow fetches them from. A URL passes through; anything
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

  /**
   * Returns one URL per input, in input order, reading the Library once for the
   * whole list. The first invalid input in that order fails the call.
   */
  async resolveMany(
    inputs: readonly WorkflowAssetInput[],
    organizationId: string,
  ): Promise<string[]> {
    const values = inputs.map(({ value }) =>
      typeof value === 'string' ? value.trim() : '',
    );
    const ingredientIds = new Set(
      values.filter((value) => value && !URL_PATTERN.test(value)),
    );
    const ingredients = new Map(
      (
        await this.ingredientsService.findByIds(
          [...ingredientIds],
          organizationId,
        )
      ).map((ingredient) => [String(ingredient.id), ingredient]),
    );

    const categories = new Map<string, string>();
    for (const [index, { inputKey, type }] of inputs.entries()) {
      const value = values[index];
      if (!value) {
        throw new BadRequestException(
          `Input ${inputKey} needs a Library asset id or a URL`,
        );
      }
      if (URL_PATTERN.test(value)) continue;
      const ingredient = ingredients.get(value);
      if (
        !ingredient ||
        !CATEGORIES_BY_INPUT_TYPE[type].has(String(ingredient.category))
      ) {
        throw new BadRequestException(
          `Input ${inputKey} needs a ${type} from your Library: ${value} is not one`,
        );
      }
      categories.set(value, categoryToPlural(ingredient.category));
    }

    const urls = await resolveIngredientProcessingUrls(
      {
        authorizedMediaUrls: this.authorizedMediaUrls,
        configService: this.configService,
      },
      organizationId,
      categories,
    );
    return values.map((value) => urls.get(value) ?? value);
  }
}
