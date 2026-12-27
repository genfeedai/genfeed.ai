import { ReviewGateNotificationService } from '@api/collections/workflows/services/review-gate-notification.service';
import { RetiredWorkflowExecutionError } from '@api/collections/workflows/services/workflow-executor-document.service';
import { buildRevokedWorkflowActorMessage } from '@api/collections/workflows/services/workflow-resume-actor.util';
import { WorkflowReviewGateService } from '@api/collections/workflows/services/workflow-review-gate.service';
import {
  ActivityKey,
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
  WorkflowStatus,
} from '@genfeedai/contracts';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const WORKFLOW_ID = 'workflow-1';
const EXECUTION_ID = 'execution-1';
const ORGANIZATION_ID = 'org-1';
const NODE_ID = 'review-gate-node';

function buildExecution(overrides: Record<string, unknown> = {}) {
  return {
    completedAt: null,
    id: EXECUTION_ID,
    metadata: {
      pendingApproval: {
        autoApproveIfNoResponse: true,
        nodeId: NODE_ID,
        notifyChannels: [],
        requestedAt: new Date().toISOString(),
        timeoutHours: 1,
      },
    },
    nodeResults: [],
    startedAt: new Date('2026-08-28T10:00:00.000Z'),
    status: WorkflowExecutionStatus.RUNNING,
    userId: 'execution-user-1',
    workflowId: WORKFLOW_ID,
    workflowVersionId: 'workflow-version-1',
    ...overrides,
  };
}

