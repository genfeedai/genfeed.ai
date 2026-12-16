import type { PostDocument } from '@api/collections/posts/post.schema';
import { IngredientCategory } from '@genfeedai/contracts';
import type { ChannelTargetValidationResult } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import type { ChannelRepurposeMedia } from '@genfeedai/contracts/api-types/contracts/channel-repurpose.contract';

type SourceIngredientRef = string | { category?: string; id?: string };

export type ChannelMediaItem = ChannelRepurposeMedia & { id: string };

/**
 * Channel media semantics of publishable ingredient categories. Categories
 * outside this map (audio, voice, text sources) never travel to a channel
 * target, so they are excluded from both validation and passthrough.
 */
const CHANNEL_MEDIA_BY_INGREDIENT_CATEGORY: Partial<
  Record<
    IngredientCategory,
    { isAnimated?: boolean; kind: ChannelRepurposeMedia['kind'] }
  >
> = {
  [IngredientCategory.AVATAR]: { kind: 'image' },
  [IngredientCategory.GIF]: { isAnimated: true, kind: 'image' },
  [IngredientCategory.IMAGE]: { kind: 'image' },
  [IngredientCategory.IMAGE_EDIT]: { kind: 'image' },
  [IngredientCategory.VIDEO]: { kind: 'video' },
  [IngredientCategory.VIDEO_EDIT]: { kind: 'video' },
};

/** The media of a post that a channel target can carry, in post order. */
export function toChannelMedia(source: PostDocument): ChannelMediaItem[] {
  const ingredients = (source.ingredients ??
    []) as unknown as SourceIngredientRef[];

  return ingredients.flatMap((ingredient) => {
    if (typeof ingredient === 'string' || !ingredient.id) {
      return [];
    }

    const category = Object.values(IngredientCategory).find(
      (candidate) => candidate === ingredient.category,
    );
    const mediaKind = category
      ? CHANNEL_MEDIA_BY_INGREDIENT_CATEGORY[category]
      : undefined;

    return mediaKind ? [{ id: ingredient.id, ...mediaKind }] : [];
  });
}

/** Every validation message a draft stores, errors first. */
export function channelValidationIssues(
  validation: ChannelTargetValidationResult,
): string[] {
  return [...validation.errors, ...validation.warnings].map(
    (issue) => issue.message,
  );
}
