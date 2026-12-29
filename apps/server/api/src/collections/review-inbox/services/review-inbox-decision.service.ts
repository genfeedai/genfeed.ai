import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { McpApprovalsService } from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import { expireStaleMcpApprovals } from '@api/collections/mcp-approvals/utils/mcp-approval-expiry.util';
import type { ReviewInboxViewerAccess } from '@api/collections/review-inbox/review-inbox.types';
import { ScheduledReleaseBatchApprovalService } from '@api/collections/review-inbox/services/scheduled-release-batch-approval.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  type IReviewInboxBatchDecisionRequest,
  type IReviewInboxBatchDecisionResult,
  type IReviewInboxDecisionRequest,
  type IReviewInboxDecisionResult,
  parseReviewInboxItemId,
  readScheduledReleaseBatch,
  SCHEDULED_RELEASE_TOOL_NAME,
} from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';

/** Creators answer the posts an agent asks to schedule; the rest is for admins. */
function assertMayAnswerRequest(
  access: ReviewInboxViewerAccess,
  toolName: string,
): void {
  const canAnswer =
    access.canResolveMcpApprovals ||
    (access.canApprovePosts && toolName === SCHEDULED_RELEASE_TOOL_NAME);
  if (!canAnswer) {
    throw new ForbiddenException(
      'Your role cannot answer this request. Ask an owner or admin, or also a creator when it schedules posts.',
    );
  }
}

/**
 * Resolves a review inbox item through the service that owns its gate. Each
 * owner fences its own transition (the review-gate lease, the MCP approval's
 * PENDING claim), so a second decision on the same item fails instead of
 * recording twice.
 */
@Traced()
@Injectable()
export class ReviewInboxDecisionService {
  private readonly logger = new Logger(ReviewInboxDecisionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly brandAccess: BrandAccessService,
    private readonly workflowExecutor: WorkflowExecutorService,
    private readonly mcpApprovals: McpApprovalsService,
    private readonly moduleAccess: OrganizationModuleAccessService,
    private readonly scheduledBatches: ScheduledReleaseBatchApprovalService,
  ) {}

  /**
   * Decides every item through `decide`, so tenant scoping, brand access and
   * role checks apply per item. One item failing never aborts the rest; the
   * failure is reported beside the items that did resolve. Only HTTP
   * exceptions carry client-safe text; anything else (Prisma, runtime errors)
   * is logged and reported as a generic message, as the exception filters do
   * for the single-item route.
   */
  async decideMany(
    user: AuthenticatedUser,
    access: ReviewInboxViewerAccess,
    request: IReviewInboxBatchDecisionRequest,
  ): Promise<IReviewInboxBatchDecisionResult> {
    const result: IReviewInboxBatchDecisionResult = {
      decided: [],
      failed: [],
    };
    for (const itemId of request.itemIds) {
      try {
        result.decided.push(
          await this.decide(user, access, {
            decision: request.decision,
            itemId,
            reason: request.reason,
          }),
        );
      } catch (error) {
        if (!(error instanceof HttpException)) {
          this.logger.error(
            `Batch decision failed for ${itemId}`,
            error instanceof Error ? error.stack : String(error),
          );
        }
        result.failed.push({
          itemId,
          message:
            error instanceof HttpException ? error.message : 'Decision failed',
        });
      }
    }
    return result;
  }

