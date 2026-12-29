import type {
  CampaignRateLimits,
  OutreachCampaignDocument,
} from '@api/collections/outreach-campaigns/schemas/outreach-campaign.schema';
import { parseConfig } from '@api/collections/outreach-campaigns/services/outreach-campaign-document.util';
import {
  type AccountUsage,
  sumReplySlotUsage,
} from '@api/collections/outreach-campaigns/services/outreach-reply-slot.util';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/**
 * What the brand's other campaigns on the same connected account sent in their
 * current windows, also those that are paused or deleted since. A credential
 * belongs to one brand, so each brand an account is connected to has its own
 * limit.
 */
export const readOtherAccountUsage = traced(
  'readOtherAccountUsage',
  async (
    client: Prisma.TransactionClient,
    { credentialId, id, organizationId }: OutreachCampaignDocument,
    now: Date,
  ): Promise<AccountUsage> => {
    if (!credentialId) return sumReplySlotUsage([], now);
    // tenant-scope-ignore: a deleted campaign still used slots of the account; the organization filter remains mandatory
    const others = await client.outreachCampaign.findMany({
      select: { config: true },
      where: { credentialId, id: { not: id }, organizationId },
    });
    return sumReplySlotUsage(
      others.map(
        ({ config }) =>
          parseConfig(config).rateLimits as CampaignRateLimits | undefined,
      ),
      now,
    );
  },
);
