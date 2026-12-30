import type { IScheduledReleaseBatchItemError } from '@genfeedai/contracts/interfaces';
import {
  ApprovalAlreadyRunError,
  ApprovalCardExpiredError,
  attachApprovalResultSafely,
  claimRedeemableApproval,
  pendingApprovalResult,
  readCardApprovalAnswer,
  settleApprovalAnswer,
} from '@mcp/services/mcp-approval-answer.util';
import {
  hasPublishingWorkflowChanged,
  isMcpApprovalRedeemable,
  requiresMcpAgentConfirmation,
} from '@mcp/services/mcp-approval-gate.util';
import { logMcpFailure } from '@mcp/services/mcp-failure-log.util';
import { previewPolicyHolds } from '@mcp/services/mcp-policy-preview.util';
import {
  approvedExclusions,
  currentReviewDigest,
  isScheduleReviewCall,
  scheduleReviewFor,
  withoutApprovedExclusions,
} from '@mcp/services/mcp-schedule-review.util';
import {
  batchPendingFor,
  settledBatchText,
} from '@mcp/services/mcp-scheduled-batch.util';
import { answerWorkflowReview } from '@mcp/services/mcp-workflow-review.util';
import { namesYoutubeTarget } from '@mcp/services/mcp-youtube-approval.util';
import type {
  McpApprovalAnswer,
  McpApprovalResource,
  McpApprovalRunnerDeps,
} from '@mcp/shared/interfaces/approval.interface';
import type { McpAppResult } from '@mcp/shared/interfaces/mcp-app.interface';
import {
  RECORDED_HOLD_MESSAGE,
  recordedHeldReleases,
} from '@mcp/tools/mcp-held-release.util';
import {
  isMemberApprovalQueueable,
  mcpToolErrorResult,
  readFailureHeldRelease,
  scheduleReviewPendingToolResult,
  toMcpToolErrorResult,
} from '@mcp/tools/mcp-tool-error';
import {
  CARD_APPROVAL_PROOF_META_KEY,
  CARD_DIRECT_ANSWER_META_KEY,
  SCHEDULE_REVIEW_DIGEST_META_KEY,
  WORKFLOW_REVIEW_PREFIX,
} from '@mcp/ui/card-approval-proof';
import { withApprovalCard } from '@mcp/ui/card-data';

function textResult(text: string) {
  return { content: [{ text, type: 'text' }] };
}

/** What a repeated call reports when the approved run left posts held. */
function recordedHoldResult(approval: McpApprovalResource, message: string) {
  const heldReleases = recordedHeldReleases(approval.result);
  return heldReleases.length > 0
    ? mcpToolErrorResult({
        code: 'publishing_held',
        heldReleases,
        message,
        nextStepUrl: heldReleases[0].targets[0]?.reviewUrl,
      })
    : null;
}

/**
 * Queues, answers and runs MCP approvals for one request's tool registry:
 * the review card before scheduling (#13003), the requester's own answer
 * (#9647), the review inbox (#7340) and YouTube's mandatory Approve.
 */
export class McpApprovalRunner {
  constructor(private readonly deps: McpApprovalRunnerDeps) {}

  /**
   * Redeem an approval a reviewer already approved in the Genfeed review inbox.
   * The MCP caller never approves: whoever drives this connection may be a
   * model reading untrusted content, so it must not be able to approve its own
   * queued write. A PENDING approval is refused with the inbox link; an
   * APPROVED one with no recorded outcome runs, and {@link runApproved}
   * fences that run to at most once (the API fences agent-executor tools,
   * direct-dispatch tools take the execution claim first).
   */
  async resolve(args: Record<string, unknown>) {
    const approvalId = String(args.approvalId ?? '');
    const decision =
      args.decision === 'approve'
        ? 'approve'
        : args.decision === 'decline'
          ? 'decline'
          : null;

    if (!approvalId || !decision) {
      throw new Error(
        'approvalId and decision (approve | decline) are required',
      );
    }

    if (decision === 'decline') {
      await this.deps.client.resolveApproval(approvalId, 'decline');
      return textResult('Approval declined. The action was not executed.');
    }

    const approval = await claimRedeemableApproval(
      this.deps.client,
      approvalId,
    );
    return this.runApproved(approval);
  }

  /**
   * The Approve and Decline buttons on the approval card (#9754). The click
   * and a model's tool call reach the server as the same request, so only a
   * call carrying the proof minted for this approval and this member counts as
   * the person's answer. The API still accepts it only from the member who
   * asked for the action, as an owner or admin.
   */
  async answerFromCard(args: Record<string, unknown>) {
    let answer: McpApprovalAnswer;
    try {
      answer = readCardApprovalAnswer(this.deps.cardApprovalProofs, args);
    } catch (error: unknown) {
      if (!(error instanceof ApprovalCardExpiredError)) throw error;
      return mcpToolErrorResult({
        approvalId: error.approvalId,
        code: 'approval_card_expired',
        message: error.message,
      });
    }
    return await this.answer(answer, undefined, undefined);
  }

