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

/** How long a local agent waits for an answer before it goes on without. */
export const AGENT_PERMISSION_REQUEST_TTL_MS = 5 * 60_000;

/** A longer command can only be allowed at the computer, where it is whole. */
export const AGENT_PERMISSION_COMMAND_MAX_LENGTH = 2_000;

export const AGENT_PERMISSION_TITLE_MAX_LENGTH = 300;

export const AGENT_PERMISSION_KIND_MAX_LENGTH = 40;

/**
 * What another client may answer. "Always in workspace" is missing on purpose:
 * a lasting permission is only given at the computer.
 */
export const AGENT_PERMISSION_DECISIONS = ['allow-once', 'deny'] as const;

export type AgentPermissionDecision =
  (typeof AGENT_PERMISSION_DECISIONS)[number];
