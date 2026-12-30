/**
 * What the API answers to a new agent turn. The turn is only queued: its reply
 * is written to the thread later, by the run `executionId` names.
 */
export interface AgentTurnAcknowledgement {
  brandId?: string;
  clientRequestId: string;
  contextId: string;
  contextVersion: number;
  queuedAt: string;
  executionId: string;
  status: 'queued';
  threadId: string;
}
