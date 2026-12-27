import { createHash } from 'node:crypto';
import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import { MAX_CAMPAIGN_RECIPIENTS } from '@api/collections/social-inbox/dto/social-reply-campaign.dto';
import {
  getAvailability,
  readAvailability,
} from '@api/collections/social-inbox/services/social-inbox.helpers';
import type { SocialInboxScope } from '@api/collections/social-inbox/services/social-inbox.types';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { ReplyAudienceChoice } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

export type AudienceScope = SocialInboxScope & { allowedBrandIds?: string[] };

const fields = {
  id: true,
  brandId: true,
  platform: true,
  conversationType: true,
  externalParentId: true,
  participantExternalId: true,
  credentialId: true,
  lastInboundAt: true,
  availability: true,
} satisfies Prisma.SocialConversationSelect;

function eligible(
  row: Prisma.SocialConversationGetPayload<{ select: typeof fields }>,
  type: ReplyAudienceChoice['messageType'],
) {
  // Stored restrictions still apply, but they cannot enable an unsupported
  // operation or supply a missing provider identifier.
  const available = readAvailability(row);
  const supported = getAvailability(row);
  if (type === 'dm') {
    return (
      available.canSendDm &&
      supported.canSendDm &&
      (row.platform !== 'facebook' || Boolean(row.credentialId))
    );
  }
  // An automated tick cannot provide individual YouTube member approval.
  return (
    row.platform !== 'youtube' &&
    available.canPostReply &&
    supported.canPostReply &&
    (row.platform !== 'linkedin' ||
      row.externalParentId?.startsWith('urn:li:comment:'))
  );
}

// Both callers use a repeatable-read snapshot. Keep only the first 500 ids,
// but fingerprint every match, including changes below the cutoff.
export const resolveAudience = traced(
  'resolveAudience',
  async (
    tx: Prisma.TransactionClient,
    scope: AudienceScope,
    { platform, messageType }: ReplyAudienceChoice,
  ) => {
    assertPlatformAvailable(platform);
    const { organizationId, brandId, allowedBrandIds, userId } = scope;
    const digest = createHash('sha256').update(
      JSON.stringify([organizationId, userId, brandId, platform, messageType]),
    );
    const ids: string[] = [];
    let total = 0;
    const where = scopedWhere(organizationId, {
      brand: { is: scopedWhere(organizationId) },
      brandId:
        brandId ?? (allowedBrandIds ? { in: allowedBrandIds } : { not: null }),
      isInboxVisible: true,
      platform,
      status: 'open',
    });
    const batchSize = 1000;
    for (let skip = 0; ; skip += batchSize) {
      const rows = await tx.socialConversation.findMany({
        where,
        select: fields,
        orderBy: [
          { latestMessageAt: { sort: 'desc', nulls: 'last' } },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        skip,
        take: batchSize,
      });
      for (const row of rows) {
        if (!eligible(row, messageType)) continue;
        digest.update(
          JSON.stringify([
            row.id,
            row.brandId,
            row.participantExternalId,
            row.externalParentId,
            row.credentialId,
          ]),
        );
        total++;
        if (ids.length < MAX_CAMPAIGN_RECIPIENTS) ids.push(row.id);
      }
      if (rows.length < batchSize) break;
    }
    return {
      ids,
      preview: {
        audienceToken: digest.digest('hex'),
        count: ids.length,
        total,
      },
    };
  },
);
