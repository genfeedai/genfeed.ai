import type {
  CreatePostGroupParams,
  SchedulerTx,
} from '@api/collections/post-groups/services/post-group.types';
import { mediaKindForIngredientCategory } from '@api/collections/posts/services/channel-target-schedule-validation.util';
import { attachableMediaWhere } from '@api/collections/posts/services/post-ingredient-links.util';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';

type ReleaseMedia = CreatePostGroupParams['input']['media'];

/**
 * The Library assets a release names; one it may not use is refused. `edited`
 * is the release being rewritten: it may keep media deleted since.
 */
export const readReleaseMedia = traced(
  'readReleaseMedia',
  async (
    tx: Pick<SchedulerTx, 'ingredient'>,
    organizationId: string,
    media: NonNullable<ReleaseMedia>,
    edited?: { groupId: string },
  ): Promise<{ category: string; id: string }[]> => {
    const ingredientIds = media.map((item) => item.assetId);
    // tenant-scope-ignore: filtered by organizationId below; only the edited release may keep media deleted from the Library since
    const ingredients = await tx.ingredient.findMany({
      select: { category: true, id: true },
      where: {
        ...attachableMediaWhere(organizationId, edited),
        id: { in: ingredientIds },
        organizationId,
      },
    });
    // A release names its media by id; one that is not this organization's is
    // refused here, before any target links it.
    const owned = new Set(ingredients.map((ingredient) => ingredient.id));
    const foreign = ingredientIds.find((id) => !owned.has(id));
    if (foreign !== undefined) {
      throw new BadRequestException(
        `Media ${foreign} not found or does not belong to your organization`,
      );
    }
    return ingredients;
  },
);

/**
 * The input with the kind of every media item set. A caller may leave it out:
 * the Library asset says whether it is a picture or a video. Channel rules
 * count only media with a kind, so a missing one read as no media (#11425).
 */
export const withMediaKinds = traced(
  'withMediaKinds',
  async <T extends { media?: ReleaseMedia }>(
    tx: Pick<SchedulerTx, 'ingredient'>,
    organizationId: string,
    input: T,
    edited?: { groupId: string },
  ): Promise<T> => {
    if (!input.media?.some((item) => !item.kind)) return input;
    const ingredients = await readReleaseMedia(
      tx,
      organizationId,
      input.media,
      edited,
    );
    const categories = new Map(
      ingredients.map(({ category, id }) => [id, category]),
    );
    return {
      ...input,
      media: input.media.map((item) => {
        const kind =
          item.kind ||
          mediaKindForIngredientCategory(categories.get(item.assetId));
        return kind ? { ...item, kind } : item;
      }),
    };
  },
);