  async decide(
    user: AuthenticatedUser,
    access: ReviewInboxViewerAccess,
    request: IReviewInboxDecisionRequest,
    linkedTask?: { taskId: string; workflowId: string },
  ): Promise<IReviewInboxDecisionResult> {
    const parsed = parseReviewInboxItemId(request.itemId);
    if (!parsed) {
      throw new BadRequestException('Unknown review inbox item');
    }
    const organizationId = user.organizationId;
    const userId = user.userId ?? user.id;
    const isApproved = request.decision === 'approve';

    if (parsed.kind === 'agent_input_request') {
      // A question is answered, not approved: the thread's own route records
      // the answer and resumes the run.
      throw new BadRequestException(
        'Answer the agent question instead of approving or rejecting it.',
      );
    }

    if (parsed.kind === 'mcp_approval') {
      // Past its expiry an approval is closed, not decided (#10134).
      await expireStaleMcpApprovals(this.prisma.mcpApproval, organizationId);
      const pending = await this.mcpApprovals.findOwned(
        parsed.approvalId,
        organizationId,
      );
      assertMayAnswerRequest(access, pending.toolName);
      const isBatch =
        readScheduledReleaseBatch(pending.toolName, pending.arguments) !== null;
      // A batch is read in full before it is approved: the reviewer's own
      // list of kept posts is what makes the approval, so a bare approve
      // (a bulk decision, an old client) never schedules a week unread.
      if (isBatch && isApproved && request.excludedIndexes == null) {
        throw new BadRequestException(
          'Open the batch and review every post before approving it.',
        );
      }
      const approval =
        isBatch && isApproved
          ? await this.scheduledBatches.approve(
              pending,
              request.excludedIndexes ?? [],
              user,
            )
          : await this.mcpApprovals.resolve(
              parsed.approvalId,
              organizationId,
              isApproved ? 'approve' : 'decline',
              undefined,
              user,
            );
      const scheduled =
        isBatch && isApproved
          ? await this.scheduledBatches.schedule(approval, user)
          : null;
      return {
        decision: request.decision,
        id: request.itemId,
        itemId: request.itemId,
        kind: parsed.kind,
        resolvedAt: (approval.resolvedAt ?? new Date()).toISOString(),
        ...(scheduled
          ? {
              scheduled: {
                created: scheduled.created.length,
                failed: scheduled.errors.length,
              },
            }
          : {}),
        status: isApproved ? 'approved' : 'rejected',
      };
    }

    if (!access.canResolveWorkflowGates) {
      throw new ForbiddenException(
        'Only organization owners, admins and creators can resolve workflow review gates',
      );
    }
    const execution = await this.prisma.workflowExecution.findFirst({
      select: {
        result: Boolean(linkedTask),
        workflow: { select: { brandId: true } },
        workflowId: true,
      },
      where: scopedWhere(organizationId, { id: parsed.executionId }),
    });
    if (!execution) {
      throw new NotFoundException('Workflow review gate');
    }
    // Task config is a pointer, never proof that this is the current gate.
    if (linkedTask) {
      const metadata = isRecord(execution.result)
        ? execution.result.metadata
        : null;
      const pending = isRecord(metadata) ? metadata.pendingApproval : null;
      if (
        execution.workflowId !== linkedTask.workflowId ||
        !isRecord(pending) ||
        pending.taskId !== linkedTask.taskId ||
        pending.nodeId !== parsed.nodeId
      ) {
        throw new BadRequestException(
          'This task is not the pending workflow review.',
        );
      }
    }
    if (execution.workflow.brandId) {
      await this.brandAccess.assert(
        {
          apiKeyId: user.apiKeyId,
          isApiKey: user.isApiKey,
          organizationId,
          scopes: user.scopes,
          userId,
        },
        execution.workflow.brandId,
      );
    }
    // Approval resumes the run; rejection only closes it, so it stays open
    // even when automation is no longer available to the organization.
    if (isApproved) {
      await this.moduleAccess.assertAccess(organizationId, 'automation');
    }
    const result = await this.workflowExecutor.submitReviewGateApproval(
      execution.workflowId,
      parsed.executionId,
      userId,
      organizationId,
      parsed.nodeId,
      isApproved,
      request.reason,
    );
    return {
      decision: request.decision,
      id: request.itemId,
      itemId: request.itemId,
      kind: parsed.kind,
      resolvedAt: result.approvedAt,
      status: result.status,
    };
  }
}
