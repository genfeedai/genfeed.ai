import type { McpWorkflowEffect } from '@genfeedai/actions';
import type { McpApprovalStatus } from '@genfeedai/contracts';
import type {
  AgentGenerationQuote,
  IReleasePolicyHold,
  IScheduledReleaseBatchPending,
} from '@genfeedai/contracts/interfaces';
import type { LoggerService } from '@libs/logger/logger.service';
import type { ClientService } from '@mcp/services/client.service';
import type { CardApprovalProofs } from '@mcp/services/mcp-card-approval-proof.util';
import type { McpHeldRelease } from '@mcp/shared/interfaces/held-release.interface';
import type { McpAppResult } from '@mcp/shared/interfaces/mcp-app.interface';
import type { CardDirectAnswers } from '@mcp/shared/interfaces/mcp-card-direct-answer.interface';
import type { SchedulerToolOptions } from '@mcp/shared/interfaces/scheduler-tool.interface';

export interface McpApprovalResource {
  id: string;
  status: McpApprovalStatus;
  toolName: string;
  arguments?: Record<string, unknown>;
  result?: Record<string, unknown> | null;
  resolvedAt?: string | null;
  createdAt?: string;
  generationQuote?: AgentGenerationQuote & { pricingSummary?: string };
  /** Slug of the approval's organization, for its web link. */
  organizationSlug?: string | null;
  /** Slug of the brand the call named; null for an organization-level call. */
  brandSlug?: string | null;
}

export type McpApprovalDecision = 'approve' | 'decline';

export interface McpApprovalCreateOptions {
  /**
   * Return an approval of this exact call that ran in the last few minutes
   * instead of opening a new one (#13003): a confirmation that follows an
   * answered review card then reports the run instead of repeating it.
   */
  isRecentRunIncluded?: boolean;
}

/**
 * The requester's own answer to an approval prompt their MCP client showed
 * them (#9647). It arrives as the client's elicitation response, which the
 * model cannot write, bound to one approval by signed request state.
 * `cancel` means the person dismissed the prompt: nothing runs and the
 * approval stays where it is.
 */
export interface McpApprovalAnswer {
  approvalId: string;
  decision: McpApprovalDecision | 'cancel';
  /**
   * The person pressed Request changes on the review card (#13003): the
   * approval is declined and the agent revises the posts before asking again.
   */
  isChangeRequest?: boolean;
  /** Positions of batch posts the person left out on the review card. */
  excludedIndexes?: number[];
  /**
   * Digest of the posts the review card showed (#13003). An approve runs only
   * while the posts still read the same, so a stale review schedules nothing.
   */
  reviewDigest?: string;
}

/**
 * What a requester's in-conversation answer settled: run the approved action,
 * keep it pending (the API refused the answer), show the review again because
 * the posts changed since the card was drawn, or report a final message.
 */
export type McpApprovalAnswerOutcome =
  | {
      kind: 'run';
      approval: McpApprovalResource;
      /** Batch posts the person left out on the review card, checked. */
      excludedIndexes?: number[];
    }
  | { kind: 'pending'; approval: McpApprovalResource }
  | { kind: 'stale'; approval: McpApprovalResource }
  | {
      kind: 'message';
      message: string;
      /** Set when the answer failed, so the card does not read it as done. */
      failure?: McpApprovalAnswerFailure;
      /** Releases the approved run left held, to review and not to repeat. */
      heldReleases?: McpHeldRelease[];
    };

/**
 * Why an answer ran nothing: it could not be read or matched, the posts
 * changed after the card was shown, the posts it left out were invalid, or
 * the approval already ran and scheduled nothing or left its posts held.
 */
type McpApprovalAnswerFailure =
  | 'approval_not_run'
  | 'approval_stale'
  | 'publishing_held'
  | 'scheduling_failed'
  | 'validation_failed';

/** What the review card lists for one release beyond its post preview. */
export interface McpScheduleReviewPostDetails {
  /** Position of the release in the call. */
  index: number;
  /** Every channel the release posts to. */
  channels: string[];
  /** Channel settings, as `platform: name: value` lines. */
  settings: string[];
}

/**
 * The posts a scheduling review card shows before anything is scheduled
 * (#13003), with the digest the card's Approve proof signs.
 */
export interface McpScheduleReview {
  batch: IScheduledReleaseBatchPending;
  details: McpScheduleReviewPostDetails[];
  digest: string;
  /** True for a `releases` batch, false for one `release`. */
  isBatch: boolean;
}

/** The scheduling review as the pending result carries it to the card. */
export interface McpScheduleReviewResult {
  details: McpScheduleReviewPostDetails[];
  isBatch: boolean;
  isPolicyCheckUnavailable?: boolean;
  policyHolds?: IReleasePolicyHold[];
}

/** What a request's tool registry lends its approval runner. */
export interface McpApprovalRunnerDeps {
  client: ClientService;
  logger: LoggerService;
  cardApprovalProofs?: CardApprovalProofs;
  /** Lets the card answer over HTTPS instead of a host tool call (#13248). */
  cardDirectAnswers?: CardDirectAnswers;
  /** Whether this connection lists the tool. */
  listsTool(name: string): boolean;
  /** Agent-executor tools record their own outcome on the API. */
  isAgentExecutor(name: string): boolean;
  executeTool(
    name: string,
    args: Record<string, unknown>,
    approvedApprovalId?: string,
    schedulerOptions?: SchedulerToolOptions,
  ): Promise<McpAppResult>;
}

export interface McpPublishApproval {
  requiresApproval: boolean;
  /** Whether the run can change what exists; null when it starts none. */
  isRunDestructive?: boolean | null;
  /** Whether the run reaches past the workspace; null when it starts none. */
  isRunOpenWorld?: boolean | null;
  /** What the run would do as the workflow is now; null when it starts none. */
  runEffect?: McpWorkflowEffect | null;
  /** The workflow as it is now; stored with the queued approval. */
  workflowFingerprint?: string;
}
