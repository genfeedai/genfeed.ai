import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';

const SAVED_POST_PREFIX = 'saved-post-';
const SCHEDULED_POST_PREFIX = 'scheduled-post-';

function readIdAfter(prefix: string, cardId: string): string | undefined {
  return cardId.startsWith(prefix)
    ? cardId.slice(prefix.length) || undefined
    : undefined;
}

/**
 * The post a saved draft's card is about. Saved articles and newsletters use
 * the same card, but they are not posts.
 */
export function readSavedPostId(
  action: AgentUiActionOf<'content_preview_card'>,
): string | undefined {
  return action.contentFormat === 'social_post'
    ? readIdAfter(SAVED_POST_PREFIX, action.id)
    : undefined;
}

/** The post a schedule result's card is about, when scheduling worked. */
export function readScheduledPostId(
  action: AgentUiActionOf<'schedule_post_card'>,
): string | undefined {
  return readIdAfter(SCHEDULED_POST_PREFIX, action.id);
}
