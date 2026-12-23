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
  runtimeKey: AgentExternalRuntimeKey;
  sessionId: string | null;
  updatedAt: string;
}
