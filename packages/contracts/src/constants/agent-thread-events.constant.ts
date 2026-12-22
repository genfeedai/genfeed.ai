/** Largest page `GET /agent/threads/:threadId/events?limit=` returns. */
export const AGENT_THREAD_EVENTS_MAX_PAGE_SIZE = 500;

/**
 * Response header of a paged thread events read: `true` when more events follow
 * the returned page, so the caller asks again after its last `sequence`.
 */
export const AGENT_THREAD_EVENTS_HAS_MORE_HEADER = 'x-has-more';
