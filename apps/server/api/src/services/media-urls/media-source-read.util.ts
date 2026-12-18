import { MEDIA_DELIVERY_SOURCE_SELECT } from '@api/services/media-urls/media-delivery-policy.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { INSTAGRAM_COVER_IMAGE_SETTING_KEY } from '@genfeedai/contracts/api-types/contracts/instagram-publishing.contract';
import type { MediaDeliverySource } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { ForbiddenException } from '@nestjs/common';

const SOURCE_BATCH_SIZE = 500;

type MediaSourceClient = Pick<PrismaService, 'ingredient' | 'post'>;

/** Live assets only: what generation, execution and new posts may use. */
export function readLiveSources(
  prisma: MediaSourceClient,
  organizationId: string,
  ingredientIds: readonly string[],
): Promise<MediaDeliverySource[]> {
  return findSources(prisma, organizationId, ingredientIds, {
    isDeleted: false,
  });
}

/**
 * Live assets, plus deleted ones that a live post of the organization still
 * uses and whose file is still stored. Only for showing and publishing posts.
 */
export function readPostMediaSources(
  prisma: MediaSourceClient,
  organizationId: string,
  ingredientIds: readonly string[],
): Promise<MediaDeliverySource[]> {
  return findSources(prisma, organizationId, ingredientIds, {
    OR: [
      { isDeleted: false },
      {
        postLinks: {
          some: { organizationId, post: { isDeleted: false } },
        },
        storagePurgedAt: null,
      },
    ],
  });
}

/** A cover image is named in the post's settings, not linked to the post. */
export const readDeletedCoverSources = traced(
  'readDeletedCoverSources',
  async (
    prisma: MediaSourceClient,
    organizationId: string,
    ingredientIds: readonly string[],
  ): Promise<MediaDeliverySource[]> => {
    const named = await Promise.all(
      ingredientIds.map((id) =>
        prisma.post.findFirst({
          select: { id: true },
          where: {
            isDeleted: false,
            organizationId,
            targetSettings: {
              equals: id,
              path: [INSTAGRAM_COVER_IMAGE_SETTING_KEY],
            },
          },
        }),
      ),
    );
    return findSources(
      prisma,
      organizationId,
      ingredientIds.filter((_id, index) => named[index]),
      { storagePurgedAt: null },
    );
  },
);

async function findSources(
  prisma: MediaSourceClient,
  organizationId: string,
  ingredientIds: readonly string[],
  where: Prisma.IngredientWhereInput,
): Promise<MediaDeliverySource[]> {
  if (!organizationId)
    throw new ForbiddenException('An organization is required');
  const sources: MediaDeliverySource[] = [];
  const ids = [...new Set(ingredientIds)];
  for (let index = 0; index < ids.length; index += SOURCE_BATCH_SIZE) {
    sources.push(
      // tenant-scope-ignore: filtered by organizationId below; each caller states which deleted assets it may read
      ...(await prisma.ingredient.findMany({
        select: MEDIA_DELIVERY_SOURCE_SELECT,
        where: {
          ...where,
          id: { in: ids.slice(index, index + SOURCE_BATCH_SIZE) },
          organizationId,
        },
      })),
    );
  }
  return sources;
}
