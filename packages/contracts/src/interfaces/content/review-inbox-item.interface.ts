/**
 * One row of the publishing review inbox (#7340): a gate an agent, workflow
 * or MCP client is waiting on. Turbo run drafts keep their own batch model;
 * these rows cover the gates that live outside a batch.
 */
export type ReviewInboxItemKind =
  | 'workflow_review_gate'
  | 'mcp_approval'
  | 'agent_input_request';

/** Who is asking: an agent draft, a workflow run, or an MCP client. */
export type ReviewInboxItemSource = 'agent' | 'workflow' | 'mcp_client';

export type ReviewInboxDecision = 'approve' | 'reject';

/**
 * Why an item needs attention beyond the plain request, such as a Policy
 * violation. Empty until a producer records reasons.
 */
export interface IReviewInboxItemReason {
  code: string;
  message: string;
}

export interface IReviewInboxItemPreview {
  caption: string | null;
  mediaUrl: string | null;
}

/** One option of an agent question, as the thread offers it. */
export interface IReviewInboxQuestionOption {
  id: string;
  label: string;
  description: string | null;
}

/**
 * The question an agent run is waiting on, for an `agent_input_request` row.
 * It is answered through the thread's own route
 * (`POST agent/threads/:threadId/input-requests/:requestId/responses`).
 */
export interface IReviewInboxQuestion {
  threadId: string;
  requestId: string;
  prompt: string;
  options: IReviewInboxQuestionOption[];
  allowFreeText: boolean;
  isMultiSelect: boolean;
  maxSelections: number | null;
}

export interface IReviewInboxItem {
  /** Stable inbox id: `<kind>:<identity>`; see `buildReviewInboxItemId`. */
  id: string;
  kind: ReviewInboxItemKind;
  source: ReviewInboxItemSource;
  /** Workflow label or MCP tool name. */
  sourceLabel: string;
  brandId: string | null;
  brandLabel: string | null;
  /** The brand's current logo, when it has one. */
  brandLogoUrl: string | null;
  /** One line naming what the requester wants to do. */
  actionSummary: string;
  /** The action's full name, such as "Generate image". Never truncated. */
  actionTitle: string;
  /** Short public settings of the call, such as "Aspect ratio: 16:9". */
  actionDetails: string | null;
  /** The member who made the request, when it came from one. */
  requestedByLabel: string | null;
  preview: IReviewInboxItemPreview;
  requestedAt: string;
  /** When the gate resolves on its own (workflow review-gate timeout). */
  expiresAt: string | null;
  status: 'pending';
  /** Whether the current viewer may approve or reject this item. */
  isResolvable: boolean;
  reasons: IReviewInboxItemReason[];
  workflowId: string | null;
  executionId: string | null;
  nodeId: string | null;
  approvalId: string | null;
  toolName: string | null;
  estimatedCredits: number | null;
  /**
   * Releases this MCP approval would schedule, when it is a batch (#10134).
   * A batch is reviewed in full before it is approved, so it has no quick
   * approve or reject on its row.
   */
  batchCount: number | null;
  /** Set on an `agent_input_request` row only. */
  question: IReviewInboxQuestion | null;
}

/** `GET /review-inbox` query: the brand the page shows, when it has one. */
export interface IReviewInboxListQuery {
  brandId?: string;
}

/** `GET /review-inbox/count`: drafts and requests waiting for the viewer. */
export interface IReviewInboxCount {
  waitingCount: number;
}

export interface IReviewInboxDecisionRequest {
  itemId: string;
  decision: ReviewInboxDecision;
  reason?: string;
  /** Batch approvals only: posts (by index) the reviewer removed before approving. */
  excludedIndexes?: number[];
}

export interface IReviewInboxDecisionResult {
  id: string;
  itemId: string;
  kind: ReviewInboxItemKind;
  decision: ReviewInboxDecision;
  status: 'approved' | 'rejected';
  resolvedAt: string;
  /** Batch approvals only: what the server did when approving scheduled the posts. */
  scheduled?: {
    created: number;
    failed: number;
  };
}

/** Most items one batch decision request may carry. */
export const REVIEW_INBOX_BATCH_DECISION_MAX_ITEMS = 100;

export interface IReviewInboxBatchDecisionRequest {
  itemIds: string[];
  decision: ReviewInboxDecision;
  reason?: string;
}

export interface IReviewInboxBatchDecisionFailure {
  itemId: string;
  message: string;
}

export interface IReviewInboxBatchDecisionResult {
  decided: IReviewInboxDecisionResult[];
  failed: IReviewInboxBatchDecisionFailure[];
}

export type ParsedReviewInboxItemId =
  | { kind: 'workflow_review_gate'; executionId: string; nodeId: string }
  | { kind: 'mcp_approval'; approvalId: string }
  | { kind: 'agent_input_request'; threadId: string; requestId: string };

export function buildReviewInboxItemId(item: ParsedReviewInboxItemId): string {
  switch (item.kind) {
    case 'mcp_approval':
      return `mcp_approval:${item.approvalId}`;
    case 'agent_input_request':
      return `agent_input_request:${item.threadId}:${item.requestId}`;
    default:
      return `workflow_review_gate:${item.executionId}:${item.nodeId}`;
  }
}

/** Returns null for anything that is not a well-formed inbox id. */
export function parseReviewInboxItemId(
  value: string,
): ParsedReviewInboxItemId | null {
  const separator = value.indexOf(':');
  if (separator <= 0) return null;
  const kind = value.slice(0, separator);
  const rest = value.slice(separator + 1);
  if (kind === 'mcp_approval') {
    return rest && !rest.includes(':')
      ? { approvalId: rest, kind: 'mcp_approval' }
      : null;
  }
  if (kind === 'agent_input_request') {
    const requestSeparator = rest.indexOf(':');
    if (requestSeparator <= 0) return null;
    const threadId = rest.slice(0, requestSeparator);
    // A request id may itself hold colons (`input:<thread>:<sequence>`).
    const requestId = rest.slice(requestSeparator + 1);
    return requestId
      ? { kind: 'agent_input_request', requestId, threadId }
      : null;
  }
  if (kind === 'workflow_review_gate') {
    const nodeSeparator = rest.indexOf(':');
    if (nodeSeparator <= 0) return null;
    const executionId = rest.slice(0, nodeSeparator);
    const nodeId = rest.slice(nodeSeparator + 1);
    return nodeId
      ? { executionId, kind: 'workflow_review_gate', nodeId }
      : null;
  }
  return null;
}
