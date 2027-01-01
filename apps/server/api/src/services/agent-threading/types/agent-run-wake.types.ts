import type { AgentThreadSnapshotDocument } from '@api/services/agent-threading/schemas/agent-thread-snapshot.schema';
import type { AgentWakeRunStatus } from '@genfeedai/contracts/interfaces';

/** A thread's snapshot around one recorded event. */
export interface AgentRunChange {
  after: AgentThreadSnapshotDocument;
  before: AgentThreadSnapshotDocument;
  organizationId: string;
  threadId: string;
}

/** What a run's agent has to hear; the key keeps one wake per piece of news. */
export interface AgentRunNews {
  key: string;
  status: AgentWakeRunStatus;
}
