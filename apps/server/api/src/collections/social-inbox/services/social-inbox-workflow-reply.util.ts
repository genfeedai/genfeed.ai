import type { SameAccountWhere } from '@api/collections/credentials/utils/same-account.util';
import type { SocialConversationDocument } from '@api/collections/social-inbox/schemas/social-inbox.schema';
import type {
  SocialWorkflowReplyInput,
  SocialWorkflowReplyReason,
} from '@api/collections/social-inbox/services/social-inbox.types';
import { scopedWhere } from '@api/index';
import { Platform } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';

/** Automated reply rows that already answer a commenter (failed ones do not). */
const ANSWERING_REPLY_STATUSES = ['approved', 'draft', 'pending', 'sent'];

/** Why a workflow reply is kept as a draft instead of sent, if it is. */
export function readWorkflowDraftReason(
  conversation: SocialConversationDocument,
  input: SocialWorkflowReplyInput,
): SocialWorkflowReplyReason | undefined {
  if (!input.isAutoSendEnabled) return 'auto_send_off';
  if (conversation.platform === Platform.YOUTUBE && !input.hasMemberConsent)
    return 'youtube_needs_member_version';
  return undefined;
}

/**
 * Workflow replies that answer this commenter on this post, in any of their
 * conversations there, also those from before the account was reconnected.
 * Without both a commenter and a post to scope by, only
 * this thread counts. The caller applies the tenant scope with `scopedWhere`.
 */
export function buildAnsweredCommenterFilter(
  conversation: SocialConversationDocument,
  accountWhere: SameAccountWhere | { credentialId: null },
): Prisma.SocialMessageWhereInput {
  const commenterThreads: Prisma.SocialMessageWhereInput =
    conversation.participantExternalId && conversation.sourceContentId
      ? {
          conversation: scopedWhere(conversation.organizationId, {
            ...accountWhere,
            participantExternalId: conversation.participantExternalId,
            platform: conversation.platform,
            sourceContentId: conversation.sourceContentId,
          }),
        }
      : { conversationId: conversation.id };

  return {
    ...commenterThreads,
    direction: 'outbound',
    messageType: 'reply',
    status: { in: ANSWERING_REPLY_STATUSES },
    workflowRunId: { not: null },
  };
}
