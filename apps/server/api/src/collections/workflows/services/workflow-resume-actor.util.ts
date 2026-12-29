import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { WorkflowExecutionDocument } from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import { readStoredBrandLimit } from '@api/collections/workflow-executions/services/run-brand-limit.util';
import { SYSTEM_WORKFLOW_PRINCIPAL_ID } from '@api/collections/workflows/system-workflow.contract';
import {
  isActiveManager,
  readActingForOwner,
} from '@api/collections/workflows/utils/scheduled-run-actor.util';
import { scopedWhere } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { readRecord, readString } from '@genfeedai/utils/data/extract.util';
import { runAcrossBrands } from '@libs/prisma/brand-limit.context';

const NON_WHITESPACE_CHAR_PATTERN = /\S/;

/** Require the persisted run actor without changing its opaque identity. */
export function requireRecordedWorkflowActor(
  executionId: string,
  userId: unknown,
): string {
  if (typeof userId !== 'string' || !NON_WHITESPACE_CHAR_PATTERN.test(userId)) {
    throw new Error(
      `Workflow execution ${executionId} has no recorded actor; resume is blocked.`,
    );
  }
  return userId;
}

const REVOKED_WORKFLOW_ACTOR_REASON =
  'its recorded actor is no longer an active member of the organization.';

const LOST_WORKFLOW_BRAND_REASON =
  'the person it runs for no longer has access to a brand this run works in.';

const buildResumeRefusal = (executionId: string, reason: string): string =>
  `Workflow execution ${executionId} was not resumed: ${reason}`;

/** Reason recorded on an execution whose recorded actor lost organization access. */
export function buildRevokedWorkflowActorMessage(executionId: string): string {
  return buildResumeRefusal(executionId, REVOKED_WORKFLOW_ACTOR_REASON);
}

/** Reason recorded on an execution whose recorded actor lost one of its brands. */
export function buildLostWorkflowBrandMessage(executionId: string): string {
  return buildResumeRefusal(executionId, LOST_WORKFLOW_BRAND_REASON);
}

/** Whether a recorded execution error is a deliberate refusal to resume. */
export function isResumeRefusalMessage(message: unknown): boolean {
  return (
    typeof message === 'string' &&
    message.startsWith('Workflow execution ') &&
    [REVOKED_WORKFLOW_ACTOR_REASON, LOST_WORKFLOW_BRAND_REASON].some((reason) =>
      message.endsWith(` was not resumed: ${reason}`),
    )
  );
}

type ResumedExecution = Pick<WorkflowExecutionDocument, 'id' | 'workflowId'> &
  Partial<Pick<WorkflowExecutionDocument, 'metadata' | 'result' | 'status'>>;

/**
 * Resume paths continue as the actor recorded on the execution row, long after
 * the run started. Membership is re-checked at resume time so a removed member
 * cannot keep spending the organization's credits or writing under their
 * identity, and so are the brands the run works in (#14732). The hidden system principal is a platform identity, not a member.
 */
export class WorkflowActorMembershipVerifier {
  private readonly brandAccess: BrandAccessService;

  constructor(private readonly prisma: PrismaService) {
    this.brandAccess = new BrandAccessService(prisma);
  }

  async isActiveMember(
    organizationId: string,
    userId: string,
  ): Promise<boolean> {
    if (userId === SYSTEM_WORKFLOW_PRINCIPAL_ID) {
      return true;
    }
    if (!NON_WHITESPACE_CHAR_PATTERN.test(organizationId)) {
      return false;
    }
    const member = await this.prisma.member.findFirst({
      select: { id: true },
      where: {
        isActive: true,
        isDeleted: false,
        organizationId,
        userId,
      },
    });
    return member !== null;
  }

  /**
   * Why a recorded run may not continue as its actor, undefined when it may.
   * Somebody standing in for the owner also needs the role they were picked
   * for.
   */
  async findResumeRefusal(
    execution: ResumedExecution,
    organizationId: string,
    userId: string,
  ): Promise<string | undefined> {
    if (
      !(await this.isActiveMember(organizationId, userId)) ||
      (readActingForOwner(execution.result) !== undefined &&
        !(await isActiveManager(this.prisma, organizationId, userId)))
    ) {
      return buildRevokedWorkflowActorMessage(execution.id);
    }
    // Whoever answers a review may themselves be held to some brands; the
    // answer here is about the actor.
    return (await runAcrossBrands(() =>
      this.hasLostBrand(execution, organizationId, userId),
    ))
      ? buildLostWorkflowBrandMessage(execution.id)
      : undefined;
  }

  /**
   * A run is stopped, not narrowed, once any of its brands is gone: it would
   * otherwise finish with fewer rights than it started with. A run that has
   * not begun is only held to the brands stored on it.
   */
  private async hasLostBrand(
    execution: ResumedExecution,
    organizationId: string,
    userId: string,
  ): Promise<boolean> {
    if (userId === SYSTEM_WORKFLOW_PRINCIPAL_ID) return false;
    const limit = await this.brandAccess.memberBrandLimit({
      organizationId,
      userId,
    });
    if (!limit) return false;
    const { metadata } = execution;
    const brandIds = [...(readStoredBrandLimit(metadata)?.brandIds ?? [])];
    if (String(execution.status) !== WorkflowExecutionStatus.PENDING) {
      const workflow = await this.prisma.workflow.findFirst({
        select: { brandId: true },
        where: scopedWhere(organizationId, { id: execution.workflowId }),
      });
      const runBrandId =
        readString(readRecord(metadata).brandId) ?? workflow?.brandId;
      if (runBrandId) brandIds.push(runBrandId);
    }
    return brandIds.some((brandId) => !limit.brandIds.includes(brandId));
  }
}
