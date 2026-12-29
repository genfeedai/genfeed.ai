import type { AGENT_EVENT_WAITING_REASON } from './agent-event-run.constants';

export interface AgentEventRunRequest {
  /** Rolling-day cap on event-started runs for this agent. */
  dailyCap?: number;
  /** Id the source gave the event (a post id, a comment id). */
  eventId?: string;
  /** The event's own text: untrusted, only ever shown to the agent as quoted data. */
  eventText: string;
  /** What the agent should do with the event, written by whoever built the workflow. */
  instruction: string;
  organizationId: string;
  strategyId: string;
  userId: string;
  workflowExecutionId: string;
  workflowId?: string;
  /** The step's own node, whose stored result says whether its event waits. */
  workflowNodeId: string;
}

type AgentEventRunSkipReason =
  | 'budget_reached'
  | 'daily_cap_reached'
  | 'duplicate_event'
  | 'event_withheld'
  | 'wait_expired';

/** Why no run started: the step was skipped, or its event still waits. */
export type AgentEventRunHoldReason =
  | AgentEventRunSkipReason
  | typeof AGENT_EVENT_WAITING_REASON;

export type AgentEventRunOutcome =
  | { agentExecutionId: string; started: true; threadId: string }
  | { reason: AgentEventRunHoldReason; started: false };

/** One event as its claim sees it. */
export interface AgentEventClaimInput {
  /** When the event first arrived. A wait is measured and ordered by it. */
  arrivedAt: Date;
  eventKey: string;
  /** Whether the agent has credits free for a run now. */
  hasFreeCredits: boolean;
  /** This step already waited for the event, so an unfinished row is its own. */
  isResumed: boolean;
}

export type AgentEventClaim =
  | { kind: 'claimed'; runId: string }
  | { kind: 'duplicate' }
  | { kind: 'waiting' }
  | { kind: 'capped' };

/** The injection check on event text, bound by the module that owns the classifier. */
export interface AgentEventContentGate {
  isWithheld(input: {
    content: string;
    eventKey: string;
    executionId?: string;
    organizationId: string;
    strategyId: string;
    userId: string;
  }): Promise<boolean>;
}
