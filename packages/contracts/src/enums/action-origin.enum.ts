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
  /**
   * The id of the MCP approval a member answered Approve on, in the approval
   * card or prompt of their own client, for this YouTube call. The adapter
   * sends its proof only then; a model never sees it. Without a member in the
   * app it is the one thing that lets a YouTube upload, edit or reply run.
   */
  youtubeApprovalId?: string;
  /**
   * The in-app agent ran this call after the member pressed Approve on its card
   * in the Genfeed thread (`confirmationOrigin: 'thread-ui-action'`).
   */
  isMemberConfirmedInThread?: boolean;
  origin: ActionOrigin;
}

/** Server-to-server proof header added only by the MCP adapter. */
export const MCP_ACTION_ORIGIN_PROOF_HEADER = 'x-genfeed-mcp-origin-proof';

/**
 * Server-to-server proof header the MCP adapter adds only to a publish or
 * schedule call the person confirmed in the conversation.
 */
export const MCP_CONFIRMATION_PROOF_HEADER = 'x-genfeed-mcp-confirmation-proof';

/**
 * Server-to-server proof header the MCP adapter adds only to a YouTube call
 * whose approval the member answered Approve on. Its value is the approval id
 * and a digest of it keyed by the service key: `<approvalId>.<digest>`.
 */
export const MCP_YOUTUBE_APPROVAL_PROOF_HEADER =
  'x-genfeed-mcp-youtube-approval-proof';

/** Reserved API-key metadata field populated by trusted issuance paths. */
export const API_KEY_ACTION_ORIGIN_METADATA_KEY = 'actionOrigin';

/** Server signature paired with trusted API-key action-origin metadata. */
export const API_KEY_ACTION_ORIGIN_PROOF_METADATA_KEY = 'actionOriginProof';
