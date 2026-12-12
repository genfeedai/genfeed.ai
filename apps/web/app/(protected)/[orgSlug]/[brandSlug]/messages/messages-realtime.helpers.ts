import type { SocialInboxQuery } from '@genfeedai/contracts/interfaces';
import type { SocialConversationModel } from '@genfeedai/models/social/social-conversation.model';
import type {
  MessagesRealtimeBatch,
  MessagesRealtimePlan,
} from '@/features/messages/props/messages-realtime.props';

/**
 * Whether a batch can change the unread badge. The badge counts unread
 * threads that are not archived: only a new message, a read or a status
 * change moves it. A draft approved or rejected (`message-updated`) does not.
 */
export function isUnreadAffectingBatch(batch: MessagesRealtimeBatch): boolean {
  return (
    batch.isInboxWide ||
    batch.events.some((event) => event.kind !== 'message-updated')
  );
}

/**
 * Whether the list query filters on a field that changes without a new
 * message (a status, read, review or automation change). A conversation the
 * page does not list can then enter it.
 */
function filtersOnMutableFields(query: SocialInboxQuery): boolean {
  return Boolean(
    query.status ||
      query.unread ||
      query.automationState ||
      query.assignedOwnerId ||
      query.tag ||
      typeof query.needsReview === 'boolean',
  );
}

/**
 * Decides what a batch fetches. A new message moves its thread to the top of
 * the list (and may add one), so it reloads the list; any other change to a
 * shown conversation refetches that conversation alone.
 */
export function planMessagesRealtimeRefresh(
  batch: MessagesRealtimeBatch,
  {
    query,
    selectedId,
    shownIds,
  }: {
    query: SocialInboxQuery;
    selectedId: string | null;
    shownIds: ReadonlySet<string>;
  },
): MessagesRealtimePlan {
  if (batch.isInboxWide) {
    return {
      isListReload: true,
      isThreadRefresh: selectedId !== null,
      rowIds: [],
    };
  }

  const isListReload = batch.events.some(
    (event) =>
      event.kind === 'message-created' ||
      (!shownIds.has(event.conversationId) && filtersOnMutableFields(query)),
  );
  // The transcript changes with a message; a conversation update alone
  // refetches only the open row. Alongside a list reload the thread is
  // refetched too, since the reload does not cover a pinned open row.
  const isThreadRefresh =
    selectedId !== null &&
    batch.events.some(
      (event) =>
        event.conversationId === selectedId &&
        (event.kind !== 'conversation-updated' || isListReload),
    );
  const rowIds = isListReload
    ? []
    : [
        ...new Set(
          batch.events
            .map((event) => event.conversationId)
            .filter(
              (conversationId) =>
                shownIds.has(conversationId) &&
                !(isThreadRefresh && conversationId === selectedId),
            ),
        ),
      ];

  return { isListReload, isThreadRefresh, rowIds };
}

/**
 * Whether a refetched row may replace the listed one in place: it keeps its
 * position (same latest message) and still matches every filter it matched.
 */
export function keepsListPlacement(
  query: SocialInboxQuery,
  previous: SocialConversationModel,
  next: SocialConversationModel,
): boolean {
  const isUnread = (conversation: SocialConversationModel) =>
    conversation.unreadCount > 0;
  const hasTag = (conversation: SocialConversationModel) =>
    query.tag !== undefined && conversation.tags.includes(query.tag);

  return (
    previous.latestMessageAt === next.latestMessageAt &&
    (!(query.status || query.unread) || previous.status === next.status) &&
    (!query.unread || isUnread(previous) === isUnread(next)) &&
    (typeof query.needsReview !== 'boolean' ||
      previous.needsReview === next.needsReview) &&
    (!query.automationState ||
      previous.automationState === next.automationState) &&
    (!query.assignedOwnerId ||
      previous.assignedOwnerId === next.assignedOwnerId) &&
    (!query.tag || hasTag(previous) === hasTag(next))
  );
}
