import {
  describeAdWrite,
  estimateToolCreditCost,
  getToolByName,
  McpToolInputError,
} from '@genfeedai/actions';
import { McpApprovalStatus } from '@genfeedai/contracts';
import type { IScheduledReleaseBatchPending } from '@genfeedai/contracts/interfaces';
import { describeCreditPricing } from '@genfeedai/mcp-kit';
import type { LoggerService } from '@libs/logger/logger.service';
import type { ClientService } from '@mcp/services/client.service';
import type { CardApprovalProofs } from '@mcp/services/mcp-card-approval-proof.util';
import { logMcpFailure } from '@mcp/services/mcp-failure-log.util';
import {
  isScheduleReviewCall,
  readExcludedIndexes,
  scheduleReviewReleases,
} from '@mcp/services/mcp-schedule-review.util';
import type {
  McpApprovalAnswer,
  McpApprovalAnswerOutcome,
  McpApprovalResource,
} from '@mcp/shared/interfaces/approval.interface';
import {
  RECORDED_HOLD_MESSAGE,
  recordedHeldReleases,
} from '@mcp/tools/mcp-held-release.util';
import {
  approvalPendingToolResult,
  generateApprovalCostEstimate,
} from '@mcp/tools/mcp-tool-error';
import { CARD_APPROVAL_PROOF_ARGUMENT } from '@mcp/ui/card-approval-proof';

/**
 * A run of an approval that lost the execution claim: it already ran or is
 * running, so it is not run again.
 */
export class ApprovalAlreadyRunError extends Error {
  constructor(approvalId: string) {
    super(
      `Approval ${approvalId} has already run or is running; not executed again.`,
    );
    this.name = 'ApprovalAlreadyRunError';
  }
}

/**
 * A card answer whose proof was genuine but expired: the card was shown too
 * long ago, so nothing ran and the card says so instead of a refusal.
 */
export class ApprovalCardExpiredError extends Error {
  constructor(readonly approvalId: string) {
    super(
      'This approval card expired, so nothing was run. Show the action again to answer it, or review it in Genfeed.',
    );
    this.name = 'ApprovalCardExpiredError';
  }
}

const NOTHING_RUN =
  'Nothing was run; the action is waiting in the Genfeed review inbox.';

const CHANGES_REQUESTED =
  'The person asked for changes. Nothing was scheduled. Ask them what to change, revise the posts with them, then schedule them again: a new review card is shown.';

/** Reads whether the posts still read as the review card showed them. */
export type ReviewDigestReader = (
  approval: McpApprovalResource,
) => Promise<string>;

/**
 * Whether an approve on the review card (#13003) still matches the posts the
 * card showed. Fails closed: posts that cannot be read again count as changed.
 */
async function isReviewStale(
  approval: McpApprovalResource,
  answer: McpApprovalAnswer,
  readDigest: ReviewDigestReader | undefined,
  logger: Pick<LoggerService, 'warn'>,
): Promise<boolean> {
  if (
    answer.decision !== 'approve' ||
    answer.reviewDigest === undefined ||
    !isScheduleReviewCall(approval.toolName, approval.arguments)
  ) {
    return false;
  }
  if (!readDigest || !answer.reviewDigest) return true;
  try {
    return (await readDigest(approval)) !== answer.reviewDigest;
  } catch (error: unknown) {
    logMcpFailure(
      logger,
      'warn',
      'Could not re-read the posts of an approval',
      error,
    );
    return true;
  }
}

/** The batch posts left out on the card, checked against the approval. */
function excludedFor(
  approval: McpApprovalResource,
  answer: McpApprovalAnswer,
): number[] {
  if (!answer.excludedIndexes?.length) return [];
  if (!Array.isArray(approval.arguments?.releases)) {
    throw new Error('Only a batch of posts can leave posts out.');
  }
  return readExcludedIndexes(
    answer.excludedIndexes,
    scheduleReviewReleases(approval.arguments).length,
  );
}

/**
 * A dismissed prompt never runs anything, even if the approval policy was
 * waived or a reviewer approved the action while the prompt was open.
 */
function settleCancelledPrompt(
  approval: McpApprovalResource,
): McpApprovalAnswerOutcome {
  if (approval.status === McpApprovalStatus.PENDING) {
    return { approval, kind: 'pending' };
  }
  if (approval.status === McpApprovalStatus.DECLINED) {
    return { kind: 'message', message: 'Declined. The action was not run.' };
  }
  return {
    kind: 'message',
    message: approval.result
      ? 'This action has already run.'
      : 'This action was approved in the Genfeed review inbox. It was not run from the dismissed prompt; call it again to run it.',
  };
}

/**
 * Settle the requester's in-conversation answer (#9647) against the approval
 * the prompt named, before the current approval policy is applied, so a
 * decline holds even when the policy changed or a reviewer acted meanwhile.
 * Fails closed: an answer that cannot be read or matched runs nothing. A click
 * on the approval card (#9754) names no tool, since the approval is its own
 * match.
 */