  /** Settle a requester's answer, then run, re-queue or report it. */
  async answer(
    answer: McpApprovalAnswer,
    toolName: string | undefined,
    args: Record<string, unknown> | undefined,
  ) {
    if (answer.approvalId.startsWith(WORKFLOW_REVIEW_PREFIX)) {
      if (
        !this.deps.listsTool('answer_approval') ||
        (toolName !== undefined &&
          toolName !== 'get_workflow_run' &&
          toolName !== 'execute_workflow')
      ) {
        return mcpToolErrorResult({
          code: 'approval_not_run',
          message: 'This connection cannot answer this workflow review.',
        });
      }
      return answerWorkflowReview(
        this.deps.client.workflows,
        answer,
        toolName === 'get_workflow_run' ? args?.runId : undefined,
      );
    }
    const settled = await settleApprovalAnswer(
      this.deps.client,
      this.deps.logger,
      toolName,
      answer,
      (approval) => currentReviewDigest(this.deps.client.scheduler, approval),
    );
    if (settled.kind === 'run') {
      try {
        return await this.runApproved(
          settled.approval,
          settled.excludedIndexes,
        );
      } catch (error: unknown) {
        // A second click or a retry lost the execution claim to the first:
        // the posts were scheduled once, so nothing more is done.
        if (error instanceof ApprovalAlreadyRunError) {
          return textResult(
            'This was already approved and scheduled once; nothing was scheduled again.',
          );
        }
        throw error;
      }
    }
    if (settled.kind === 'stale') {
      return mcpToolErrorResult({
        code: 'approval_stale',
        approvalId: settled.approval.id,
        message:
          'The posts changed after this card was shown, so nothing was scheduled. Schedule them again to review them as they are now.',
      });
    }
    if (settled.kind === 'pending') {
      return await this.pending(
        settled.approval,
        args ?? settled.approval.arguments ?? {},
      );
    }
    // A failed answer reads as an error, so the card never shows it as done.
    return settled.failure
      ? mcpToolErrorResult({
          code: settled.failure,
          heldReleases: settled.heldReleases,
          message: settled.message,
          nextStepUrl: settled.heldReleases?.[0]?.targets[0]?.reviewUrl,
        })
      : textResult(settled.message);
  }

  /**
   * Run an APPROVED approval exactly once and persist its outcome. Reached from
   * `resolve_approval` and when the requester repeats a call a reviewer has
   * since approved in the Genfeed review inbox (#7340).
   */
  async runApproved(
    approval: McpApprovalResource,
    excludedIndexes?: readonly number[],
  ) {
    const approvalId = approval.id;
    // Defense-in-depth: only execute tools that are actually approval-gated, so
    // a stray approval row created for a non-write tool cannot be run via the
    // admin resolve path.
    if (!isMcpApprovalRedeemable(approval.toolName)) {
      const message = `Approval ${approvalId} references a read-only tool "${approval.toolName}"; not executed.`;
      await this.attachResult(approvalId, { error: message });
      throw new Error(message);
    }

    // Agent-executor tools record their own outcome on the API, inside the
    // execution fence. A failure that never reached that fence (identity or
    // authorization check, transport) consumed nothing, so it must not be
    // written onto the approval: that would make it permanently unredeemable.
    const apiOwnsOutcome = this.deps.isAgentExecutor(approval.toolName);

    // Posts the reviewer left out were recorded with the approve, so a run
    // after an interrupted one still leaves them out. Read before the claim:
    // a malformed record schedules nothing and keeps the approval redeemable.
    const recordedArgs = approval.arguments ?? {};
    const exclusions = approvedExclusions(recordedArgs) ?? excludedIndexes;

    // The API checks an agent-executor tool's workflow as it runs it; a
    // direct-dispatch schedule is checked here, before it takes the claim.
    if (
      !apiOwnsOutcome &&
      (await hasPublishingWorkflowChanged(
        this.deps.client,
        approval.toolName,
        recordedArgs,
      ))
    ) {
      return mcpToolErrorResult({
        approvalId,
        code: 'approval_stale',
        message:
          'The workflow changed after this was approved, so nothing was scheduled. Request it again to approve the current version.',
      });
    }

    // Direct-dispatch tools have no API-side fence, so they take the
    // execution claim here: whoever loses it must not run the tool again.
    if (
      !apiOwnsOutcome &&
      !(await this.deps.client.claimApprovalExecution(approvalId))
    ) {
      throw new ApprovalAlreadyRunError(approvalId);
    }

    let result: McpAppResult;
    try {
      // The member answered Approve on this approval, so the API may run a
      // YouTube action in it. The proof names this approval only.
      const approvedArgs = withoutApprovedExclusions(recordedArgs);
      const execute = () =>
        this.deps.client.runYoutubeApproved(approval.id, () =>
          this.deps.executeTool(
            approval.toolName,
            approvedArgs,
            approval.id,
            exclusions?.length ? { excludedIndexes: exclusions } : undefined,
          ),
        );
      // A publish the member approved is as good as one they confirmed in the conversation.
      result = requiresMcpAgentConfirmation(approval.toolName, approvedArgs)
        ? await this.deps.client.runConfirmed(execute)
        : await execute();
    } catch (error: unknown) {
      if (!apiOwnsOutcome) {
        // Direct-dispatch tools have no API-side fence, so the failure is
        // recorded and the approval stays terminal to prevent a double run. A
        // hold is recorded with the release it paused, so a repeat names it.
        await this.attachResult(approvalId, {
          ...(readFailureHeldRelease(error) ? toMcpToolErrorResult(error) : {}),
          error: (error as Error)?.message ?? String(error),
        });
      }
      throw error;
    }

    if (apiOwnsOutcome && result.isError) {
      return result;
    }

    await this.attachResult(approvalId, { ...result });

    return result;
  }

