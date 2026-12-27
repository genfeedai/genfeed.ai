import type { SocialConversationDocument } from '@api/collections/social-inbox/schemas/social-inbox.schema';
import { releaseSyncedCopy } from '@api/collections/social-inbox/services/comments/upsert-comment';
import {
  buildActionProvenance,
  requireOutboundString,
  type SocialInboxOutboundWorkflowState,
  toOutboundScope,
  toSocialActionInput,
} from '@api/collections/social-inbox/services/social-inbox-action-state.util';
import { scopedWhere } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { ConflictException } from '@nestjs/common';

/** Turns the reserved message into the sent one, with the id the platform gave. */
export const markOutboundMessageSent = traced(
  'markOutboundMessageSent',
  async (
    prisma: Pick<PrismaService, '$transaction'>,
    state: SocialInboxOutboundWorkflowState,
    conversation: SocialConversationDocument,
    now: Date,
  ): Promise<void> => {
    await prisma.$transaction(async (tx) => {
      // A sync can read the reply back before this runs and take its id.
      if (state.externalMessageId && conversation.brandId) {
        await releaseSyncedCopy(
          tx,
          {
            brandId: conversation.brandId,
            externalMessageId: state.externalMessageId,
            organizationId: state.organizationId,
            platform: conversation.platform,
          },
          requireOutboundString(state.outboundMessageId, 'outboundMessageId'),
        );
      }
      const finalized = await tx.socialMessage.updateMany({
        data: {
          actionProvenance: buildActionProvenance({
            action: state.action,
            conversation,
            input: toSocialActionInput(state),
            scope: toOutboundScope(state),
            status: 'sent',
          }) as Prisma.InputJsonValue,
          externalMessageId: state.externalMessageId,
          ...(state.externalParentMessageId === undefined
            ? {}
            : { externalParentMessageId: state.externalParentMessageId }),
          failureReason: null,
          publishedAt: now,
          sourceUrl: state.externalUrl,
          status: 'sent',
        },
        where: scopedWhere(state.organizationId, {
          conversationId: conversation.id,
          id: state.outboundMessageId,
          status: 'pending',
        }),
      });

      if (finalized.count !== 1) {
        throw new ConflictException('Social action reservation was lost');
      }
    });
  },
);
