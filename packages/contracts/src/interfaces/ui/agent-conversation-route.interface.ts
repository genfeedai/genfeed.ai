/**
 * Which conversation surface an `/agent/*` pathname resolves to, as seen from
 * the persistent agent layout. Non-conversation routes (`/agent/journey`)
 * resolve to `null` so the layout renders the page's own content instead.
 *
 * - `assistant`: the pinned assistant that runs the other threads (`/agent`,
 *   `/agent/threads`).
 * - `thread`: one thread (`/agent/:threadId`), or a conversation that has not
 *   started yet when there is no `threadId` (`/agent/new`).
 */
export interface AgentConversationRoute {
  kind: 'assistant' | 'thread';
  threadId?: string;
}
