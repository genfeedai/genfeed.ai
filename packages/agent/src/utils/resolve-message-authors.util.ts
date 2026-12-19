import type {
  AgentMessageAuthor,
  AgentMessageAuthors,
} from '@genfeedai/agent/models/agent-message-authors.model';
import type { TimelineEntry } from '@genfeedai/agent/utils/derive-timeline';

/**
 * Which user turns name their author. A thread only one member writes in names
 * no one; once it is shared or a second member writes, the first of each
 * member's consecutive turns does.
 */
export function resolveMessageAuthors(
  timeline: readonly TimelineEntry[],
  authors: AgentMessageAuthors | null,
): ReadonlyMap<string, AgentMessageAuthor> {
  const named = new Map<string, AgentMessageAuthor>();
  if (!authors) {
    return named;
  }
  const turns = timeline.flatMap((entry) =>
    entry.kind === 'user-message' ? [entry.message] : [],
  );
  const authorIds = new Set(
    turns.flatMap((message) => (message.userId ? [message.userId] : [])),
  );
  if (!authors.isShared && authorIds.size < 2) {
    return named;
  }
  let previousAuthorId: string | undefined;
  for (const message of turns) {
    const author =
      message.userId && message.userId !== previousAuthorId
        ? authors.authorOf(message.userId)
        : undefined;
    if (author) {
      named.set(message.id, author);
    }
    previousAuthorId = message.userId;
  }
  return named;
}