  private attachResult(
    approvalId: string,
    result: Record<string, unknown>,
  ): Promise<void> {
    return attachApprovalResultSafely(
      this.deps.client,
      this.deps.logger,
      approvalId,
      result,
    );
  }

  /**
   * The API refused because no member approved the call, for YouTube or for a
   * brand that requires it: queue it for the member's Approve and show the
   * card. Any other failure is rethrown.
   */
  async queueMemberApprovalRefusal(
    error: unknown,
    name: string,
    args: Record<string, unknown>,
    invalidReleases: IScheduledReleaseBatchItemError[],
  ) {
    if (
      !isMemberApprovalQueueable(error, name) ||
      !isMcpApprovalRedeemable(name)
    ) {
      throw error;
    }
    const approval = await this.deps.client.createApproval(name, args);
    return this.pending(approval, args, invalidReleases);
  }

  async pending(
    approval: McpApprovalResource,
    args: Record<string, unknown>,
    invalidReleases: IScheduledReleaseBatchItemError[] = [],
  ) {
    const canResolveApproval = this.deps.listsTool('resolve_approval');
    const review = await this.scheduleReviewResult(
      approval,
      invalidReleases,
      canResolveApproval,
    );
    if (review) return review;
    const batch = await batchPendingFor(
      this.deps.client,
      approval,
      invalidReleases,
      this.deps.logger,
    );
    // The card answers through `answer_approval`, which this connection must
    // list; a connection without it keeps the review-inbox link. A scheduling
    // review whose posts could not be read gets no proof: an approve signs no
    // digest and would always fail as stale, so the inbox answers it instead.
    const proof =
      this.deps.listsTool('answer_approval') &&
      !isScheduleReviewCall(approval.toolName, approval.arguments)
        ? this.deps.cardApprovalProofs?.mint(approval.id)
        : undefined;
    const result = withApprovalCard(
      pendingApprovalResult(
        approval,
        args,
        canResolveApproval,
        batch,
        proof !== undefined,
      ),
    );
    // `_meta` reaches the card view and stays out of the model's context.
    return proof === undefined
      ? result
      : {
          ...result,
          _meta: {
            [CARD_APPROVAL_PROOF_META_KEY]: proof,
            ...this.directAnswerMeta(approval.id),
          },
        };
  }

  /**
   * The review card of posts waiting to be scheduled (#13003): every post in
   * full with its policy holds, and an Approve proof bound to a digest of
   * exactly those posts. Undefined where the client draws no card or the
   * posts cannot be read, which keeps the generic approval result.
   */
  private async scheduleReviewResult(
    approval: McpApprovalResource,
    invalidReleases: IScheduledReleaseBatchItemError[],
    canResolveApproval: boolean,
  ) {
    if (
      !this.canAnswerInCard() ||
      !isScheduleReviewCall(approval.toolName, approval.arguments)
    ) {
      return undefined;
    }
    const review = await scheduleReviewFor(
      this.deps.client.scheduler,
      approval,
      invalidReleases,
      this.deps.logger,
    );
    const proof = review
      ? this.deps.cardApprovalProofs?.mint(approval.id, review.digest)
      : undefined;
    if (!review || proof === undefined) return undefined;
    const policy = await previewPolicyHolds(
      this.deps.client,
      approval.toolName,
      approval.arguments,
      this.deps.logger,
    );
    const result = withApprovalCard(
      scheduleReviewPendingToolResult(approval, review, policy, {
        canConfirmInConversation: !namesYoutubeTarget(approval.arguments),
        canResolveApproval,
      }),
    );
    return {
      ...result,
      _meta: {
        [CARD_APPROVAL_PROOF_META_KEY]: proof,
        [SCHEDULE_REVIEW_DIGEST_META_KEY]: review.digest,
        ...this.directAnswerMeta(approval.id, review.digest),
      },
    };
  }