describe('WorkflowReviewGateService — atomic gate claim', () => {
  let executionsService: {
    claimPendingReviewGate: ReturnType<typeof vi.fn>;
    completePendingReviewGateClaim: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    releasePendingReviewGateClaim: ReturnType<typeof vi.fn>;
    updateExecutionMetadata: ReturnType<typeof vi.fn>;
    updateNodeResult: ReturnType<typeof vi.fn>;
  };
  let finalizer: {
    finalizeExecution: ReturnType<typeof vi.fn>;
    mapRunResultToExecutionStatus: ReturnType<typeof vi.fn>;
  };
  let documentService: {
    findPinnedWorkflow: ReturnType<typeof vi.fn>;
    getWorkflowLabel: ReturnType<typeof vi.fn>;
    normalizeWorkflowDocument: ReturnType<typeof vi.fn>;
  };
  let actorMembership: { findResumeRefusal: ReturnType<typeof vi.fn> };
  let service: WorkflowReviewGateService;

  beforeEach(() => {
    actorMembership = { findResumeRefusal: vi.fn() };
    executionsService = {
      claimPendingReviewGate: vi.fn().mockResolvedValue(true),
      completePendingReviewGateClaim: vi.fn().mockResolvedValue(true),
      findOne: vi.fn().mockResolvedValue(buildExecution()),
      releasePendingReviewGateClaim: vi.fn().mockResolvedValue(true),
      updateExecutionMetadata: vi.fn().mockResolvedValue(null),
      updateNodeResult: vi.fn().mockResolvedValue(null),
    };
    finalizer = {
      finalizeExecution: vi.fn().mockResolvedValue({
        id: EXECUTION_ID,
        metadata: {},
      }),
      mapRunResultToExecutionStatus: vi
        .fn()
        .mockReturnValue(WorkflowExecutionStatus.COMPLETED),
    };
    documentService = {
      findPinnedWorkflow: vi.fn().mockResolvedValue({
        id: WORKFLOW_ID,
        label: 'Test Workflow',
      }),
      getWorkflowLabel: vi.fn().mockReturnValue('Test Workflow'),
      normalizeWorkflowDocument: vi.fn().mockImplementation((doc) => doc),
    };
    service = new WorkflowReviewGateService(
      {} as never,
      executionsService as never,
      documentService as never,
      {} as never,
      {
        clearEtaPlan: vi.fn(),
        extractEtaFromMetadata: vi.fn(),
        publishWorkflowStatus: vi.fn(),
        publishWorkflowTaskUpdate: vi.fn(),
      } as never,
      finalizer as never,
      actorMembership as never,
    );
  });

  it.each(['human', 'timeout'] as const)(
    'keeps the recorded generation actor distinct from the %s reviewer',
    async (reviewer) => {
      const actor = ' recorded-review-actor ';
      executionsService.findOne.mockResolvedValue(
        buildExecution({ userId: actor }),
      );
      const doc = {
        id: WORKFLOW_ID,
        userId: 'creator',
        organizationId: ORGANIZATION_ID,
      };
      documentService.findPinnedWorkflow.mockResolvedValue(doc);
      const engine = {
        convertToExecutableWorkflow: vi.fn((workflow) => ({
          ...workflow,
          nodes: [],
          edges: [],
        })),
        applyRuntimeInputValues: vi.fn((_doc, workflow) => workflow),
      };
      const continueGraph = vi.fn().mockResolvedValue({ status: 'running' });
      finalizer.mapRunResultToExecutionStatus.mockReturnValue(
        WorkflowExecutionStatus.RUNNING,
      );
      const mounted = new WorkflowReviewGateService(
        engine as never,
        executionsService as never,
        documentService as never,
        {
          collectDownstreamNodeIds: vi.fn().mockReturnValue(['publish']),
        } as never,
        {} as never,
        finalizer as never,
        actorMembership as never,
        undefined,
        continueGraph,
      );
      if (reviewer === 'human') {
        const result = await mounted.submitReviewGateApproval(
          WORKFLOW_ID,
          EXECUTION_ID,
          'human-reviewer',
          ORGANIZATION_ID,
          NODE_ID,
          true,
        );
        expect(result.approvedBy).toBe('human-reviewer');
      } else
        await mounted.resolveTimedOutReviewGate(
          WORKFLOW_ID,
          EXECUTION_ID,
          ORGANIZATION_ID,
          NODE_ID,
        );
      expect(continueGraph).toHaveBeenCalledWith(
        expect.objectContaining({
          workflow: expect.objectContaining({ userId: actor }),
          triggerEvent: expect.objectContaining({ userId: actor }),
        }),
      );
      expect(executionsService.updateExecutionMetadata).toHaveBeenCalledWith(
        EXECUTION_ID,
        expect.objectContaining({
          lastApproval: expect.objectContaining({
            approvedBy: reviewer === 'human' ? 'human-reviewer' : 'system',
          }),
        }),
      );
      expect(doc.userId).toBe('creator');
    },
  );

  it('signs the approved media again when the review outlived its presigned URLs', async () => {
    const stale =
      'https://bucket.s3.us-west-1.amazonaws.com/thumbnails/cover.jpg?X-Amz-Signature=old';
    const fresh =
      'https://bucket.s3.us-west-1.amazonaws.com/thumbnails/cover.jpg?X-Amz-Signature=new';
    executionsService.findOne.mockResolvedValue(
      buildExecution({
        metadata: {
          pendingApproval: {
            autoApproveIfNoResponse: false,
            nodeId: NODE_ID,
            notifyChannels: [],
            rawMedia: [stale],
            requestedAt: new Date().toISOString(),
            timeoutHours: 1,
          },
        },
      }),
    );
    documentService.findPinnedWorkflow.mockResolvedValue({
      id: WORKFLOW_ID,
      organizationId: ORGANIZATION_ID,
      userId: 'creator',
    });
    const refresh = vi.fn(async (urls: string[]) => urls.map(() => fresh));
    finalizer.mapRunResultToExecutionStatus.mockReturnValue(
      WorkflowExecutionStatus.RUNNING,
    );
    const mounted = new WorkflowReviewGateService(
      {
        applyRuntimeInputValues: vi.fn((_doc, workflow) => workflow),
        convertToExecutableWorkflow: vi.fn((workflow) => ({
          ...workflow,
          edges: [],
          nodes: [],
        })),
      } as never,
      executionsService as never,
      documentService as never,
      {
        collectDownstreamNodeIds: vi.fn().mockReturnValue(['publish']),
      } as never,
      {} as never,
      finalizer as never,
      actorMembership as never,
      undefined,
      vi.fn().mockResolvedValue({ status: 'running' }),
      refresh,
    );

    await mounted.submitReviewGateApproval(
      WORKFLOW_ID,
      EXECUTION_ID,
      'human-reviewer',
      ORGANIZATION_ID,
      NODE_ID,
      true,
    );

    expect(refresh).toHaveBeenCalledExactlyOnceWith([stale]);
    expect(executionsService.updateNodeResult).toHaveBeenCalledWith(
      EXECUTION_ID,
      expect.objectContaining({
        output: expect.objectContaining({ outputMedia: [fresh] }),
      }),
    );
  });

  it.each([undefined, null, 42, {}, '', '  \t'])(
    'blocks review approval with invalid recorded actor %j before hydration or claim',
    async (actor) => {
      executionsService.findOne.mockResolvedValue(
        buildExecution({ userId: actor }),
      );
      await expect(
        service.submitReviewGateApproval(
          WORKFLOW_ID,
          EXECUTION_ID,
          'human-reviewer',
          ORGANIZATION_ID,
          NODE_ID,
          true,
        ),
      ).rejects.toThrow(EXECUTION_ID);
      expect(documentService.findPinnedWorkflow).not.toHaveBeenCalled();
      expect(executionsService.claimPendingReviewGate).not.toHaveBeenCalled();
      expect(executionsService.updateNodeResult).not.toHaveBeenCalled();
      expect(finalizer.finalizeExecution).not.toHaveBeenCalled();
    },
  );

  it('surfaces an invalid timeout actor instead of treating corruption as a claim race', async () => {
    executionsService.findOne.mockResolvedValue(
      buildExecution({ userId: null }),
    );
    await expect(
      service.resolveTimedOutReviewGate(
        WORKFLOW_ID,
        EXECUTION_ID,
        ORGANIZATION_ID,
        NODE_ID,
      ),
    ).rejects.toThrow(EXECUTION_ID);
    expect(executionsService.claimPendingReviewGate).not.toHaveBeenCalled();
    expect(finalizer.finalizeExecution).not.toHaveBeenCalled();
  });

  it('rejects a human approval when the gate was already claimed by another resolver', async () => {
    executionsService.claimPendingReviewGate.mockResolvedValue(false);

    await expect(
      service.submitReviewGateApproval(
        WORKFLOW_ID,
        EXECUTION_ID,
        'user-1',
        ORGANIZATION_ID,
        NODE_ID,
        false,
        'not good enough',
      ),
    ).rejects.toThrow(BadRequestException);

    expect(executionsService.claimPendingReviewGate).toHaveBeenCalledWith(
      EXECUTION_ID,
      NODE_ID,
      expect.any(String),
    );
    // Losing the claim must short-circuit before any resolution writes.
    expect(executionsService.updateNodeResult).not.toHaveBeenCalled();
    expect(finalizer.finalizeExecution).not.toHaveBeenCalled();
  });

  it('returns a client error when the pinned workflow was retired', async () => {
    documentService.findPinnedWorkflow.mockRejectedValue(
      new RetiredWorkflowExecutionError(WORKFLOW_ID, 'workflow-version-1'),
    );

    await expect(
      service.submitReviewGateApproval(
        WORKFLOW_ID,
        EXECUTION_ID,
        'user-1',
        ORGANIZATION_ID,
        NODE_ID,
        true,
      ),
    ).rejects.toMatchObject({
      message:
        'Workflow workflow-1 is retired and cannot resume pinned version workflow-version-1',
      status: 400,
    });
    expect(executionsService.claimPendingReviewGate).not.toHaveBeenCalled();
  });

  it('returns null from the timeout sweep when a human wins the claim race', async () => {
    executionsService.claimPendingReviewGate.mockResolvedValue(false);

    const resolution = await service.resolveTimedOutReviewGate(
      WORKFLOW_ID,
      EXECUTION_ID,
      ORGANIZATION_ID,
      NODE_ID,
    );

    expect(resolution).toBeNull();
    expect(executionsService.updateNodeResult).not.toHaveBeenCalled();
  });

  it.each(['human', 'timeout'] as const)(
    'allows exactly one resolution when %s wins a human/timeout race',
    async (winner) => {
      executionsService.findOne.mockResolvedValue(
        buildExecution({
          metadata: {
            pendingApproval: {
              autoApproveIfNoResponse: false,
              nodeId: NODE_ID,
              notifyChannels: [],
              requestedAt: new Date().toISOString(),
              timeoutHours: 1,
            },
          },
        }),
      );

      let releaseWinner!: () => void;
      const winnerCanFinish = new Promise<void>((resolve) => {
        releaseWinner = resolve;
      });
      executionsService.claimPendingReviewGate
        .mockImplementationOnce(async () => {
          await winnerCanFinish;
          return true;
        })
        .mockResolvedValueOnce(false);

      const resolveAsHuman = () =>
        service.submitReviewGateApproval(
          WORKFLOW_ID,
          EXECUTION_ID,
          'user-1',
          ORGANIZATION_ID,
          NODE_ID,
          false,
          'needs changes',
        );
      const resolveAsTimeout = () =>
        service.resolveTimedOutReviewGate(
          WORKFLOW_ID,
          EXECUTION_ID,
          ORGANIZATION_ID,
          NODE_ID,
        );

      const winningResolution =
        winner === 'human' ? resolveAsHuman() : resolveAsTimeout();
      await vi.waitFor(() =>
        expect(executionsService.claimPendingReviewGate).toHaveBeenCalledTimes(
          1,
        ),
      );

      const losingResolution =
        winner === 'human' ? resolveAsTimeout() : resolveAsHuman();
      void losingResolution.catch(() => undefined);
      await vi.waitFor(() =>
        expect(executionsService.claimPendingReviewGate).toHaveBeenCalledTimes(
          2,
        ),
      );
      releaseWinner();

      const [winningResult, losingResult] = await Promise.allSettled([
        winningResolution,
        losingResolution,
      ]);

      expect(winningResult).toMatchObject({
        status: 'fulfilled',
        value:
          winner === 'human'
            ? expect.objectContaining({ status: 'rejected' })
            : expect.objectContaining({ resolution: 'rejected' }),
      });
      if (winner === 'human') {
        expect(losingResult).toMatchObject({
          status: 'fulfilled',
          value: null,
        });
      } else {
        expect(losingResult).toMatchObject({
          reason: expect.any(BadRequestException),
          status: 'rejected',
        });
      }
      expect(executionsService.updateNodeResult).toHaveBeenCalledTimes(1);
      expect(finalizer.finalizeExecution).toHaveBeenCalledTimes(1);
      expect(
        executionsService.completePendingReviewGateClaim,
      ).toHaveBeenCalledTimes(1);
    },
  );

  describe('recorded actor removed from the organization (#5892)', () => {
    it('fails the run and denies a human approval without resuming the graph', async () => {
      actorMembership.findResumeRefusal.mockResolvedValue(
        buildRevokedWorkflowActorMessage(EXECUTION_ID),
      );

      await expect(
        service.submitReviewGateApproval(
          WORKFLOW_ID,
          EXECUTION_ID,
          'reviewer-1',
          ORGANIZATION_ID,
          NODE_ID,
          true,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(actorMembership.findResumeRefusal).toHaveBeenCalledWith(
        expect.objectContaining({ workflowId: WORKFLOW_ID }),
        ORGANIZATION_ID,
        'execution-user-1',
      );
      expect(executionsService.updateNodeResult).toHaveBeenCalledWith(
        EXECUTION_ID,
        expect.objectContaining({
          error: expect.stringContaining('no longer an active member'),
          status: WorkflowExecutionStatus.FAILED,
        }),
      );
      expect(finalizer.finalizeExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          finalStatus: WorkflowExecutionStatus.FAILED,
        }),
      );
      expect(finalizer.mapRunResultToExecutionStatus).not.toHaveBeenCalled();
      expect(
        executionsService.completePendingReviewGateClaim,
      ).toHaveBeenCalled();
      expect(
        executionsService.releasePendingReviewGateClaim,
      ).not.toHaveBeenCalled();
    });

    it('fails the run instead of auto-approving on timeout', async () => {
      actorMembership.findResumeRefusal.mockResolvedValue(
        buildRevokedWorkflowActorMessage(EXECUTION_ID),
      );

      const resolution = await service.resolveTimedOutReviewGate(
        WORKFLOW_ID,
        EXECUTION_ID,
        ORGANIZATION_ID,
        NODE_ID,
      );

      expect(resolution).toEqual({
        executionId: EXECUTION_ID,
        nodeId: NODE_ID,
        resolution: 'rejected',
      });
      expect(finalizer.finalizeExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          finalStatus: WorkflowExecutionStatus.FAILED,
        }),
      );
      expect(finalizer.mapRunResultToExecutionStatus).not.toHaveBeenCalled();
    });

    it('still lets a reviewer reject the paused run', async () => {
      actorMembership.findResumeRefusal.mockResolvedValue(
        buildRevokedWorkflowActorMessage(EXECUTION_ID),
      );

      const result = await service.submitReviewGateApproval(
        WORKFLOW_ID,
        EXECUTION_ID,
        'reviewer-1',
        ORGANIZATION_ID,
        NODE_ID,
        false,
        'not good enough',
      );

      expect(result.status).toBe('rejected');
      expect(result.rejectionReason).toBe('not good enough');
    });
  });

  it.each([
    {
      finalStatus: WorkflowExecutionStatus.COMPLETED,
      isApproved: true,
      resolution: 'approved',
    },
    {
      finalStatus: WorkflowExecutionStatus.FAILED,
      isApproved: false,
      resolution: 'rejected',
    },
  ])(
    'closes the inbox task in the run organization when an expired gate is $resolution',
    async ({ finalStatus, isApproved, resolution }) => {
      const closeReviewed = vi.fn().mockResolvedValue(undefined);
      const notifier = new ReviewGateNotificationService(
        { error: vi.fn(), warn: vi.fn() } as never,
        {} as never,
        {} as never,
        {} as never,
        { get: () => ({ closeReviewed }) } as never,
      );
      executionsService.findOne.mockResolvedValue(
        buildExecution({
          metadata: {
            pendingApproval: {
              autoApproveIfNoResponse: isApproved,
              nodeId: NODE_ID,
              notifyChannels: ['task-inbox'],
              requestedAt: new Date(0).toISOString(),
              taskId: 'task-1',
              timeoutHours: 1,
            },
          },
          organizationId: ORGANIZATION_ID,
        }),
      );
      const mounted = new WorkflowReviewGateService(
        {
          applyRuntimeInputValues: vi.fn((_doc, workflow) => workflow),
          convertToExecutableWorkflow: vi.fn((workflow) => ({
            ...workflow,
            edges: [],
            nodes: [],
          })),
        } as never,
        executionsService as never,
        documentService as never,
        { collectDownstreamNodeIds: vi.fn().mockReturnValue([]) } as never,
        {
          clearEtaPlan: vi.fn(),
          extractEtaFromMetadata: vi.fn(),
          publishWorkflowStatus: vi.fn(),
          publishWorkflowTaskUpdate: vi.fn(),
        } as never,
        finalizer as never,
        actorMembership as never,
        notifier,
      );

      await expect(
        mounted.resolveTimedOutReviewGate(
          WORKFLOW_ID,
          EXECUTION_ID,
          ORGANIZATION_ID,
          NODE_ID,
        ),
      ).resolves.toMatchObject({ resolution });

      expect(closeReviewed).toHaveBeenCalledWith(
        ORGANIZATION_ID,
        'task-1',
        isApproved,
      );
      expect(finalizer.finalizeExecution).toHaveBeenCalledWith(
        expect.objectContaining({ finalStatus }),
      );
    },
  );

  it('resolves a rejection normally when the claim succeeds', async () => {
    const result = await service.submitReviewGateApproval(
      WORKFLOW_ID,
      EXECUTION_ID,
      'user-1',
      ORGANIZATION_ID,
      NODE_ID,
      false,
      'not good enough',
    );

    expect(result.status).toBe('rejected');
    expect(executionsService.claimPendingReviewGate).toHaveBeenCalledWith(
      EXECUTION_ID,
      NODE_ID,
      expect.any(String),
    );
    expect(executionsService.updateNodeResult).toHaveBeenCalledTimes(1);
    expect(finalizer.finalizeExecution).toHaveBeenCalledTimes(1);
  });

  it('previews the first of several media items and keeps all of them, with the caption, on the approved handles', async () => {
    const slides = [1, 2, 3].map((n) => `https://cdn.example/slide-${n}.png`);
    const execution = buildExecution();
    executionsService.findOne.mockResolvedValue({
      ...execution,
      metadata: {
        pendingApproval: {
          ...execution.metadata.pendingApproval,
          inputMedia: slides[0],
          rawCaption: 'shot list',
          rawMedia: slides,
        },
      },
    });
    const engine = {
      convertToExecutableWorkflow: vi.fn((workflow) => ({
        ...workflow,
        nodes: [],
        edges: [],
      })),
      applyRuntimeInputValues: vi.fn((_doc, workflow) => workflow),
    };
    const continueGraph = vi.fn().mockResolvedValue({ status: 'running' });
    finalizer.mapRunResultToExecutionStatus.mockReturnValue(
      WorkflowExecutionStatus.RUNNING,
    );
    const mounted = new WorkflowReviewGateService(
      engine as never,
      executionsService as never,
      documentService as never,
      {
        collectDownstreamNodeIds: vi.fn().mockReturnValue(['publish']),
      } as never,
      {} as never,
      finalizer as never,
      actorMembership as never,
      undefined,
      continueGraph,
    );

    await mounted.submitReviewGateApproval(
      WORKFLOW_ID,
      EXECUTION_ID,
      'user-1',
      ORGANIZATION_ID,
      NODE_ID,
      true,
    );

    const stored = executionsService.updateNodeResult.mock.calls[0]?.[1]
      .output as Record<string, unknown>;
    expect(stored).toMatchObject({
      caption: 'shot list',
      inputMedia: slides[0],
      inputMediaUrls: slides,
      media: slides,
      outputCaption: 'shot list',
      outputMedia: slides,
    });
    const cache = continueGraph.mock.calls[0]?.[0].nodeOutputCache as Record<
      string,
      unknown
    >;
    expect(cache[NODE_ID]).toEqual({ caption: 'shot list', media: slides });
  });

  it('preserves an explicit audio preview type through a review decision', async () => {
    const execution = buildExecution();
    executionsService.findOne.mockResolvedValue({
      ...execution,
      metadata: {
        pendingApproval: {
          ...execution.metadata.pendingApproval,
          inputMedia: 'https://cdn.example/extensionless-background',
          rawMedia: {
            id: 'background',
            audioUrl: 'https://cdn.example/extensionless-background',
          },
        },
      },
    });
    await service.submitReviewGateApproval(
      WORKFLOW_ID,
      EXECUTION_ID,
      'user-1',
      ORGANIZATION_ID,
      NODE_ID,
      false,
    );
    expect(executionsService.updateNodeResult).toHaveBeenCalledWith(
      EXECUTION_ID,
      expect.objectContaining({
        output: expect.objectContaining({ inputType: 'audio' }),
      }),
    );
  });

  it('keeps a reusable system workflow active when one execution is rejected', async () => {
    executionsService.findOne.mockResolvedValue(
      buildExecution({
        metadata: {
          isSystemAction: true,
          pendingApproval: {
            autoApproveIfNoResponse: false,
            nodeId: NODE_ID,
            notifyChannels: [],
            requestedAt: new Date().toISOString(),
            timeoutHours: 1,
          },
        },
      }),
    );

    await service.submitReviewGateApproval(
      WORKFLOW_ID,
      EXECUTION_ID,
      'user-1',
      ORGANIZATION_ID,
      NODE_ID,
      false,
      'regenerate the hook',
    );

    expect(finalizer.finalizeExecution).toHaveBeenCalledWith(
      expect.objectContaining({ workflowStatus: WorkflowStatus.ACTIVE }),
    );
  });

  describe('a workflow that runs on a schedule', () => {
    const lastStep = () =>
      new WorkflowReviewGateService(
        {
          applyRuntimeInputValues: vi.fn((_doc, workflow) => workflow),
          convertToExecutableWorkflow: vi.fn((workflow) => ({
            ...workflow,
            edges: [],
            nodes: [],
          })),
        } as never,
        executionsService as never,
        documentService as never,
        { collectDownstreamNodeIds: vi.fn().mockReturnValue([]) } as never,
        {
          clearEtaPlan: vi.fn(),
          extractEtaFromMetadata: vi.fn(),
          publishWorkflowStatus: vi.fn(),
          publishWorkflowTaskUpdate: vi.fn(),
        } as never,
        finalizer as never,
        actorMembership as never,
      );

    it.each([
      ['approved', WorkflowExecutionTrigger.SCHEDULED, WorkflowStatus.ACTIVE],
      ['refused', WorkflowExecutionTrigger.SCHEDULED, WorkflowStatus.ACTIVE],
      ['refused', WorkflowExecutionTrigger.EVENT, WorkflowStatus.ACTIVE],
      ['refused', WorkflowExecutionTrigger.MANUAL, WorkflowStatus.FAILED],
      ['approved', WorkflowExecutionTrigger.MANUAL, WorkflowStatus.COMPLETED],
    ])(
      'after a draft is %s in a %s run, the workflow is %s',
      async (decision, trigger, workflowStatus) => {
        executionsService.findOne.mockResolvedValue(
          buildExecution({ trigger }),
        );

        await lastStep().submitReviewGateApproval(
          WORKFLOW_ID,
          EXECUTION_ID,
          'user-1',
          ORGANIZATION_ID,
          NODE_ID,
          decision === 'approved',
        );

        expect(finalizer.finalizeExecution).toHaveBeenCalledWith(
          expect.objectContaining({ workflowStatus }),
        );
      },
    );

    it('starts again after a review nobody answered', async () => {
      executionsService.findOne.mockResolvedValue(
        buildExecution({
          metadata: {
            pendingApproval: {
              autoApproveIfNoResponse: false,
              nodeId: NODE_ID,
              notifyChannels: [],
              requestedAt: new Date().toISOString(),
              timeoutHours: 1,
            },
          },
          trigger: WorkflowExecutionTrigger.SCHEDULED,
        }),
      );

      await lastStep().resolveTimedOutReviewGate(
        WORKFLOW_ID,
        EXECUTION_ID,
        ORGANIZATION_ID,
        NODE_ID,
      );

      expect(finalizer.finalizeExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          finalStatus: WorkflowExecutionStatus.FAILED,
          workflowStatus: WorkflowStatus.ACTIVE,
        }),
      );
    });
  });

  it('tells the owner a review is waiting when the step names no channel', async () => {
    const record = vi.fn().mockResolvedValue(undefined);
    const paused = new WorkflowReviewGateService(
      {} as never,
      executionsService as never,
      documentService as never,
      {} as never,
      {
        emitEvent: vi.fn(),
        trackNodeResult: vi.fn().mockResolvedValue({ progress: 50 }),
        updateExecutionEta: vi.fn(),
      } as never,
      finalizer as never,
      actorMembership as never,
      new ReviewGateNotificationService(
        { error: vi.fn(), warn: vi.fn() } as never,
        {} as never,
        { record } as never,
        {} as never,
        {} as never,
      ),
    );

    await paused.pauseForReviewGate({
      completedNodes: new Set(),
      executionId: EXECUTION_ID,
      inputs: new Map([['caption', 'Draft caption']]),
      node: { id: NODE_ID, label: 'Review', type: 'reviewGate' },
      nodeResults: new Map(),
      options: { workflowLabel: 'Daily post' },
      skippedNodes: new Set(),
      startedAt: new Date(),
      totalCreditsUsed: 0,
      userId: 'owner-1',
      workflow: {
        edges: [],
        id: WORKFLOW_ID,
        nodes: [],
        organizationId: ORGANIZATION_ID,
      } as never,
    });

    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        key: ActivityKey.WORKFLOW_REVIEW_REQUESTED,
        userId: 'owner-1',
        value: 'Daily post',
      }),
    );
  });

  it('releases the gate claim when finalization fails so approval can retry', async () => {
    finalizer.finalizeExecution.mockRejectedValueOnce(
      new Error('temporary finalizer failure'),
    );

    await expect(
      service.submitReviewGateApproval(
        WORKFLOW_ID,
        EXECUTION_ID,
        'user-1',
        ORGANIZATION_ID,
        NODE_ID,
        false,
      ),
    ).rejects.toThrow('temporary finalizer failure');

    const claimToken =
      executionsService.claimPendingReviewGate.mock.calls[0]?.[2];
    expect(
      executionsService.releasePendingReviewGateClaim,
    ).toHaveBeenCalledWith(EXECUTION_ID, NODE_ID, claimToken);
    expect(
      executionsService.completePendingReviewGateClaim,
    ).not.toHaveBeenCalled();
  });
});
