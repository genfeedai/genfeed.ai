/**
 * Whether a turn's request id is that of a schedule's own fire:
 * `scheduled-conversation:<schedule>:<job>`, and not the `:run-now:` a person
 * starts. `ScheduledConversationRunnerService` writes both.
 */
export function isScheduledFireRequestId(clientRequestId: unknown): boolean {
  if (typeof clientRequestId !== 'string') return false;
  const [prefix, , kind] = clientRequestId.split(':');
  return prefix === 'scheduled-conversation' && kind !== 'run-now';
}
