import type { ReplyBotConfigDocument } from '@api/collections/reply-bot-configs/schemas/reply-bot-config.schema';
import type { ReplyBotSender } from '@api/services/reply-bot/bot-action-executor.service';
import { requireRelationId } from '@api/shared/utils/relation-id/relation-id.util';

export function requireBotOwnerUserId(
  botConfig: ReplyBotConfigDocument,
  botConfigId: string,
): string {
  return requireRelationId(
    botConfig.userId,
    'userId',
    `Reply bot config ${botConfigId}`,
  );
}

/** Replies and messages go out for the person the run acts for. */
export function toReplyBotSender(request: {
  brandId: ReplyBotSender['brandId'];
  organizationId: string;
  userId: string;
}): ReplyBotSender {
  return {
    actorUserId: request.userId,
    brandId: request.brandId,
    organizationId: request.organizationId,
  };
}
