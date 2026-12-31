import type { BrandAccessActor } from '@api/authorization/brand-access/brand-access.service';
import type { AgentPendingInputRequest } from '@api/services/agent-threading/types/agent-thread.types';
import type { AgentRuntimeState } from '@genfeedai/contracts';

export interface AgentTurnReplyQuery {
  actor: BrandAccessActor;
  runId: string;
  threadId: string;
}

export type AgentTurnQuestion = Pick<
  AgentPendingInputRequest,
  'options' | 'prompt' | 'requestId' | 'title'
>;

/** Where one turn stands, and its answer once it has one. */
export interface AgentTurnReply {
  answer: string | null;
  error: string | null;
  questions: AgentTurnQuestion[];
  runId: string;
  status: 'queued' | AgentRuntimeState;
  threadId: string;
}
