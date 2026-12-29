import {
  AGENT_THREAD_EVENTS_HAS_MORE_HEADER,
  AGENT_THREAD_EVENTS_MAX_PAGE_SIZE,
} from '@genfeedai/contracts/constants/agent-thread-events.constant';

/** One bounded page of the thread event log, after the given sequence. */
export function threadEventsUrl(
  apiBase: string,
  threadId: string,
  afterSequence: number,
): string {
  return `${apiBase}/agent/threads/${threadId}/events?afterSequence=${afterSequence}&limit=${AGENT_THREAD_EVENTS_MAX_PAGE_SIZE}`;
}

/** True while more events are already stored, so the reader must not wait. */
export function hasUnreadThreadEvents(
  response: Response,
  events: readonly unknown[],
): boolean {
  return (
    events.length > 0 &&
    response.headers.get(AGENT_THREAD_EVENTS_HAS_MORE_HEADER) === 'true'
  );
}
