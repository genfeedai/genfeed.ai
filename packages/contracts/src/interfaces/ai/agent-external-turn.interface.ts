import type {
  AgentExternalRuntimeKey,
  AgentExternalTurnOutcome,
} from '../../constants/agent-external-runtime.constant';

/** One tool invocation made by an external CLI runtime during a turn. */
export interface IAgentExternalTurnToolCall {
  /** Short, redacted summary of the tool arguments. */
  argsSummary?: string;
  durationMs?: number;
  error?: string;
  /** Tool name without the MCP server prefix (e.g. `get_brand_context`). */
  name: string;
  resultSummary?: string;
  status: 'completed' | 'failed';
}

/** Token/cost usage reported by the external CLI (informational only). */
export interface IAgentExternalTurnUsage {
  cachedInputTokens?: number;
  /** Cost reported by the CLI against the user's own subscription. */
  costUsd?: number;
  inputTokens?: number;
  outputTokens?: number;
}

/**
 * A turn executed outside Genfeed (on the user's own CLI subscription) and
 * appended to a Genfeed thread afterwards. Never billed in Genfeed credits.
 */
export interface IAgentExternalTurnInput {
  assistantMessage: string;
  completedAt?: string;
  /**
   * The hold this turn was started with. A turn that lost it is still stored,
   * and no longer changes where or how the thread runs.
   */
  fence?: number;
  model?: string;
  /**
   * Set when the turn did not complete; `assistantMessage` then holds what it
   * wrote before it ended. The failure text stays on the computer, because it
   * can name local paths.
   */
  outcome?: AgentExternalTurnOutcome;
  runtimeKey: AgentExternalRuntimeKey;
  /** CLI session id to resume on the next turn of this thread. */
  sessionId?: string;
  startedAt?: string;
  toolCalls?: IAgentExternalTurnToolCall[];
  /**
   * The local turn these tool calls ran under. The cards the server kept for
   * `(thread, turn)` are saved on the assistant message. It also makes the
   * save repeatable: the same turn sent twice is stored once.
   */
  turnId?: string;
  usage?: IAgentExternalTurnUsage;
  userMessage: string;
}

/** Persisted in `AgentThread.config.externalRuntime`. */
export interface IAgentThreadExternalRuntime {
  /** The computer that made `sessionId`; the session exists only there. */
  deviceId?: string;
  runtimeKey: AgentExternalRuntimeKey;
  sessionId: string | null;
  updatedAt: string;
}

/** Asks to run a local turn on this computer. */
export interface IAgentLocalTurnStartInput {
  /** Shown to the member as the place the thread runs. Never the hostname. */
  deviceName: string;
  /** Random id Desktop made for this installation. */
  installKey: string;
  /** The member chose to take the thread over from another computer. */
  isContinuedHere?: boolean;
  turnId: string;
}

/** The hold on the thread a local turn runs under. */
export interface IAgentLocalTurnHold {
  deviceId: string;
  fence: number;
}

/** What the server answers whenever the runner of a local turn reports in. */
export interface IAgentLocalTurnState {
  /** False once another turn or an owner change took the thread. */
  isHeld: boolean;
  /** The member pressed Stop on some client. */
  isStopRequested: boolean;
}

/** One thing a running local turn did, in the order it happened. */
export type AgentLocalTurnLiveEvent =
  | { text: string; type: 'text' }
  | { argsSummary?: string; id: string; name: string; type: 'tool-started' }
  | (IAgentExternalTurnToolCall & { id: string; type: 'tool-finished' });

/** The start of a turn, sent with its first batch. */
export interface IAgentLocalTurnLiveStart {
  model?: string;
  runtimeKey: AgentExternalRuntimeKey;
  userMessage: string;
}

/** What a local turn did since its last batch, for everyone reading the thread. */
export interface IAgentLocalTurnLiveBatch {
  events: AgentLocalTurnLiveEvent[];
  fence: number;
  /** Rises by one per batch. A batch sent again after a lost answer keeps it. */
  sequence: number;
  start?: IAgentLocalTurnLiveStart;
}
