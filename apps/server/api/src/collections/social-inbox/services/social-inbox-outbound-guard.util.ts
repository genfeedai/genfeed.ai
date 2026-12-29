import type {
  OutboundMessageType,
  SocialInboxScope,
} from '@api/collections/social-inbox/services/social-inbox.types';
import { assertSenderPublishesBrand } from '@api/publish-approvals/publish-approval-authorization';
import { assertYoutubeMemberApproval } from '@api/publish-approvals/youtube-member-approval';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Platform } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

export const assertOutboundSendAllowed = traced(
  'assertOutboundSendAllowed',
  async (
    prisma: PrismaService | undefined,
    send: {
      conversation: { brandId?: string | null; platform?: string | null };
      messageType: OutboundMessageType;
      scope: SocialInboxScope;
    },
  ): Promise<void> => {
    const { conversation, messageType, scope } = send;
    // Nothing goes out for a person who may not publish to the brand today.
    await assertSenderPublishesBrand(prisma, {
      actorUserId: scope.userId,
      brandId: conversation.brandId,
      organizationId: scope.organizationId,
    });
    // A YouTube comment reply goes out only on a member's own request in the
    // app. Approving a draft there is the member's yes.
    if (messageType === 'reply' && conversation.platform === Platform.YOUTUBE) {
      assertYoutubeMemberApproval('reply');
    }
  },
);