  /**
   * The ticket the card answers with over HTTPS instead of a host tool call
   * (#13248), beside the proof; nothing when this session has none.
   */
  private directAnswerMeta(approvalId: string, reviewDigest?: string) {
    const ticket = this.deps.cardDirectAnswers?.mint(approvalId, reviewDigest);
    return ticket ? { [CARD_DIRECT_ANSWER_META_KEY]: ticket } : {};
  }

  /** Whether this connection draws approval cards the person can answer. */
  canAnswerInCard(): boolean {
    return (
      this.deps.cardApprovalProofs !== undefined &&
      this.deps.listsTool('answer_approval')
    );
  }

  /**
   * Queue an approval and answer with its card, or run it when a reviewer
   * already approved this exact call in the Genfeed review inbox (#7340). A
   * scheduling review card that cannot be queued falls back to the
   * in-conversation confirmation (null); any other approval failure is the
   * call's failure.
   */
  async queue(
    name: string,
    args: Record<string, unknown>,
    isCardReview: boolean,
    invalidReleases: IScheduledReleaseBatchItemError[],
  ) {
    let approval: McpApprovalResource;
    try {
      approval = await this.deps.client.createApproval(name, args);
    } catch (error: unknown) {
      if (!isCardReview) throw error;
      logMcpFailure(
        this.deps.logger,
        'warn',
        `Could not queue the review card for ${name}; asking in the conversation`,
        error,
      );
      return null;
    }
    const settled = settledBatchText(approval);
    if (settled) {
      return recordedHoldResult(approval, settled) ?? textResult(settled);
    }
    if (approval.status === 'APPROVED' && !approval.result) {
      return await this.runApproved(approval);
    }
    return await this.pending(approval, args, invalidReleases);
  }

  /**
   * The person confirmed in the conversation while a review card for the same
   * posts may be open (#13003). The card is retired so the posts are scheduled
   * once: an approve already given on it runs (or reports) that approval; a
   * pending card is declined and the confirmed call runs directly; a card that
   * ran in the last few minutes is reported, not run again. Undefined lets the
   * confirmed call run. When the card cannot be looked up nothing runs, since
   * it may have scheduled the posts already.
   */
  async supersedeReviewCard(name: string, args: Record<string, unknown>) {
    let approval: McpApprovalResource | null;
    try {
      approval = await this.deps.client.createApproval(name, args, {
        isRecentRunIncluded: true,
      });
    } catch (error: unknown) {
      logMcpFailure(
        this.deps.logger,
        'warn',
        `Could not look up the review card for ${name}`,
        error,
      );
      throw new Error(
        'The review card for these posts could not be checked, so nothing was scheduled. Try again in a moment.',
      );
    }
    const settled = settledBatchText(approval);
    if (settled) {
      return recordedHoldResult(approval, settled) ?? textResult(settled);
    }
    if (approval.status === 'PENDING') {
      try {
        await this.deps.client.confirmApproval(approval.id, 'decline');
        return undefined;
      } catch (error: unknown) {
        logMcpFailure(
          this.deps.logger,
          'warn',
          'Could not retire a review card; re-reading it',
          error,
        );
        approval = await this.deps.client
          .getApproval(approval.id)
          .catch(() => null);
        if (!approval || approval.status === 'PENDING') {
          throw new Error(
            'The review card for these posts could not be closed, so nothing was scheduled. Ask the person to answer it on the card.',
          );
        }
      }
    }
    if (approval.status === 'APPROVED') {
      if (approval.result) {
        const held = recordedHoldResult(approval, RECORDED_HOLD_MESSAGE);
        if (held) return held;
        return textResult(
          'These posts were already approved and scheduled on the review card; nothing was scheduled again.',
        );
      }
      try {
        return await this.runApproved(approval);
      } catch (error: unknown) {
        if (error instanceof ApprovalAlreadyRunError) {
          return textResult(
            'These posts were already approved and scheduled on the review card; nothing was scheduled again.',
          );
        }
        throw error;
      }
    }
    return undefined;
  }
}
