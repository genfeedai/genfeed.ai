import { WorkflowExecutionTrigger } from '@genfeedai/contracts';

/**
 * A run a schedule or an event started leaves its workflow on, whatever its
 * outcome: only an active workflow answers the next one.
 */
export function isKeptActiveBy(trigger: unknown): boolean {
  return (
    trigger === WorkflowExecutionTrigger.SCHEDULED ||
    trigger === WorkflowExecutionTrigger.EVENT
  );
}
