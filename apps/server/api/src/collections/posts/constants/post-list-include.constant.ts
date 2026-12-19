import { orderedPostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import type { Prisma } from '@genfeedai/prisma';

/**
 * The Posts list shows each row's account (avatar, name, platform) and a
 * thumbnail of its first media item, so the list loads the account's display
 * fields and the first media link only, not the full media or metadata.
 */
export const POST_LIST_INCLUDE = {
  credential: {
    select: {
      externalAvatar: true,
      externalHandle: true,
      externalName: true,
      id: true,
      isConnected: true,
      label: true,
      platform: true,
    },
  },
  ingredientLinks: {
    ...orderedPostIngredientLinks({
      select: {
        brandId: true,
        category: true,
        generationSource: true,
        id: true,
        isDeleted: true,
        organizationId: true,
        // The media response projection only recognises an ingredient row by
        // its `s3Key` (or `cdnUrl`). Without it the row is served as plain
        // attributes with no delivery grant, so the list has no URL for the
        // row thumbnail. The projection nulls the key before the response
        // leaves the API.
        s3Key: true,
        status: true,
      },
    }),
    take: 1,
  },
} satisfies Prisma.PostInclude;
