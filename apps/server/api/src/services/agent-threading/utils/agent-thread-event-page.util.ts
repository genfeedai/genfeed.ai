import type { AgentThreadEventDocument } from '@api/services/agent-threading/schemas/agent-thread-event.schema';
import {
  AGENT_THREAD_EVENTS_HAS_MORE_HEADER,
  AGENT_THREAD_EVENTS_MAX_PAGE_SIZE,
} from '@genfeedai/contracts/constants/agent-thread-events.constant';
import type { Response } from 'express';

/**
 * Paging is opt-in: a caller that sends no `limit` does not read the has-more
 * header, so it keeps receiving the whole log. A requested page is never larger
 * than the maximum; anything that is not a positive number means the maximum.
 */
export function resolveEventPageSize(limit?: string): number | undefined {
  if (limit === undefined) {
    return undefined;
  }
  const requested = Number.parseInt(limit, 10);
  return requested > 0
    ? Math.min(requested, AGENT_THREAD_EVENTS_MAX_PAGE_SIZE)
    : AGENT_THREAD_EVENTS_MAX_PAGE_SIZE;
}

/**
 * The response body for one read of the log. A paged read is given one event
 * beyond `pageSize`, which only says whether another page follows.
 */
export function toThreadEventPage(
  threadId: string,
  events: AgentThreadEventDocument[],
  pageSize: number | undefined,
  response: Response,
) {
  if (pageSize !== undefined) {
    response.setHeader(
      AGENT_THREAD_EVENTS_HAS_MORE_HEADER,
      String(events.length > pageSize),
    );
  }

  return events.slice(0, pageSize).map((event) => ({
    commandId: event.commandId,
    eventId: event.eventId,
    metadata: event.metadata ?? {},
    occurredAt: event.occurredAt ?? null,
    payload: event.payload ?? {},
    runId: event.runId ?? null,
    sequence: event.sequence,
    threadId,
    type: event.type,
    userId: event.userId ?? null,
  }));
}
