import type { AgentUiAction } from '@genfeedai/contracts/interfaces';

/**
 * Emitted when an agent run has something to say to the person who started it:
 * its final answer, its failure, or a question it waits on. The web app hears
 * this on the stream channel; a person writing from a chat app hears it through
 * a listener on this event. Payload: `AgentRunReplyEvent`.
 */
export const AGENT_RUN_REPLY_EVENT = 'agent.run.reply';

export interface AgentRunReplyOption {
  description?: string;
  id: string;
  label: string;
}

interface AgentRunReplyBase {
  organizationId: string;
  runId: string;
  threadId: string;
  userId: string;
}

export interface AgentRunAnsweredEvent extends AgentRunReplyBase {
  content: string;
  kind: 'answered';
  uiActions: AgentUiAction[];
}

export interface AgentRunAskedEvent extends AgentRunReplyBase {
  kind: 'asked';
  options: AgentRunReplyOption[];
  prompt: string;
  requestId: string;
  title: string;
}

export interface AgentRunFailedEvent extends AgentRunReplyBase {
  error: string;
  kind: 'failed';
}

export type AgentRunReplyEvent =
  | AgentRunAnsweredEvent
  | AgentRunAskedEvent
  | AgentRunFailedEvent;

/** What a run says, without the ids of the run that says it. */
export type AgentRunReply =
  | Pick<AgentRunAnsweredEvent, 'content' | 'kind' | 'uiActions'>
  | Pick<
      AgentRunAskedEvent,
      'kind' | 'options' | 'prompt' | 'requestId' | 'title'
    >
  | Pick<AgentRunFailedEvent, 'error' | 'kind'>;
