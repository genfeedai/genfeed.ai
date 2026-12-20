import { X_MENTION_EVENT_TYPE } from '@api/services/reply-bot/x-mention.constants';
import { readRecordOrNull } from '@genfeedai/utils/data/extract.util';

/** Whether a webhook body is one X Activity mention delivery. */
export function isXMentionDelivery(payload: unknown): boolean {
  const data = readRecordOrNull(readRecordOrNull(payload)?.data);
  return data?.event_type === X_MENTION_EVENT_TYPE;
}
