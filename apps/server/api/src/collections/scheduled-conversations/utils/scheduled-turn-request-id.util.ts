const PREFIX = 'scheduled-conversation:';
const RUN_NOW = 'run-now:';

/** Keys a schedule's fire to one turn: a redelivered job resolves to it. */
export function toScheduledFireRequestId(
  scheduledConversationId: string,
  fireJobId: string,
): string {
  return `${PREFIX}${scheduledConversationId}:${fireJobId}`;
}

/** The turn a person starts with Run now. */
export function toRunNowRequestId(
  scheduledConversationId: string,
  runId: string,
): string {
  return `${PREFIX}${scheduledConversationId}:${RUN_NOW}${runId}`;
}

/** Whether a turn's request id is that of a schedule's own fire. */
export function isScheduledFireRequestId(clientRequestId: unknown): boolean {
  if (typeof clientRequestId !== 'string') return false;
  const [prefix, , ...rest] = clientRequestId.split(':');
  return `${prefix}:` === PREFIX && !rest.join(':').startsWith(RUN_NOW);
}
