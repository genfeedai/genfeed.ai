import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { McpApprovalsService } from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import { ReviewInboxDecisionService } from '@api/collections/review-inbox/services/review-inbox-decision.service';
import type { ScheduledReleaseBatchApprovalService } from '@api/collections/review-inbox/services/scheduled-release-batch-approval.service';
import type { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import type { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const user: AuthenticatedUser = {
  brandId: 'brand-1',
  id: 'auth-user',
  organizationId: 'org-1',
  userId: 'user-1',
};

const fullAccess = {
  brandIds: undefined,
  canApprovePosts: true,
  canResolveMcpApprovals: true,
  canResolveWorkflowGates: true,
};

describe('ReviewInboxDecisionService', () => {
  const prisma = {
    mcpApproval: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    workflowExecution: { findFirst: vi.fn() },
  };
  const brandAccess = { assert: vi.fn() };
  const workflowExecutor = { submitReviewGateApproval: vi.fn() };
  const mcpApprovals = { findOwned: vi.fn(), resolve: vi.fn() };
  const scheduledBatches = {
    approve: vi.fn(),
    schedule: vi.fn(),
  };
  const moduleAccess = { assertAccess: vi.fn() };
  let service: ReviewInboxDecisionService;

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.workflowExecution.findFirst.mockResolvedValue({
      workflow: { brandId: 'brand-1' },
      workflowId: 'wf-1',
    });
    workflowExecutor.submitReviewGateApproval.mockResolvedValue({
      approvedAt: '2026-10-03T00:00:00.000Z',
      status: 'approved',
    });
    mcpApprovals.findOwned.mockResolvedValue({
      arguments: {},
      toolName: 'create_post',
    });
    mcpApprovals.resolve.mockResolvedValue({
      resolvedAt: new Date('2026-10-03T00:00:00.000Z'),
    });
    service = new ReviewInboxDecisionService(
      asPrismaService(prisma),
      brandAccess as unknown as BrandAccessService,
      workflowExecutor as unknown as WorkflowExecutorService,
      mcpApprovals as unknown as McpApprovalsService,
      moduleAccess as unknown as OrganizationModuleAccessService,
      scheduledBatches as unknown as ScheduledReleaseBatchApprovalService,
    );
  });

  it('rejects ids it cannot route', async () => {
    await expect(
      service.decide(user, fullAccess, { decision: 'approve', itemId: 'x' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses to approve or reject an agent question', async () => {
    await expect(
      service.decide(user, fullAccess, {
        decision: 'approve',
        itemId: 'agent_input_request:thread-1:req-1',
      }),
    ).rejects.toThrow('Answer the agent question');
  });

  it('resolves an MCP approval through the approvals service', async () => {
    const result = await service.decide(user, fullAccess, {
      decision: 'reject',
      itemId: 'mcp_approval:apr-1',
    });

    expect(mcpApprovals.resolve).toHaveBeenCalledWith(
      'apr-1',
      'org-1',
      'decline',
      undefined,
      user,
    );
    expect(result).toEqual({
      decision: 'reject',
      id: 'mcp_approval:apr-1',
      itemId: 'mcp_approval:apr-1',
      kind: 'mcp_approval',
      resolvedAt: '2026-10-03T00:00:00.000Z',
      status: 'rejected',
    });
  });

  const schedulingBatch = {
    arguments: { releases: [{ targets: [] }, { targets: [] }] },
    toolName: 'create_scheduled_release',
  };
  const approveBatch = (canApprovePosts: boolean) =>
    service.decide(
      user,
      { ...fullAccess, canApprovePosts, canResolveMcpApprovals: false },
      {
        decision: 'approve',
        excludedIndexes: [],
        itemId: 'mcp_approval:apr-1',
      },
    );

  it('lets a creator approve a batch an agent asks to schedule', async () => {
    mcpApprovals.findOwned.mockResolvedValue(schedulingBatch);
    scheduledBatches.approve.mockResolvedValue({ resolvedAt: new Date() });
    scheduledBatches.schedule.mockResolvedValue({ created: [{}], errors: [] });

    await expect(approveBatch(true)).resolves.toMatchObject({
      scheduled: { created: 1, failed: 0 },
      status: 'approved',
    });
  });

  it('refuses a plain member to approve that batch', async () => {
    mcpApprovals.findOwned.mockResolvedValue(schedulingBatch);

    await expect(approveBatch(false)).rejects.toThrow(ForbiddenException);

    expect(scheduledBatches.approve).not.toHaveBeenCalled();
  });

  it('forbids MCP approvals below admin', async () => {
    await expect(
      service.decide(
        user,
        { ...fullAccess, canResolveMcpApprovals: false },
        { decision: 'approve', itemId: 'mcp_approval:apr-1' },
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(mcpApprovals.resolve).not.toHaveBeenCalled();
  });

  it('approves a workflow gate through the executor after brand and module checks', async () => {
    const result = await service.decide(user, fullAccess, {
      decision: 'approve',
      itemId: 'workflow_review_gate:exec-1:gate:1',
    });

    expect(prisma.workflowExecution.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'exec-1',
          isDeleted: false,
          organizationId: 'org-1',
        }),
      }),
    );
    expect(brandAccess.assert).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-1', userId: 'user-1' }),
      'brand-1',
    );
    expect(moduleAccess.assertAccess).toHaveBeenCalledWith(
      'org-1',
      'automation',
    );
    expect(workflowExecutor.submitReviewGateApproval).toHaveBeenCalledWith(
      'wf-1',
      'exec-1',
      'user-1',
      'org-1',
      'gate:1',
      true,
      undefined,
    );
    expect(result).toMatchObject({
      kind: 'workflow_review_gate',
      resolvedAt: '2026-10-03T00:00:00.000Z',
      status: 'approved',
    });
  });

  it('only resumes the run for its current task and refuses a stale second tap', async () => {
    const pendingApproval = { nodeId: 'gate', taskId: 'task' };
    const execution = {
      workflow: { brandId: 'brand-1' },
      workflowId: 'wf-1',
      result: { metadata: { pendingApproval } },
    };
    prisma.workflowExecution.findFirst.mockResolvedValue(execution);
    const submit = (taskId: string) =>
      service.decide(
        user,
        fullAccess,
        { decision: 'approve', itemId: 'workflow_review_gate:exec-1:gate' },
        { taskId, workflowId: 'wf-1' },
      );
    await expect(submit('another')).rejects.toThrow();
    await expect(submit('task')).resolves.toMatchObject({ status: 'approved' });
    prisma.workflowExecution.findFirst.mockResolvedValue({
      ...execution,
      result: { metadata: {} },
    });
    await expect(submit('task')).rejects.toThrow();
    expect(workflowExecutor.submitReviewGateApproval).toHaveBeenCalledTimes(1);
  });

  it('rejects a gate without requiring the automation module', async () => {
    workflowExecutor.submitReviewGateApproval.mockResolvedValue({
      approvedAt: '2026-10-03T00:00:00.000Z',
      status: 'rejected',
    });

    await service.decide(user, fullAccess, {
      decision: 'reject',
      itemId: 'workflow_review_gate:exec-1:gate-1',
      reason: 'Off brand',
    });

    expect(moduleAccess.assertAccess).not.toHaveBeenCalled();
    expect(workflowExecutor.submitReviewGateApproval).toHaveBeenCalledWith(
      'wf-1',
      'exec-1',
      'user-1',
      'org-1',
      'gate-1',
      false,
      'Off brand',
    );
  });

  it('returns not found for an execution outside the organization', async () => {
    prisma.workflowExecution.findFirst.mockResolvedValue(null);

    await expect(
      service.decide(user, fullAccess, {
        decision: 'approve',
        itemId: 'workflow_review_gate:exec-9:gate-1',
      }),
    ).rejects.toThrow(NotFoundException);
    expect(workflowExecutor.submitReviewGateApproval).not.toHaveBeenCalled();
  });

  it('forbids gate decisions for viewers without a reviewer role', async () => {
    await expect(
      service.decide(
        user,
        { ...fullAccess, canResolveWorkflowGates: false },
        { decision: 'approve', itemId: 'workflow_review_gate:exec-1:g' },
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  describe('decideMany', () => {
    it('decides every item and reports none failed', async () => {
      const result = await service.decideMany(user, fullAccess, {
        decision: 'approve',
        itemIds: ['mcp_approval:apr-1', 'workflow_review_gate:exec-1:gate:1'],
      });

      expect(result.failed).toEqual([]);
      expect(result.decided.map((entry) => entry.itemId)).toEqual([
        'mcp_approval:apr-1',
        'workflow_review_gate:exec-1:gate:1',
      ]);
    });

    it('reports per-item failures without aborting the rest', async () => {
      const result = await service.decideMany(
        user,
        { ...fullAccess, canResolveWorkflowGates: false },
        {
          decision: 'approve',
          itemIds: [
            'workflow_review_gate:exec-1:gate:1',
            'x',
            'mcp_approval:apr-1',
          ],
        },
      );

      expect(result.decided.map((entry) => entry.itemId)).toEqual([
        'mcp_approval:apr-1',
      ]);
      expect(result.failed.map((entry) => entry.itemId)).toEqual([
        'workflow_review_gate:exec-1:gate:1',
        'x',
      ]);
      expect(result.failed.every((entry) => entry.message.length > 0)).toBe(
        true,
      );
      expect(workflowExecutor.submitReviewGateApproval).not.toHaveBeenCalled();
      expect(mcpApprovals.resolve).toHaveBeenCalledTimes(1);
    });

    it('does not leak internal error text for non-HTTP failures', async () => {
      mcpApprovals.resolve.mockRejectedValueOnce(
        new Error('Invalid `prisma.mcpApproval.update()` invocation'),
      );

      const result = await service.decideMany(user, fullAccess, {
        decision: 'approve',
        itemIds: ['mcp_approval:apr-1', 'workflow_review_gate:exec-1:gate:1'],
      });

      expect(result.failed).toEqual([
        { itemId: 'mcp_approval:apr-1', message: 'Decision failed' },
      ]);
      expect(result.decided.map((entry) => entry.itemId)).toEqual([
        'workflow_review_gate:exec-1:gate:1',
      ]);
    });
  });

  describe('a scheduled week', () => {
    const batchApproval = {
      arguments: { releases: [{}, {}, {}] },
      toolName: 'create_scheduled_release',
    };

    beforeEach(() => {
      scheduledBatches.approve.mockReset();
      mcpApprovals.findOwned.mockResolvedValue(batchApproval);
      scheduledBatches.approve.mockResolvedValue({
        ...batchApproval,
        resolvedAt: new Date('2026-10-03T00:00:00.000Z'),
      });
    });

    it('is never approved without the reviewer naming the posts they removed', async () => {
      await expect(
        service.decide(user, fullAccess, {
          decision: 'approve',
          itemId: 'mcp_approval:apr-1',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(scheduledBatches.approve).not.toHaveBeenCalled();
      expect(mcpApprovals.resolve).not.toHaveBeenCalled();
    });

    it('is never approved by a null list of removed posts either', async () => {
      await expect(
        service.decide(user, fullAccess, {
          decision: 'approve',
          excludedIndexes: null as never,
          itemId: 'mcp_approval:apr-1',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(scheduledBatches.approve).not.toHaveBeenCalled();
      expect(mcpApprovals.resolve).not.toHaveBeenCalled();
    });

    it('is not approved when the reviewer removed every post', async () => {
      scheduledBatches.approve.mockImplementation(async () => {
        throw new BadRequestException('Every post was removed.');
      });

      await expect(
        service.decide(user, fullAccess, {
          decision: 'approve',
          excludedIndexes: [0, 1, 2],
          itemId: 'mcp_approval:apr-1',
        }),
      ).rejects.toThrow('Every post was removed.');
      expect(mcpApprovals.resolve).not.toHaveBeenCalled();
    });

    it('schedules the kept posts and reports how many were scheduled', async () => {
      scheduledBatches.schedule.mockResolvedValue({
        created: [
          { index: 0, releaseId: 'r1' },
          { index: 2, releaseId: 'r3' },
        ],
        errors: [{ index: 1, message: 'bad' }],
      });

      const result = await service.decide(user, fullAccess, {
        decision: 'approve',
        excludedIndexes: [1],
        itemId: 'mcp_approval:apr-1',
      });

      expect(result).toMatchObject({
        scheduled: { created: 2, failed: 1 },
        status: 'approved',
      });
      expect(scheduledBatches.approve).toHaveBeenCalledWith(
        batchApproval,
        [1],
        user,
      );
    });

    it('declines without scheduling anything', async () => {
      const result = await service.decide(user, fullAccess, {
        decision: 'reject',
        itemId: 'mcp_approval:apr-1',
      });

      expect(result.status).toBe('rejected');
      expect(result.scheduled).toBeUndefined();
      expect(scheduledBatches.schedule).not.toHaveBeenCalled();
    });
  });
});
