import { IngredientCategory } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';

const PICTURES = [IngredientCategory.IMAGE, IngredientCategory.GIF];
const VIDEOS = [IngredientCategory.VIDEO];

function withMedia(category: IngredientCategory[]): Prisma.PostWhereInput {
  return {
    ingredientLinks: {
      some: { ingredient: { category: { in: category }, isDeleted: false } },
    },
  };
}

/**
 * Narrows a public post list by the media a post carries, from its `media`
 * query value. A post with any video counts as a video, so no post is in both
 * the video and the image list. Anything unknown narrows nothing.
 */
export function publicPostMediaWhere(
  media?: string,
): Prisma.PostWhereInput | undefined {
  switch (media) {
    case 'any':
      return withMedia([...PICTURES, ...VIDEOS]);
    case 'image':
      return { ...withMedia(PICTURES), NOT: withMedia(VIDEOS) };
    case 'video':
      return withMedia(VIDEOS);
    default:
      return undefined;
  }
}
