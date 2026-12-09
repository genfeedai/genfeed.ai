import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';

export interface MemoryReferences {
  brandId?: string;
  campaignId?: string;
  sourceContentId?: string;
  sourceMessageId?: string;
}

/**
 * A memory may point at a brand, a campaign, a thread message and a piece of
 * content. Each one must belong to the organization the memory is written in,
 * so a memory of this organization never carries an id of another one. The
 * brand and the campaign are real foreign keys, the other two are provenance
 * the revisions and the derived context entries repeat.
 */
export const assertMemoryReferencesOwned = traced(
  'assertMemoryReferencesOwned',
  async (
    prisma: PrismaService,
    organizationId: string,
    references: MemoryReferences,
  ): Promise<void> => {
    const { brandId, campaignId, sourceContentId, sourceMessageId } =
      references;

    const [brand, campaign, message, content] = await Promise.all([
      brandId
        ? prisma.brand.findFirst({
            select: { id: true },
            where: { id: brandId, isDeleted: false, organizationId },
          })
        : undefined,
      campaignId
        ? prisma.agentCampaign.findFirst({
            select: { id: true },
            where: { id: campaignId, isDeleted: false, organizationId },
          })
        : undefined,
      sourceMessageId
        ? prisma.agentMessage.findFirst({
            select: { id: true },
            where: { id: sourceMessageId, isDeleted: false, organizationId },
          })
        : undefined,
      sourceContentId
        ? findContent(prisma, organizationId, sourceContentId)
        : undefined,
    ]);

    if (brandId && !brand) throw new NotFoundException('Brand', brandId);
    if (campaignId && !campaign) {
      throw new NotFoundException('Campaign', campaignId);
    }
    if (sourceMessageId && !message) {
      throw new NotFoundException('Message', sourceMessageId);
    }
    if (sourceContentId && !content) {
      throw new NotFoundException('Content', sourceContentId);
    }
  },
);

/** The content a memory is saved from: a post, an ingredient or a campaign. */
async function findContent(
  prisma: PrismaService,
  organizationId: string,
  id: string,
): Promise<boolean> {
  const [post, ingredient, campaign] = await Promise.all([
    prisma.post.findFirst({
      select: { id: true },
      where: { id, isDeleted: false, organizationId },
    }),
    prisma.ingredient.findFirst({
      select: { id: true },
      where: { id, isDeleted: false, organizationId },
    }),
    prisma.agentCampaign.findFirst({
      select: { id: true },
      where: { id, isDeleted: false, organizationId },
    }),
  ]);

  return Boolean(post || ingredient || campaign);
}