export async function settleApprovalAnswer(
  clientService: Pick<ClientService, 'confirmApproval' | 'getApproval'>,
  logger: Pick<LoggerService, 'warn'>,
  toolName: string | undefined,
  answer: McpApprovalAnswer,
  readDigest?: ReviewDigestReader,
): Promise<McpApprovalAnswerOutcome> {
  let approval: McpApprovalResource | null;
  try {
    approval = await clientService.getApproval(answer.approvalId);
  } catch (error: unknown) {
    logMcpFailure(logger, 'warn', 'Could not read an approval', error);
    return {
      failure: 'approval_not_run',
      kind: 'message',
      message: `Your answer could not be read. ${NOTHING_RUN}`,
    };
  }
  if (!approval || (toolName !== undefined && approval.toolName !== toolName)) {
    return {
      failure: 'approval_not_run',
      kind: 'message',
      message: `Your answer does not match this action. ${NOTHING_RUN}`,
    };
  }
  if (answer.decision === 'cancel') {
    return settleCancelledPrompt(approval);
  }
  const isUnrun =
    approval.status === McpApprovalStatus.PENDING ||
    (approval.status === McpApprovalStatus.APPROVED && !approval.result);
  let excludedIndexes: number[] = [];
  if (isUnrun) {
    // Checked before the answer is recorded, so a stale or malformed approve
    // leaves the approval pending and schedules nothing.
    if (await isReviewStale(approval, answer, readDigest, logger)) {
      return approval.status === McpApprovalStatus.PENDING
        ? { approval, kind: 'stale' }
        : {
            failure: 'approval_stale',
            kind: 'message',
            message:
              'The posts changed after this card was shown, so nothing was scheduled from it. Schedule them again to review them as they are now.',
          };
    }
    try {
      excludedIndexes = excludedFor(approval, answer);
    } catch (error: unknown) {
      return {
        failure: 'validation_failed',
        kind: 'message',
        message: `${error instanceof Error ? error.message : String(error)} Nothing was scheduled.`,
      };
    }
  }
  if (approval.status === McpApprovalStatus.PENDING) {
    try {
      // The posts left out are recorded with the approve, so every later run
      // of it leaves them out too.
      approval = await clientService.confirmApproval(
        approval.id,
        answer.decision,
        excludedIndexes,
      );
    } catch (error: unknown) {
      logMcpFailure(
        logger,
        'warn',
        'In-conversation answer to an approval was not accepted',
        error,
      );
      // A second click can lose the race to the first: settle on what the
      // first one recorded instead of showing the approval as pending again.
      const current = await clientService
        .getApproval(approval.id)
        .catch(() => null);
      if (!current || current.status === McpApprovalStatus.PENDING) {
        return { approval, kind: 'pending' };
      }
      approval = current;
    }
  }
  if (approval.status === McpApprovalStatus.DECLINED) {
    if (answer.isChangeRequest) {
      return { kind: 'message', message: CHANGES_REQUESTED };
    }
    return {
      kind: 'message',
      message: isScheduleReviewCall(approval.toolName, approval.arguments)
        ? 'Rejected. Nothing was scheduled.'
        : 'Declined. The action was not run.',
    };
  }
  if (answer.decision === 'decline') {
    return {
      kind: 'message',
      message:
        'This action was already approved in the Genfeed review inbox, so your decline could not cancel it. It was not run now.',
    };
  }
  if (approval.result) {
    const heldReleases = recordedHeldReleases(approval.result);
    if (heldReleases.length > 0) {
      return {
        failure: 'publishing_held',
        heldReleases,
        kind: 'message',
        message: RECORDED_HOLD_MESSAGE,
      };
    }
    // Scheduling that failed stays an error, so a second click on the review
    // card never reads as done.
    return approval.result.isError === true &&
      isScheduleReviewCall(approval.toolName, approval.arguments)
      ? {
          failure: 'scheduling_failed',
          kind: 'message',
          message:
            'These posts could not be scheduled when this was approved. Nothing was scheduled.',
        }
      : { kind: 'message', message: 'This action has already run.' };
  }
  return excludedIndexes.length > 0
    ? { approval, excludedIndexes, kind: 'run' }
    : { approval, kind: 'run' };
}

function readCardExclusions(value: unknown): number[] | undefined {
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    !value.every(
      (entry): entry is number => Number.isSafeInteger(entry) && entry >= 0,
    )
  ) {
    throw new Error(
      'excludedIndexes must list positions of posts in this batch.',
    );
  }
  return value;
}

/**
 * The person's click on the approval card (#9754), as an answer. Refused unless
 * it carries the proof minted for this approval and this member, which only
 * the card view holds, so a model's own call never counts. A scheduling review
 * card (#13003) also answers Request changes, a decline the agent is told to
 * revise from, and may leave batch posts out of an approve.
 */
