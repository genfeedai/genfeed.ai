import type { McpAccessMode, McpRole } from '@genfeedai/mcp-kit';

/**
 * What a card's direct answer may do (#13248): answer one approval as the
 * member who was shown it, with the same access the original call had.
 */
export interface CardDirectAnswerGrant {
  accessMode?: McpAccessMode;
  apiKeyId: string;
  approvalId: string;
  expiresAt: number;
  hasBrandKitEditAccess?: boolean;
  canSwitchOrganizations?: boolean;
  organizationId?: string;
  reviewDigest: string;
  role: McpRole;
  routeAccessMode?: McpAccessMode;
  userId: string;
}

/** The result `_meta` ticket the card answers with, outside the host. */
interface CardDirectAnswerTicket {
  capability: string;
  url: string;
}

export interface CardDirectAnswers {
  mint(approvalId: string, reviewDigest?: string): CardDirectAnswerTicket;
}

/** The session a card's direct answer is minted for. */
export interface CardDirectAnswerSession {
  accessMode?: McpAccessMode;
  apiKeyId?: string;
  canSwitchOrganizations?: boolean;
  hasBrandKitEditAccess?: boolean;
  organizationId?: string;
  role?: McpRole;
  routeAccessMode?: McpAccessMode;
  userId?: string;
}

/** The body the card POSTs to `/card/approval`. */
export interface CardDirectAnswerRequest {
  capability: string;
  decision: string;
  excludedIndexes?: number[];
  organization?: string;
}

/** What `/card/approval` sends back to the card. */
export interface CardDirectAnswerReply {
  body: unknown;
  status: number;
}

/** The API's short-lived key for answering one approval. */
export interface CardDirectAnswerSessionKey {
  key: string;
  keyId: string;
}
