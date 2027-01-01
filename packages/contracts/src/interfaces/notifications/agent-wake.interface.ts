import type { IBaseEntity } from '../core/base.interface';

/** What a wake tells a member's agent: enough to come and look, no content. */
export interface AgentWakeMessage {
  link: string;
  status: AgentWakeStatus;
  /** The conversation and run, when the wake is about one. */
  runId?: string;
  threadId?: string;
  title: string;
}

export const AGENT_WAKE_RUN_STATUSES = [
  'completed',
  'failed',
  'awaiting_input',
  'awaiting_confirmation',
] as const;
export type AgentWakeRunStatus = (typeof AGENT_WAKE_RUN_STATUSES)[number];
export type AgentWakeStatus = AgentWakeRunStatus | 'test';

/** A member's own agent as the app shows it. The link and key never leave. */
export interface IAgentWakeTarget extends IBaseEntity {
  host: string;
  lastDeliveredAt: string | null;
  lastError: string | null;
}
