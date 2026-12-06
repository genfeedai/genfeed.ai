import type { ScheduledConversation } from '@genfeedai/prisma';

/** What a run of the schedule last did, read from its agent-turn execution. */
export type ScheduledConversationRunStatus = 'completed' | 'failed' | 'running';

/** Every field is a plain column, so the document type is the Prisma row. */
export type ScheduledConversationDocument = ScheduledConversation;

/**
 * The list and detail read model. `lastStatus` and `nextRunAt` are derived when
 * it is read; the bound actor is never part of it.
 */
export type ScheduledConversationReadModel = Omit<
  ScheduledConversation,
  'scheduleInitiatingActor'
> & {
  lastStatus: ScheduledConversationRunStatus | null;
  nextRunAt: string | null;
};
