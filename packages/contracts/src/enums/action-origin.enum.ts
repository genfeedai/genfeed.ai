import type { GenerationEntry } from '../interfaces/content/generation-entry.interface';

/**
 * Trusted initiating surface for consequential product actions.
 *
 * Values describe where an action entered Genfeed, not the implementation
 * layer that happened to execute it. Queued retries therefore retain the
 * original value instead of being reclassified as a worker action.
 */
export enum ActionOrigin {
  AGENT = 'agent',
  API = 'api',
  CLI = 'cli',
  MCP = 'mcp',
  UI = 'ui',
  UNKNOWN = 'unknown',
  WORKFLOW = 'workflow',
}

export interface ActionOriginContext {
  /** Descriptive entry metadata, independent of actor/key authority. */
  generationEntry?: GenerationEntry;
  actorUserId?: string;
  apiKeyId?: string;
  /**
   * The request carried the MCP adapter's origin proof header and it did not
   * match, so the API refused to treat the call as MCP. A key mismatch between
   * the two services looks exactly like this.
   */
  isMcpOriginProofRejected?: boolean;
  /**
   * An MCP publish or schedule call the person confirmed in the conversation
   * (the adapter sends its confirmation proof only then). It clears the brand
   * Policy holds that only ask for a person's review, never the hard rules.
   */
  isConfirmedInConversation?: boolean;
  origin: ActionOrigin;
}

/** Server-to-server proof header added only by the MCP adapter. */
export const MCP_ACTION_ORIGIN_PROOF_HEADER = 'x-genfeed-mcp-origin-proof';

/**
 * Server-to-server proof header the MCP adapter adds only to a publish or
 * schedule call the person confirmed in the conversation.
 */
export const MCP_CONFIRMATION_PROOF_HEADER = 'x-genfeed-mcp-confirmation-proof';

/** Reserved API-key metadata field populated by trusted issuance paths. */
export const API_KEY_ACTION_ORIGIN_METADATA_KEY = 'actionOrigin';

/** Server signature paired with trusted API-key action-origin metadata. */
export const API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY = 'actionOriginProof';