export function readCardApprovalAnswer(
  proofs: CardApprovalProofs | undefined,
  args: Record<string, unknown>,
): McpApprovalAnswer {
  const approvalId = String(args.approvalId ?? '');
  const { decision } = args;
  if (
    !approvalId ||
    (decision !== 'approve' &&
      decision !== 'decline' &&
      decision !== 'request_changes')
  ) {
    throw new Error(
      'approvalId and decision (approve | request_changes | decline) are required',
    );
  }
  const claim = proofs?.verify(approvalId, args[CARD_APPROVAL_PROOF_ARGUMENT]);
  if (claim === 'expired') throw new ApprovalCardExpiredError(approvalId);
  if (!claim) {
    throw new McpToolInputError(
      'Only the buttons on the approval card can answer this. Nothing was run; review the action in Genfeed.',
      CARD_APPROVAL_PROOF_ARGUMENT,
    );
  }
  const excludedIndexes =
    decision === 'approve'
      ? readCardExclusions(args.excludedIndexes)
      : undefined;
  return {
    approvalId,
    decision: decision === 'request_changes' ? 'decline' : decision,
    ...(decision === 'request_changes' ? { isChangeRequest: true } : {}),
    ...(excludedIndexes?.length ? { excludedIndexes } : {}),
    reviewDigest: claim.reviewDigest,
  };
}

/**
 * The pending-approval result for a queued call: its review-inbox link and the
 * credit estimate the person is asked to accept (the frozen model quote for a
 * generation, the catalog estimate otherwise).
 */
export function pendingApprovalResult(
  approval: McpApprovalResource,
  args: Record<string, unknown>,
  canResolveApproval: boolean,
  batch?: IScheduledReleaseBatchPending,
  canApproveInCard = false,
) {
  if (batch) {
    return approvalPendingToolResult(
      approval,
      undefined,
      canResolveApproval,
      batch,
      canApproveInCard,
    );
  }
  const tool = getToolByName(approval.toolName);
  if (approval.toolName === 'generate') {
    return approvalPendingToolResult(
      approval,
      generateApprovalCostEstimate(approval, args),
      canResolveApproval,
      undefined,
      canApproveInCard,
    );
  }
  if (!tool?.creditPricing)
    return approvalPendingToolResult(
      approval,
      undefined,
      canResolveApproval,
      undefined,
      canApproveInCard,
    );
  const estimatedCredits = estimateToolCreditCost(
    approval.toolName,
    args,
    tool.creditPricing,
  );
  const result = approvalPendingToolResult(
    approval,
    {
      estimatedCredits,
      pricingSummary:
        estimatedCredits === null
          ? describeCreditPricing(tool.creditPricing)
          : undefined,
    },
    canResolveApproval,
    undefined,
    canApproveInCard,
  );
  const adFacts = describeAdWrite(approval.toolName, args);
  if (!adFacts?.length) return result;
  // The text carries them too, for a client that shows no card.
  const lines = adFacts.map(({ label, value }) => `${label}: ${value}`);
  return {
    ...result,
    content: result.content.map((entry) => ({
      ...entry,
      text: [entry.text, ...lines].join('\n'),
    })),
    structuredContent: { ...result.structuredContent, adFacts },
  };
}

/**
 * Redeem an approval a reviewer already approved in the Genfeed review inbox.
 * The MCP caller never approves, so a PENDING approval is refused with the
 * inbox link and only an APPROVED one with no recorded outcome is returned.
 */
export async function claimRedeemableApproval(
  clientService: Pick<ClientService, 'getApproval'>,
  approvalId: string,
): Promise<McpApprovalResource> {
  const existing = await clientService.getApproval(approvalId);
  if (!existing) {
    throw new Error(`Approval ${approvalId} not found.`);
  }
  if (existing.status === 'APPROVED' && !existing.result) {
    return existing;
  }
  if (existing.status === 'PENDING') {
    throw new Error(
      `Approval ${approvalId} is waiting for a person to approve it in the Genfeed review inbox. Approve it there, then call resolve_approval again to run it.`,
    );
  }
  throw new Error(`Approval ${approvalId} already resolved; not executed.`);
}

/**
 * Persist a result/error on an approved approval without letting an audit-write
 * failure mask the actual tool outcome.
 */
export async function attachApprovalResultSafely(
  clientService: Pick<ClientService, 'attachApprovalResult'>,
  logger: Pick<LoggerService, 'error' | 'warn'>,
  approvalId: string,
  result: Record<string, unknown>,
): Promise<void> {
  try {
    await clientService.attachApprovalResult(approvalId, result);
  } catch (error: unknown) {
    logMcpFailure(
      logger,
      'error',
      'Failed to attach result to approval',
      error,
    );
  }
}
