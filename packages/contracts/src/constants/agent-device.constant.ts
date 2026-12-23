import {
  AGENT_EXTERNAL_RUNTIME_KEYS,
  type AgentExternalRuntimeKey,
} from './agent-external-runtime.constant';

/** How often a computer with remote control on asks for messages (#14336). */
export const AGENT_DEVICE_CHECK_IN_MS = 3_000;

/** A computer that was quiet for longer than this counts as offline. */
export const AGENT_DEVICE_ONLINE_MS = 20_000;

/** How long a message waits for its computer, and then for the turn to start. */
export const AGENT_REMOTE_MESSAGE_TTL_MS = 20_000;

/** How long the credential of a computer is good for before it gets a new one. */
export const AGENT_DEVICE_CREDENTIAL_TTL_MS = 15 * 60_000;

export const AGENT_REMOTE_MESSAGE_MAX_LENGTH = 20_000;

/** Why a message from another client did not start a turn on the computer. */
export const AGENT_REMOTE_MESSAGE_REFUSALS = [
  'busy',
  'failed',
  'off',
  'offline',
  'stopped',
] as const;

export type AgentRemoteMessageRefusal =
  (typeof AGENT_REMOTE_MESSAGE_REFUSALS)[number];

/**
 * The runtimes another client can send to. They run under a fixed tool policy
 * and never ask mid-turn, so nobody has to be at the computer to answer.
 */
const REMOTE_RUNTIME_KEYS: readonly AgentExternalRuntimeKey[] = [
  AGENT_EXTERNAL_RUNTIME_KEYS.CLAUDE_CLI,
  AGENT_EXTERNAL_RUNTIME_KEYS.CODEX_CLI,
];

export function isAgentRemoteRuntimeKey(
  value: unknown,
): value is AgentExternalRuntimeKey {
  return (REMOTE_RUNTIME_KEYS as readonly unknown[]).includes(value);
}
