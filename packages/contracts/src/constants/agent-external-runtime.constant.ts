/**
 * Agent runtimes that execute outside Genfeed on the user's own machine and
 * subscription (Antigravity / Claude Code / Codex / OpenCode driven by Genfeed
 * Desktop over ACP or CLI streaming). Threads, brand context, and memory stay
 * in Genfeed; the model turn is paid by the user's local CLI subscription, so
 * these turns never reserve Genfeed credits.
 */
export const AGENT_EXTERNAL_RUNTIME_KEYS = {
  ANTIGRAVITY_CLI: 'local/antigravity-cli',
  CLAUDE_CLI: 'local/claude-cli',
  CODEX_CLI: 'local/codex-cli',
  OPENCODE_CLI: 'local/opencode-cli',
} as const;

export type AgentExternalRuntimeKey =
  (typeof AGENT_EXTERNAL_RUNTIME_KEYS)[keyof typeof AGENT_EXTERNAL_RUNTIME_KEYS];

export const AGENT_EXTERNAL_RUNTIME_KEY_VALUES: readonly AgentExternalRuntimeKey[] =
  Object.values(AGENT_EXTERNAL_RUNTIME_KEYS);

/** `AgentThread.source` for threads created by an external CLI runtime. */
export const AGENT_EXTERNAL_RUNTIME_THREAD_SOURCE = 'desktop-cli';

/** Opaque CLI session identifiers (Claude UUIDs, Codex thread ids). */
export const AGENT_EXTERNAL_RUNTIME_SESSION_ID_PATTERN =
  /^[A-Za-z0-9._:-]{1,128}$/;

export function isAgentExternalRuntimeKey(
  value: unknown,
): value is AgentExternalRuntimeKey {
  return (
    typeof value === 'string' &&
    (AGENT_EXTERNAL_RUNTIME_KEY_VALUES as readonly string[]).includes(value)
  );
}

/**
 * Headers Desktop adds to the Genfeed MCP connection of a local CLI turn. The
 * server runs each tool once in the shared executor and keeps the cards it
 * returns for `(thread, turn)`, so the CLI's own text answer is untouched.
 */
export const AGENT_LOCAL_TURN_THREAD_HEADER = 'X-Genfeed-Thread-Id';
export const AGENT_LOCAL_TURN_TURN_HEADER = 'X-Genfeed-Turn-Id';

/** Thread and turn ids a local turn may send (a database id or a UUID). */
export const AGENT_LOCAL_TURN_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** How a local turn ended. A turn without one completed. */
export const AGENT_EXTERNAL_TURN_OUTCOMES = [
  'completed',
  'failed',
  'stopped',
] as const;

export type AgentExternalTurnOutcome =
  (typeof AGENT_EXTERNAL_TURN_OUTCOMES)[number];

/** How long a running turn keeps its thread without renewing (#14336). */
export const AGENT_TURN_CLAIM_TTL_MS = 45_000;

/** How often the runner of a turn renews its hold on the thread. */
export const AGENT_TURN_CLAIM_RENEW_MS = 10_000;

/**
 * Run id of a local turn on every client and in the thread's events. Desktop
 * uses the same one, so its window knows the live events of its own turn.
 */
export const AGENT_LOCAL_RUN_ID_PREFIX = 'desktop-cli:';

export function buildAgentLocalRunId(turnId: string): string {
  return `${AGENT_LOCAL_RUN_ID_PREFIX}${turnId}`;
}

/** The turn id of a local run, or null for a run the cloud executes. */
export function readAgentLocalTurnId(
  runId: string | null | undefined,
): string | null {
  return runId?.startsWith(AGENT_LOCAL_RUN_ID_PREFIX)
    ? runId.slice(AGENT_LOCAL_RUN_ID_PREFIX.length)
    : null;
}

/** How often a running local turn sends what is new to the thread. */
export const AGENT_LOCAL_TURN_LIVE_INTERVAL_MS = 1_000;
export const AGENT_LOCAL_TURN_LIVE_MAX_EVENTS = 200;
export const AGENT_LOCAL_TURN_LIVE_MAX_TEXT = 20_000;

/** Error code of a local turn refused because another computer owns the thread. */
export const AGENT_THREAD_ON_OTHER_COMPUTER_CODE =
  'agent_thread_on_other_computer';

/** Error code for a computer its member removed. Signing in again adds it back. */
export const AGENT_DEVICE_REMOVED_CODE = 'agent_device_removed';

/** Tells the computer that runs a turn to stop it, over the thread's socket. */
export const AGENT_LOCAL_TURN_STOP_EVENT_TYPE = 'agent:local_turn_stop';
