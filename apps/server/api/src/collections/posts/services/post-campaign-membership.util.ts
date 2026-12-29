import { scopedWhere } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';

/** A post may only join a campaign of its own organization and brand. */
export const assertPostCampaignMembership = traced(
  'assertPostCampaignMembership',
  async (
    prisma: Pick<PrismaService, 'campaign'>,
    post: { brandId?: string; campaignId?: string; organizationId?: string },
  ): Promise<void> => {
    if (!post.campaignId) return;
    if (!post.organizationId)
      throw new BadRequestException(
        'Campaign membership requires an organization id.',
      );
    const campaign = await prisma.campaign.findFirst({
      select: { id: true },
      where: scopedWhere(post.organizationId, {
        ...(post.brandId ? { brandId: post.brandId } : {}),
        id: post.campaignId,
      }),
    });
    if (!campaign)
      throw new BadRequestException(
        `Campaign '${post.campaignId}' is unavailable in this organization`,
      );
  },
);
