import type { WorkflowExecutionJobData } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { buildRevokedWorkflowActorMessage } from '@api/collections/workflows/services/workflow-resume-actor.util';
import { getActionOriginContext } from '@api/index';
import { ActionOrigin, WorkflowExecutionStatus } from '@genfeedai/contracts';
import {
  PLATFORM_SYSTEM_WORKFLOW_QUEUE,
  WORKFLOW_BACKGROUND_QUEUE,
  WORKFLOW_EXECUTION_QUEUE,
} from '@genfeedai/contracts/queue';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';
import { HttpException, HttpStatus } from '@nestjs/common';
import { WorkflowExecutionProcessor } from '@workers/processors/api/collections/workflows/services/workflow-execution.processor';
import { DelayedError, UnrecoverableError } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';

function createMockExecutorService() {
  return {
    findHeldClaimExpiry: vi.fn().mockResolvedValue(null),
    continueExistingExecution: vi.fn().mockResolvedValue({
      executionId: 'exec-1',
      nodeResults: [],
      startedAt: new Date(),
      status: WorkflowExecutionStatus.COMPLETED,
      totalCreditsUsed: 0,
      workflowId: 'wf-1',
    }),
    handleTriggerEvent: vi.fn().mockResolvedValue([
      {
        executionId: 'exec-1',
        nodeResults: [],
        startedAt: new Date(),
        status: WorkflowExecutionStatus.COMPLETED,
        totalCreditsUsed: 0,
        workflowId: 'wf-1',
      },
    ]),
    resumeAfterDelay: vi.fn().mockResolvedValue({
      executionId: 'exec-1',
      nodeResults: [],
      startedAt: new Date(),
      status: WorkflowExecutionStatus.COMPLETED,
      totalCreditsUsed: 0,
      workflowId: 'wf-1',
    }),
  };
}

function createMockQueueService() {
  return {
    queueDelayedResume: vi.fn().mockResolvedValue('job-123'),
    queueTriggerEvent: vi.fn().mockResolvedValue('job-456'),
    runWithQueuedOrganizationModule: vi.fn(
      async (_data: WorkflowExecutionJobData, work: () => Promise<unknown>) =>
        work(),
    ),
  };
}

function createMockSchedulerService() {
  return {
    executeScheduledWorkflow: vi.fn().mockResolvedValue(undefined),
  };
}

function createMockSystemWorkflowRunner() {
  return {
    getRegisteredFailureWorkflow: vi.fn().mockReturnValue(undefined),
    terminalFailures: { settle: vi.fn().mockResolvedValue(false) },
    runWithStoredWorkflowModule: vi.fn(
      async (_input: unknown, work: () => Promise<unknown>) => work(),
    ),
    runWithRegisteredWorkflowModule: vi.fn(
      async (_input: unknown, work: () => Promise<unknown>) => work(),
    ),
    runWorkflow: vi.fn().mockResolvedValue({
      provenance: {
        executionId: 'exec-failure',
        workflowId: 'wf-failure',
        workflowLabel: 'Failure workflow',
      },
      result: { status: 'failed' },
    }),
    startWorkflow: vi.fn().mockResolvedValue({
      execution: {
        executionId: 'exec-system',
        nodeResults: [],
        startedAt: new Date(),
        status: WorkflowExecutionStatus.COMPLETED,
        totalCreditsUsed: 0,
        workflowId: 'wf-system',
      },
      provenance: {
        executionId: 'exec-system',
        workflowId: 'wf-system',
        workflowLabel: 'System workflow',
      },
      userId: 'user-1',
    }),
  };
}

/** Stands in for the executions table and its unique idempotency key. */
function createKeyedExecutions() {
  const ids: string[] = [];
  const byKey = new Map<string, string>();
  return {
    ids,
    start(key?: string) {
      const existing = key ? byKey.get(key) : undefined;
      if (existing) return existing;
      const executionId = `exec-${ids.length + 1}`;
      ids.push(executionId);
      if (key) byKey.set(key, executionId);
      return executionId;
    },
  };
}

function createMockWorkflowExecutions() {
  return {
    cancelExecution: vi.fn().mockResolvedValue(true),
  };
}

function createMockJob(
  data: WorkflowExecutionJobData,
  overrides: Record<string, unknown> = {},
) {
  return {
    attemptsMade: 0,
    data,
    id: 'job-1',
    name: data.type,
    queueName: WORKFLOW_EXECUTION_QUEUE,
    opts: { attempts: 1 },
    timestamp: 1_800_000_000_000,
    updateData: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('WorkflowExecutionProcessor', () => {
  let processor: WorkflowExecutionProcessor;
  let mockLogger: MockLogger;
  let mockExecutor: ReturnType<typeof createMockExecutorService>;
  let mockQueue: ReturnType<typeof createMockQueueService>;
  let mockScheduler: ReturnType<typeof createMockSchedulerService>;
  let mockScheduledConversationRunner: {
    executeScheduledFire: ReturnType<typeof vi.fn>;
  };
  let mockSystemWorkflowRunner: ReturnType<
    typeof createMockSystemWorkflowRunner
  >;
  let mockWorkflowExecutions: ReturnType<typeof createMockWorkflowExecutions>;

  beforeEach(() => {
    mockLogger = createMockLogger();
    mockExecutor = createMockExecutorService();
    mockQueue = createMockQueueService();
    mockScheduler = createMockSchedulerService();
    mockScheduledConversationRunner = {
      executeScheduledFire: vi.fn().mockResolvedValue(undefined),
    };
    mockSystemWorkflowRunner = createMockSystemWorkflowRunner();
    mockWorkflowExecutions = createMockWorkflowExecutions();

    processor = new (
      WorkflowExecutionProcessor as unknown as new (
        ...args: unknown[]
      ) => WorkflowExecutionProcessor
    )(
      mockLogger,
      mockExecutor,
      mockQueue,
      mockScheduler,
      mockSystemWorkflowRunner,
      mockWorkflowExecutions,
      mockScheduledConversationRunner,
    );
  });

  describe('module revocation', () => {
    it('blocks an old delay with no module envelope before resume or another queue write', async () => {
      mockSystemWorkflowRunner.runWithStoredWorkflowModule.mockRejectedValueOnce(
        new Error('Automation disabled'),
      );
      const delayResumeData = {
        executionId: 'old-execution',
        workflowId: 'old-workflow',
        organizationId: 'org-1',
        userId: 'user-1',
        delayNodeId: 'delay-1',
        remainingNodeIds: ['publish'],
        nodeOutputCache: {},
        triggerEvent: {
          type: 'manual',
          platform: 'manual',
          organizationId: 'org-1',
          userId: 'user-1',
          data: {},
        },
      };
      await expect(
        processor.process(
          createMockJob({ type: 'delay-resume', delayResumeData }) as never,
        ),
      ).rejects.toThrow('Automation disabled');
      expect(
        mockSystemWorkflowRunner.runWithStoredWorkflowModule,
      ).toHaveBeenCalledWith(delayResumeData, expect.any(Function));
      expect(mockExecutor.resumeAfterDelay).not.toHaveBeenCalled();
      expect(mockQueue.queueDelayedResume).not.toHaveBeenCalled();
    });

    it('checks static module ownership on a legacy job before resuming its existing execution', async () => {
      mockSystemWorkflowRunner.runWithRegisteredWorkflowModule.mockRejectedValueOnce(
        new Error('Messages disabled'),
      );
      const job = createMockJob({
        type: 'system-run',
        systemRun: {
          input: {
            actionType: 'social.inbox.outbound.send-dm',
            canonicalId: 'social.inbox.outbound.send-dm',
            organizationId: 'org-1',
            source: 'legacy',
          },
          priorExecution: {
            executionId: 'old-execution',
            status: WorkflowExecutionStatus.RUNNING,
            userId: 'user-1',
            workflowId: 'old-workflow',
            workflowLabel: 'Send DM',
          },
          failureWorkflow: { canonicalId: 'failed-message' },
        },
      });
      await expect(processor.process(job as never)).rejects.toThrow(
        'Messages disabled',
      );
      expect(
        mockSystemWorkflowRunner.runWithRegisteredWorkflowModule,
      ).toHaveBeenCalledWith(job.data.systemRun?.input, expect.any(Function));
      expect(mockExecutor.continueExistingExecution).not.toHaveBeenCalled();
      expect(mockSystemWorkflowRunner.startWorkflow).not.toHaveBeenCalled();
      expect(job.updateData).not.toHaveBeenCalled();
      expect(mockSystemWorkflowRunner.runWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          canonicalId: 'failed-message',
          organizationId: 'org-1',
        }),
      );
    });

    it('blocks execution and runs registered failure compensation after revocation', async () => {
      mockQueue.runWithQueuedOrganizationModule.mockRejectedValueOnce(
        new Error('Module disabled'),
      );
      const job = createMockJob({
        type: 'system-run',
        organizationModuleContext: {
          organizationId: 'org-1',
          moduleId: 'clipper',
        },
        systemRun: {
          input: {
            actionType: 'clip-generate',
            canonicalId: 'clip-generate',
            organizationId: 'org-1',
            source: 'web',
          },
          failureWorkflow: { canonicalId: 'clip-failed' },
        },
      });
      await expect(processor.process(job as never)).rejects.toThrow(
        'Module disabled',
      );
      expect(mockSystemWorkflowRunner.startWorkflow).not.toHaveBeenCalled();
      expect(mockSystemWorkflowRunner.runWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          canonicalId: 'clip-failed',
          organizationId: 'org-1',
        }),
      );
    });

    it.each(['missing', 'altered'] as const)(
      'uses registered Motion compensation for a legacy %s failure payload',
      async (kind) => {
        mockQueue.runWithQueuedOrganizationModule.mockRejectedValueOnce(
          new Error('Motion disabled'),
        );
        const input = {
          actionType: 'visual-code.execute',
          canonicalId: 'visual-code.execute',
          organizationId: 'org-1',
          userId: 'user-1',
          source: 'visual-code',
          inputValues: {
            job: {
              revisionId: 'revision-1',
              organizationId: 'org-1',
              brandId: 'brand-1',
              userId: 'user-1',
            },
          },
        };
        mockSystemWorkflowRunner.getRegisteredFailureWorkflow.mockReturnValue({
          canonicalId: 'visual-code.failure',
          inputValues: input.inputValues,
        });
        const job = createMockJob(
          {
            type: 'system-run',
            systemRun: {
              input,
              ...(kind === 'altered'
                ? {
                    failureWorkflow: {
                      canonicalId: 'attacker',
                      inputValues: { job: 'foreign' },
                    },
                  }
                : {}),
              priorExecution: {
                executionId: 'motion-execution',
                status: WorkflowExecutionStatus.PENDING,
                userId: 'user-1',
                workflowId: 'motion-workflow',
                workflowLabel: 'Motion',
              },
            },
          },
          { id: 'system-workflow-motion-execution' },
        );
        await expect(processor.process(job as never)).rejects.toThrow(
          'Motion disabled',
        );
        expect(
          mockSystemWorkflowRunner.getRegisteredFailureWorkflow,
        ).toHaveBeenCalledWith(input);
        expect(mockSystemWorkflowRunner.runWorkflow).toHaveBeenCalledWith({
          canonicalId: 'visual-code.failure',
          actionType: 'visual-code.failure',
          inputValues: {
            ...input.inputValues,
            workflowError: 'Motion disabled',
          },
          metadata: {
            failedCanonicalId: 'visual-code.execute',
            failedJobId: 'system-workflow-motion-execution',
          },
          idempotencyKey:
            'queued-system-failure:workflow-execution:system-workflow-motion-execution:1800000000000',
          organizationId: 'org-1',
          userId: 'user-1',
          source: 'workflow-failure:visual-code.execute',
        });
        expect(mockSystemWorkflowRunner.startWorkflow).not.toHaveBeenCalled();
        expect(mockExecutor.continueExistingExecution).not.toHaveBeenCalled();
        expect(job.updateData).not.toHaveBeenCalled();
      },
    );

    it('blocks a revoked delayed resume before the executor can fire another node', async () => {
      mockQueue.runWithQueuedOrganizationModule.mockRejectedValueOnce(
        new Error('Module disabled'),
      );
      await expect(
        processor.process(createMockJob({ type: 'delay-resume' }) as never),
      ).rejects.toThrow('Module disabled');
      expect(mockExecutor.resumeAfterDelay).not.toHaveBeenCalled();
    });
  });

  describe('process - system workflow jobs', () => {
    describe('expiry before pickup (#5634)', () => {
      const input = {
        actionType: 'agent.autopilot.proactive',
        canonicalId: 'agent.autopilot.proactive',
        organizationId: 'org-1',
        source: 'platform-workflow-schedule',
      };
      const priorExecution = {
        executionId: 'exec-pending',
        status: WorkflowExecutionStatus.PENDING,
        userId: 'user-1',
        workflowId: 'wf-1',
        workflowLabel: 'Proactive',
      };

      it('cancels a run that waited past its expiry without executing it', async () => {
        const result = await processor.process(
          createMockJob({
            systemRun: { expiresAt: Date.now() - 1, input, priorExecution },
            type: 'system-run',
          }) as never,
        );

        expect(result).toEqual({
          executionId: 'exec-pending',
          status: WorkflowExecutionStatus.CANCELLED,
        });
        expect(mockWorkflowExecutions.cancelExecution).toHaveBeenCalledWith(
          'exec-pending',
          'org-1',
        );
        expect(mockSystemWorkflowRunner.startWorkflow).not.toHaveBeenCalled();
      });

      it('runs a job that is still within its expiry', async () => {
        await processor.process(
          createMockJob({
            systemRun: {
              expiresAt: Date.now() + 60_000,
              input,
              priorExecution,
            },
            type: 'system-run',
          }) as never,
        );

        expect(mockWorkflowExecutions.cancelExecution).not.toHaveBeenCalled();
      });

      it('never drops a retry, whatever its age', async () => {
        await processor.process(
          createMockJob(
            {
              systemRun: { expiresAt: Date.now() - 1, input, priorExecution },
              type: 'system-run',
            },
            { attemptsMade: 1 },
          ) as never,
        );

        expect(mockWorkflowExecutions.cancelExecution).not.toHaveBeenCalled();
      });

      it('drops an expired cron sweep that has no execution row yet', async () => {
        const result = await processor.process(
          createMockJob({
            systemRun: { expiresAt: Date.now() - 1, input },
            type: 'system-run',
          }) as never,
        );

        expect(result).toEqual({
          executionId: undefined,
          status: WorkflowExecutionStatus.CANCELLED,
        });
        expect(mockWorkflowExecutions.cancelExecution).not.toHaveBeenCalled();
        expect(mockSystemWorkflowRunner.startWorkflow).not.toHaveBeenCalled();
      });

      it('never drops a stalled re-pickup, which may already have a row', async () => {
        await processor.process(
          createMockJob(
            {
              systemRun: { expiresAt: Date.now() - 1, input },
              type: 'system-run',
            },
            { attemptsStarted: 2 },
          ) as never,
        );

        expect(mockWorkflowExecutions.cancelExecution).not.toHaveBeenCalled();
        expect(mockSystemWorkflowRunner.startWorkflow).toHaveBeenCalled();
      });

      it('never drops a run that already started', async () => {
        await processor.process(
          createMockJob({
            systemRun: {
              expiresAt: Date.now() - 1,
              input,
              priorExecution: {
                ...priorExecution,
                status: WorkflowExecutionStatus.RUNNING,
              },
            },
            type: 'system-run',
          }) as never,
        );

        expect(mockWorkflowExecutions.cancelExecution).not.toHaveBeenCalled();
      });
    });

    describe('module access denial', () => {
      const input = {
        actionType: 'social.inbox.outbound.send-dm',
        canonicalId: 'social.inbox.outbound.send-dm',
        organizationId: 'org-1',
        source: 'platform-workflow-schedule',
      };
      const priorExecution = {
        executionId: 'exec-pending',
        status: WorkflowExecutionStatus.PENDING,
        userId: 'user-1',
        workflowId: 'wf-1',
        workflowLabel: 'Send DM',
      };
      const denied = () =>
        new HttpException(
          {
            code: 'ORGANIZATION_MODULE_SUBSCRIPTION_REQUIRED',
            moduleId: 'messages',
          },
          HttpStatus.FORBIDDEN,
        );
      const systemJob = (hasFailureWorkflow = true) =>
        createMockJob({
          systemRun: {
            ...(hasFailureWorkflow
              ? { failureWorkflow: { canonicalId: 'failed-message' } }
              : {}),
            input,
            priorExecution,
          },
          type: 'system-run',
        });

      it('skips a run the module gate refuses, with its classification and no compensation', async () => {
        mockSystemWorkflowRunner.runWithRegisteredWorkflowModule.mockRejectedValueOnce(
          denied(),
        );

        const result = await processor.process(systemJob() as never);

        expect(result).toEqual({
          executionId: 'exec-pending',
          status: WorkflowExecutionStatus.CANCELLED,
        });
        expect(mockWorkflowExecutions.cancelExecution).toHaveBeenCalledWith(
          'exec-pending',
          'org-1',
        );
        expect(mockLogger.warn).toHaveBeenCalledWith(
          expect.stringContaining('skipped module-denied'),
          expect.objectContaining({
            denialCode: 'ORGANIZATION_MODULE_SUBSCRIPTION_REQUIRED',
            moduleId: 'messages',
            organizationId: 'org-1',
          }),
        );
        expect(mockSystemWorkflowRunner.runWorkflow).not.toHaveBeenCalled();
        expect(mockSystemWorkflowRunner.startWorkflow).not.toHaveBeenCalled();
      });

      it('still retries a 503 when module access cannot be verified', async () => {
        mockSystemWorkflowRunner.runWithRegisteredWorkflowModule.mockRejectedValueOnce(
          new HttpException(
            { code: 'ORGANIZATION_MODULE_UNAVAILABLE', moduleId: 'messages' },
            HttpStatus.SERVICE_UNAVAILABLE,
          ),
        );

        await expect(
          processor.process(systemJob(false) as never),
        ).rejects.not.toBeInstanceOf(UnrecoverableError);
        expect(mockWorkflowExecutions.cancelExecution).not.toHaveBeenCalled();
      });

      it('fails a 403 raised inside a run that already started instead of skipping it', async () => {
        mockExecutor.continueExistingExecution.mockRejectedValueOnce(denied());
        mockSystemWorkflowRunner.startWorkflow.mockRejectedValueOnce(denied());

        await expect(
          processor.process(systemJob(false) as never),
        ).rejects.toBeInstanceOf(UnrecoverableError);
        expect(mockWorkflowExecutions.cancelExecution).not.toHaveBeenCalled();
        expect(mockLogger.warn).not.toHaveBeenCalledWith(
          expect.stringContaining('skipped module-denied'),
          expect.anything(),
        );
      });

      it('does not mistake another 403 for a module denial', async () => {
        mockSystemWorkflowRunner.runWithRegisteredWorkflowModule.mockRejectedValueOnce(
          new HttpException('Forbidden', HttpStatus.FORBIDDEN),
        );

        await expect(
          processor.process(systemJob(false) as never),
        ).rejects.toBeInstanceOf(UnrecoverableError);
        expect(mockWorkflowExecutions.cancelExecution).not.toHaveBeenCalled();
      });
    });

    describe('revoked recorded actor', () => {
      const input = {
        actionType: 'analytics-sync',
        canonicalId: 'analytics-sync',
        organizationId: 'org-1',
        source: 'platform-workflow-schedule',
      };
      const revokedJob = () =>
        createMockJob({
          systemRun: {
            failureWorkflow: { canonicalId: 'failed-sync' },
            input,
            priorExecution: {
              executionId: 'exec-pending',
              status: WorkflowExecutionStatus.PENDING,
              userId: 'user-gone',
              workflowId: 'wf-1',
              workflowLabel: 'Analytics sync',
            },
          },
          type: 'system-run',
        });
      const failedWith = (error: string) => ({
        error,
        executionId: 'exec-pending',
        nodeResults: [],
        startedAt: new Date(),
        status: WorkflowExecutionStatus.FAILED,
        totalCreditsUsed: 0,
        workflowId: 'wf-1',
      });

      it('records the executor refusal as a skipped run instead of an unrecoverable failure', async () => {
        mockExecutor.continueExistingExecution.mockResolvedValueOnce(
          failedWith(buildRevokedWorkflowActorMessage('exec-pending')),
        );

        await expect(
          processor.process(revokedJob() as never),
        ).resolves.toMatchObject({
          executionId: 'exec-pending',
          status: WorkflowExecutionStatus.FAILED,
        });
        expect(mockLogger.warn).toHaveBeenCalledWith(
          expect.stringContaining('recorded actor lost organization access'),
          expect.objectContaining({
            canonicalId: 'analytics-sync',
            executionId: 'exec-pending',
            organizationId: 'org-1',
          }),
        );
        expect(mockSystemWorkflowRunner.runWorkflow).not.toHaveBeenCalled();
      });

      it('still fails an ordinary executor failure terminally with compensation', async () => {
        mockExecutor.continueExistingExecution.mockResolvedValueOnce(
          failedWith('Nodes failed: provider rejected the request'),
        );

        await expect(
          processor.process(revokedJob() as never),
        ).rejects.toBeInstanceOf(UnrecoverableError);
        expect(mockSystemWorkflowRunner.runWorkflow).toHaveBeenCalled();
      });
    });

    it.each([
      WORKFLOW_EXECUTION_QUEUE,
      WORKFLOW_BACKGROUND_QUEUE,
      PLATFORM_SYSTEM_WORKFLOW_QUEUE,
    ])('schedules the first system-workflow delay on %s', async (queueName) => {
      const delayData = {
        delayNodeId: 'delay-1',
        executionId: 'exec-system',
        workflowId: 'wf-system',
        organizationId: 'org-1',
        userId: 'user-1',
        remainingNodeIds: ['next'],
        triggerEvent: {
          type: 'manual',
          platform: 'manual',
          data: {},
          organizationId: 'org-1',
          userId: 'user-1',
        },
        nodeOutputCache: { 'delay-1': { delayMs: 5000 } },
      };
      mockSystemWorkflowRunner.startWorkflow.mockResolvedValueOnce({
        execution: {
          _delayJobData: delayData,
          executionId: 'exec-system',
          nodeResults: [],
          startedAt: new Date(),
          status: WorkflowExecutionStatus.RUNNING,
          totalCreditsUsed: 0,
          workflowId: 'wf-system',
        },
        provenance: {
          executionId: 'exec-system',
          workflowId: 'wf-system',
          workflowLabel: 'System workflow',
        },
        userId: 'user-1',
      });
      await processor.process(
        createMockJob(
          {
            type: 'system-run',
            systemRun: {
              input: {
                actionType: 'clipper.factory',
                canonicalId: 'clipper.factory',
                organizationId: 'org-1',
                source: 'clipper-analysis-completion',
              },
            },
          },
          { queueName },
        ) as never,
      );
      expect(mockQueue.queueDelayedResume).toHaveBeenCalledWith(
        delayData,
        5000,
        queueName,
      );
    });

    it('resolves the queued canonical identity through the system workflow runner', async () => {
      const input = {
        actionType: 'clipper-continuity',
        canonicalId: 'clipper-continuity:v1:1',
        organizationId: 'org-1',
        source: 'clipper-generation-completion',
      };

      await expect(
        processor.process(
          createMockJob({
            systemRun: { input },
            type: 'system-run',
          }) as never,
        ),
      ).resolves.toEqual({
        executionId: 'exec-system',
        status: WorkflowExecutionStatus.COMPLETED,
        workflowId: 'wf-system',
      });
      expect(mockSystemWorkflowRunner.startWorkflow).toHaveBeenCalledWith({
        ...input,
        idempotencyKey:
          'queued-system-run:workflow-execution:job-1:1800000000000',
      });
    });

    it('accepts a durable review-gate pause without projecting failure', async () => {
      mockSystemWorkflowRunner.startWorkflow.mockResolvedValueOnce({
        execution: {
          executionId: 'exec-paused',
          nodeResults: [],
          startedAt: new Date(),
          status: WorkflowExecutionStatus.RUNNING,
          totalCreditsUsed: 0,
          workflowId: 'wf-system',
        },
        provenance: {
          executionId: 'exec-paused',
          workflowId: 'wf-system',
          workflowLabel: 'Clip factory',
        },
        userId: 'user-1',
      });
      const input = {
        actionType: 'clipper.factory',
        canonicalId: 'clipper.factory',
        organizationId: 'org-1',
        source: 'clipper-analysis-completion',
      };

      await expect(
        processor.process(
          createMockJob({
            systemRun: {
              input,
            },
            type: 'system-run',
          }) as never,
        ),
      ).resolves.toEqual({
        executionId: 'exec-paused',
        status: WorkflowExecutionStatus.RUNNING,
        workflowId: 'wf-system',
      });
    });

    it('runs a precreated parent execution on the first queue attempt', async () => {
      const input = {
        actionType: 'campaign.reply.execute-target',
        canonicalId: 'campaign.reply.execute-target',
        organizationId: 'org-1',
        source: 'workflow.for-each',
        userId: 'user-1',
      };
      mockExecutor.continueExistingExecution.mockResolvedValueOnce({
        executionId: 'exec-prior',
        nodeResults: [],
        startedAt: new Date(),
        status: WorkflowExecutionStatus.COMPLETED,
        totalCreditsUsed: 0,
        workflowId: 'wf-system',
      });

      await expect(
        processor.process(
          createMockJob(
            {
              systemRun: {
                input,
                priorExecution: {
                  executionId: 'exec-prior',
                  status: WorkflowExecutionStatus.PENDING,
                  userId: 'user-1',
                  workflowId: 'wf-system',
                  workflowLabel: 'Campaign reply',
                },
              },
              type: 'system-run',
            },
            { attemptsMade: 0 },
          ) as never,
        ),
      ).resolves.toMatchObject({
        executionId: 'exec-prior',
        status: WorkflowExecutionStatus.COMPLETED,
      });
      expect(mockSystemWorkflowRunner.startWorkflow).not.toHaveBeenCalled();
      expect(mockExecutor.continueExistingExecution).toHaveBeenCalledWith(
        'exec-prior',
        expect.objectContaining({
          organizationId: 'org-1',
          userId: 'user-1',
        }),
      );
    });

    it('does not compensate a failed workflow before its terminal queue attempt', async () => {
      mockSystemWorkflowRunner.startWorkflow.mockRejectedValueOnce(
        new Error('QA provider ETIMEDOUT'),
      );
      const input = {
        actionType: 'clipper-continuity',
        canonicalId: 'clipper.continuity',
        organizationId: 'org-1',
        source: 'clipper-generation-completion',
        userId: 'user-1',
      };

      await expect(
        processor.process(
          createMockJob(
            {
              systemRun: {
                failureWorkflow: {
                  canonicalId: 'clipper.continuity.failure',
                  inputValues: { projectId: 'project-1' },
                },
                input,
              },
              type: 'system-run',
            },
            { opts: { attempts: 2 } },
          ) as never,
        ),
      ).rejects.toThrow('QA provider ETIMEDOUT');
      expect(mockSystemWorkflowRunner.runWorkflow).not.toHaveBeenCalled();
      expect(
        mockSystemWorkflowRunner.getRegisteredFailureWorkflow,
      ).not.toHaveBeenCalled();
    });

    it('runs registered failure compensation on the terminal queue attempt', async () => {
      mockSystemWorkflowRunner.startWorkflow.mockRejectedValueOnce(
        new Error('QA failed'),
      );
      const input = {
        actionType: 'clipper-continuity',
        canonicalId: 'clipper.continuity',
        organizationId: 'org-1',
        source: 'clipper-generation-completion',
        userId: 'user-1',
      };

      await expect(
        processor.process(
          createMockJob(
            {
              systemRun: {
                failureWorkflow: {
                  canonicalId: 'clipper.continuity.failure',
                  inputValues: {
                    projectId: 'project-1',
                    workflowError: 'stale queued error',
                  },
                },
                input,
              },
              type: 'system-run',
            },
            { attemptsMade: 1, opts: { attempts: 2 } },
          ) as never,
        ),
      ).rejects.toThrow('QA failed');
      expect(mockSystemWorkflowRunner.runWorkflow).toHaveBeenCalledWith({
        actionType: 'clipper.continuity.failure',
        canonicalId: 'clipper.continuity.failure',
        inputValues: { projectId: 'project-1', workflowError: 'QA failed' },
        metadata: {
          failedCanonicalId: 'clipper.continuity',
          failedJobId: 'job-1',
        },
        idempotencyKey:
          'queued-system-failure:workflow-execution:job-1:1800000000000',
        organizationId: 'org-1',
        source: 'workflow-failure:clipper.continuity',
        userId: 'user-1',
      });
    });

    describe('when compensation also fails (#6655)', () => {
      const input = {
        actionType: 'clipper.analysis',
        canonicalId: 'clipper.analysis',
        inputValues: { job: { orgId: 'org-1', projectId: 'project-1' } },
        organizationId: 'org-1',
        source: 'clipper-analysis',
        userId: 'user-1',
      };
      const job = () =>
        createMockJob({
          systemRun: {
            failureWorkflow: {
              canonicalId: 'clipper.analysis.failure',
              inputValues: input.inputValues,
            },
            input,
          },
          type: 'system-run',
        });

      beforeEach(() => {
        mockSystemWorkflowRunner.startWorkflow.mockRejectedValueOnce(
          new Error('Action contract input validation failed [action=x]'),
        );
        mockSystemWorkflowRunner.runWorkflow.mockRejectedValueOnce(
          new Error('Action contract input validation failed [action=y]'),
        );
      });

      it('settles the owned record through the last resort and reports it once', async () => {
        mockSystemWorkflowRunner.terminalFailures.settle.mockResolvedValueOnce(
          true,
        );

        await expect(processor.process(job() as never)).rejects.toThrow(
          'System workflow clipper.analysis and registered failure workflow clipper.analysis.failure both failed',
        );

        expect(
          mockSystemWorkflowRunner.terminalFailures.settle,
        ).toHaveBeenCalledWith(
          input,
          'Action contract input validation failed [action=x]',
        );
        expect(mockLogger.error).toHaveBeenCalledWith(
          'WorkflowExecutionProcessor workflow and failure workflow both failed',
          expect.any(AggregateError),
          {
            canonicalId: 'clipper.analysis',
            failureCanonicalId: 'clipper.analysis.failure',
            isSettled: true,
            jobId: 'job-1',
            organizationId: 'org-1',
          },
        );
      });

      it('still fails the job terminally when the last resort throws', async () => {
        mockSystemWorkflowRunner.terminalFailures.settle.mockRejectedValueOnce(
          new Error('database unavailable'),
        );

        await expect(processor.process(job() as never)).rejects.toThrow(
          'both failed',
        );

        expect(mockLogger.error).toHaveBeenCalledWith(
          'WorkflowExecutionProcessor terminal failure settlement failed',
          expect.any(Error),
          { canonicalId: 'clipper.analysis', jobId: 'job-1' },
        );
        expect(mockLogger.error).toHaveBeenCalledWith(
          'WorkflowExecutionProcessor workflow and failure workflow both failed',
          expect.any(AggregateError),
          expect.objectContaining({ isSettled: false }),
        );
      });
    });

    describe('agent turn stopped by a user prerequisite', () => {
      const INSUFFICIENT =
        'Nodes failed: infer-turn: Insufficient credits. You need at least 1 credits for a-model.';
      const turnInput = {
        actionType: 'agent.turn.execute',
        canonicalId: 'agent.turn.execute',
        organizationId: 'org-1',
        source: 'agent-turn',
        userId: 'user-1',
      };

      function mockFailedRun(error: string) {
        mockSystemWorkflowRunner.startWorkflow.mockResolvedValueOnce({
          execution: {
            error,
            executionId: 'exec-failed',
            nodeResults: [],
            startedAt: new Date(),
            status: WorkflowExecutionStatus.FAILED,
            totalCreditsUsed: 0,
            workflowId: 'wf-1',
          },
          provenance: {
            executionId: 'exec-failed',
            workflowId: 'wf-1',
            workflowLabel: 'Agent turn',
          },
          userId: 'user-1',
        });
      }

      const turnJob = (canonicalId = 'agent.turn.execute') =>
        createMockJob(
          {
            systemRun: { input: { ...turnInput, canonicalId } },
            type: 'system-run',
          },
          { attemptsMade: 0, opts: { attempts: 3 } },
        );

      it('completes the job with a warning instead of reporting an error', async () => {
        mockFailedRun(INSUFFICIENT);

        await expect(processor.process(turnJob() as never)).resolves.toEqual({
          executionId: 'exec-failed',
          status: WorkflowExecutionStatus.FAILED,
          workflowId: 'wf-1',
        });
        expect(mockLogger.warn).toHaveBeenCalledWith(
          expect.stringContaining('insufficient credits'),
          expect.objectContaining({ organizationId: 'org-1' }),
        );
        expect(mockLogger.error).not.toHaveBeenCalled();
      });

      it.each([
        [
          'infer-turn',
          'The model Example was retired. Pick a new model, then run it again.',
        ],
        [
          'execute',
          'The model Example was retired. Pick a new model, then run it again.',
        ],
        [
          'execute',
          'Select a brand before generating. Pass brandId from get_brands; the first organization brand is not used automatically.',
        ],
      ])(
        'retains the failed turn without retrying a required choice: %s %s',
        async (node, reason) => {
          const failure = `Nodes failed: ${node}: ${reason}`;
          mockFailedRun(failure);
          await expect(
            processor.process(turnJob() as never),
          ).resolves.toMatchObject({
            status: WorkflowExecutionStatus.FAILED,
            executionId: 'exec-failed',
          });
          expect(mockLogger.warn).toHaveBeenCalled();
          mockFailedRun(`${failure}, fail-turn: thread missing`);
          await expect(
            processor.process(turnJob() as never),
          ).rejects.toBeInstanceOf(UnrecoverableError);
        },
      );

      it('still fails a turn whose node failed for another reason', async () => {
        mockFailedRun(
          'Nodes failed: infer-turn: provider rejected the request',
        );

        await expect(
          processor.process(turnJob() as never),
        ).rejects.toBeInstanceOf(UnrecoverableError);
      });

      it('still fails a turn where another node failed besides the credit check', async () => {
        mockFailedRun(`${INSUFFICIENT}, fail-turn: thread missing`);

        await expect(
          processor.process(turnJob() as never),
        ).rejects.toBeInstanceOf(UnrecoverableError);
      });

      it('still fails any other workflow with the same message', async () => {
        mockFailedRun(INSUFFICIENT);

        await expect(
          processor.process(turnJob('agent.autopilot.proactive') as never),
        ).rejects.toBeInstanceOf(UnrecoverableError);
      });
    });

    describe('scheduled publish that lost its claim to another run', () => {
      const CLAIMED =
        'Nodes failed: claim-publish: Publish approval is already claimed by another run.';
      const NOT_QUEUED =
        'Nodes failed: claim-publish: Publish approval is not queued.';

      function mockFailedRun(error: string) {
        mockSystemWorkflowRunner.startWorkflow.mockResolvedValueOnce({
          execution: {
            error,
            executionId: 'exec-lost',
            nodeResults: [],
            startedAt: new Date(),
            status: WorkflowExecutionStatus.FAILED,
            totalCreditsUsed: 0,
            workflowId: 'wf-1',
          },
          provenance: {
            executionId: 'exec-lost',
            workflowId: 'wf-1',
            workflowLabel: 'Scheduled post',
          },
          userId: 'user-1',
        });
      }

      const publishJob = (canonicalId = 'scheduled-post.publish') =>
        createMockJob(
          {
            systemRun: {
              input: {
                actionType: canonicalId,
                canonicalId,
                organizationId: 'org-1',
                source: 'scheduled-post',
                userId: 'user-1',
              },
            },
            type: 'system-run',
          },
          { attemptsMade: 0, opts: { attempts: 3 } },
        );

      it('completes the job with a warning and no failure compensation', async () => {
        mockFailedRun(CLAIMED);

        await expect(processor.process(publishJob() as never)).resolves.toEqual(
          {
            executionId: 'exec-lost',
            status: WorkflowExecutionStatus.FAILED,
            workflowId: 'wf-1',
          },
        );
        expect(mockLogger.warn).toHaveBeenCalledWith(
          expect.stringContaining('claimed by another run'),
          expect.objectContaining({ organizationId: 'org-1' }),
        );
        expect(mockLogger.error).not.toHaveBeenCalled();
        expect(mockSystemWorkflowRunner.runWorkflow).not.toHaveBeenCalled();
      });

      it('still fails a publish whose approval is not queued', async () => {
        mockFailedRun(NOT_QUEUED);

        await expect(
          processor.process(publishJob() as never),
        ).rejects.toBeInstanceOf(UnrecoverableError);
      });

      it('still fails any other workflow with the same message', async () => {
        mockFailedRun(CLAIMED);

        await expect(
          processor.process(publishJob('agent.autopilot.proactive') as never),
        ).rejects.toBeInstanceOf(UnrecoverableError);
      });

      describe.each([
        ['an approval that is not queued', NOT_QUEUED],
        [
          'a post held by brand policy',
          'Nodes failed: claim-publish: This post is held: it breaks the brand Policy.',
        ],
      ])('refused on purpose: %s', (_name, message) => {
        const jobWithCompensation = () =>
          createMockJob(
            {
              systemRun: {
                failureWorkflow: { canonicalId: 'scheduled-post.fail' },
                input: {
                  actionType: 'scheduled-post.publish',
                  canonicalId: 'scheduled-post.publish',
                  organizationId: 'org-1',
                  source: 'scheduled-post',
                  userId: 'user-1',
                },
              },
              type: 'system-run',
            },
            { attemptsMade: 0, opts: { attempts: 3 } },
          );

        it('records the outcome on the post, then completes the job without an error', async () => {
          mockFailedRun(message);

          await expect(
            processor.process(jobWithCompensation() as never),
          ).resolves.toEqual({
            reason: 'publish_refused',
            status: WorkflowExecutionStatus.FAILED,
          });
          expect(mockSystemWorkflowRunner.runWorkflow).toHaveBeenCalledWith(
            expect.objectContaining({
              canonicalId: 'scheduled-post.fail',
              inputValues: expect.objectContaining({ workflowError: message }),
            }),
          );
          expect(mockLogger.error).not.toHaveBeenCalled();
        });
      });

      it('still fails a publish node fault after running the compensation', async () => {
        mockFailedRun('Nodes failed: claim-publish: Publish claim crashed.');

        await expect(
          processor.process(
            createMockJob(
              {
                systemRun: {
                  failureWorkflow: { canonicalId: 'scheduled-post.fail' },
                  input: {
                    actionType: 'scheduled-post.publish',
                    canonicalId: 'scheduled-post.publish',
                    organizationId: 'org-1',
                    source: 'scheduled-post',
                    userId: 'user-1',
                  },
                },
                type: 'system-run',
              },
              { attemptsMade: 0, opts: { attempts: 3 } },
            ) as never,
          ),
        ).rejects.toBeInstanceOf(UnrecoverableError);
      });
    });

    describe('deterministic contract failures are terminal (#5622)', () => {
      const CONTRACT_ERROR =
        'Nodes failed: finalize: Action contract input validation failed [action=agent.autopilot.finalize workflow=wf version=v run=r node=finalize] /batch: must be array';
      const input = {
        actionType: 'agent.autopilot.proactive',
        canonicalId: 'agent.autopilot.proactive',
        organizationId: 'org-1',
        source: 'PlatformWorkflowSchedulesService',
        userId: 'user-1',
      };

      function mockFailedRun(error: string) {
        mockSystemWorkflowRunner.startWorkflow.mockResolvedValueOnce({
          execution: {
            error,
            executionId: 'exec-failed',
            nodeResults: [],
            startedAt: new Date(),
            status: WorkflowExecutionStatus.FAILED,
            totalCreditsUsed: 0,
            workflowId: 'wf-1',
          },
          provenance: {
            executionId: 'exec-failed',
            workflowId: 'wf-1',
            workflowLabel: 'Proactive',
          },
          userId: 'user-1',
        });
      }

      it('throws UnrecoverableError on the first attempt so BullMQ never retries it', async () => {
        mockFailedRun(CONTRACT_ERROR);

        const failure = await processor
          .process(
            createMockJob(
              { systemRun: { input }, type: 'system-run' },
              { attemptsMade: 0, opts: { attempts: 3 } },
            ) as never,
          )
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(UnrecoverableError);
        expect((failure as Error).message).toBe(CONTRACT_ERROR);
      });

      it('still runs failure compensation, since an unrecoverable job gets no later attempt', async () => {
        mockFailedRun(CONTRACT_ERROR);

        await expect(
          processor.process(
            createMockJob(
              {
                systemRun: {
                  failureWorkflow: { canonicalId: 'agent.autopilot.fail' },
                  input,
                },
                type: 'system-run',
              },
              { attemptsMade: 0, opts: { attempts: 3 } },
            ) as never,
          ),
        ).rejects.toBeInstanceOf(UnrecoverableError);
        expect(mockSystemWorkflowRunner.runWorkflow).toHaveBeenCalledWith(
          expect.objectContaining({ canonicalId: 'agent.autopilot.fail' }),
        );
      });

      it('fails a non-transient failure once, with compensation, instead of retrying it', async () => {
        mockSystemWorkflowRunner.startWorkflow.mockRejectedValueOnce(
          new Error('Unknown system workflow: nope'),
        );

        await expect(
          processor.process(
            createMockJob(
              {
                systemRun: {
                  failureWorkflow: { canonicalId: 'agent.autopilot.fail' },
                  input,
                },
                type: 'system-run',
              },
              { attemptsMade: 0, opts: { attempts: 3 } },
            ) as never,
          ),
        ).rejects.toBeInstanceOf(UnrecoverableError);
        expect(mockSystemWorkflowRunner.runWorkflow).toHaveBeenCalledTimes(1);
      });

      it('keeps a failed terminal compensation unrecoverable and retains both causes', async () => {
        mockSystemWorkflowRunner.startWorkflow.mockRejectedValueOnce(
          new Error('Source acquisition rejected'),
        );
        mockSystemWorkflowRunner.runWorkflow.mockRejectedValueOnce(
          new Error('Failure projection rejected'),
        );
        const failure = await processor
          .process(
            createMockJob(
              {
                type: 'system-run',
                systemRun: {
                  input,
                  failureWorkflow: { canonicalId: 'clipper.analysis.failure' },
                },
              },
              { opts: { attempts: 3 } },
            ) as never,
          )
          .catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(UnrecoverableError);
        expect((failure as Error).cause).toBeInstanceOf(AggregateError);
        expect(
          ((failure as Error).cause as AggregateError).errors,
        ).toHaveLength(2);
      });

      it('keeps a transient node failure retryable', async () => {
        mockFailedRun('Nodes failed: infer: upstream 503');

        const failure = await processor
          .process(
            createMockJob(
              { systemRun: { input }, type: 'system-run' },
              { attemptsMade: 0, opts: { attempts: 3 } },
            ) as never,
          )
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(Error);
        expect(failure).not.toBeInstanceOf(UnrecoverableError);
      });
    });
  });

  describe('process - trigger jobs', () => {
    it('should handle trigger events via executor service', async () => {
      let capturedContext:
        | ReturnType<typeof getActionOriginContext>
        | undefined;
      mockExecutor.handleTriggerEvent.mockImplementation(async () => {
        capturedContext = getActionOriginContext();
        return [
          {
            executionId: 'exec-1',
            nodeResults: [],
            startedAt: new Date(),
            status: WorkflowExecutionStatus.COMPLETED,
            totalCreditsUsed: 0,
            workflowId: 'wf-1',
          },
        ];
      });
      const job = createMockJob({
        actionContext: {
          actorUserId: 'user-1',
          apiKeyId: 'key-1',
          origin: ActionOrigin.MCP,
        },
        triggerEvent: {
          data: { postId: 'post-1' },
          organizationId: 'org-1',
          platform: 'twitter',
          type: 'mentionTrigger',
          userId: 'user-1',
        },
        type: 'trigger',
      });

      const result = await processor.process(job as never);

      expect(mockExecutor.handleTriggerEvent).toHaveBeenCalledWith(
        job.data.triggerEvent,
        {
          idempotencyKeyPrefix: `queued-trigger:${WORKFLOW_EXECUTION_QUEUE}:job-1:1800000000000`,
        },
      );
      expect(result).toEqual(
        expect.objectContaining({
          executionCount: 1,
        }),
      );
      expect(capturedContext).toEqual(job.data.actionContext);
    });

    it('should throw when trigger event data is missing', async () => {
      const job = createMockJob({
        type: 'trigger',
      });

      await expect(processor.process(job as never)).rejects.toThrow(
        'missing triggerEvent',
      );
    });

    it('continues prior executions on BullMQ retry instead of re-triggering (#2359)', async () => {
      mockExecutor.continueExistingExecution
        .mockResolvedValueOnce({
          executionId: 'exec-1',
          nodeResults: [],
          startedAt: new Date(),
          status: WorkflowExecutionStatus.COMPLETED,
          totalCreditsUsed: 0,
          workflowId: 'wf-1',
        })
        .mockResolvedValueOnce({
          executionId: 'exec-2',
          nodeResults: [],
          startedAt: new Date(),
          status: WorkflowExecutionStatus.FAILED,
          totalCreditsUsed: 0,
          workflowId: 'wf-2',
        });

      const job = createMockJob(
        {
          priorExecutionIds: ['exec-1', 'exec-2'],
          triggerEvent: {
            data: {},
            organizationId: 'org-1',
            platform: 'twitter',
            type: 'mentionTrigger',
            userId: 'user-1',
          },
          type: 'trigger',
        },
        { attemptsMade: 1 },
      );

      const result = await processor.process(job as never);

      expect(mockExecutor.handleTriggerEvent).not.toHaveBeenCalled();
      expect(mockExecutor.continueExistingExecution).toHaveBeenCalledTimes(2);
      expect(mockExecutor.continueExistingExecution).toHaveBeenNthCalledWith(
        1,
        'exec-1',
        job.data.triggerEvent,
      );
      expect(result).toEqual(
        expect.objectContaining({
          continuedOnRetry: true,
          priorExecutionIds: ['exec-1', 'exec-2'],
          executionCount: 2,
        }),
      );
    });

    it('falls through to handleTriggerEvent on retry without priorExecutionIds', async () => {
      const job = createMockJob(
        {
          triggerEvent: {
            data: {},
            organizationId: 'org-1',
            platform: 'twitter',
            type: 'mentionTrigger',
            userId: 'user-1',
          },
          type: 'trigger',
        },
        { attemptsMade: 2 },
      );

      await processor.process(job as never);

      expect(mockExecutor.handleTriggerEvent).toHaveBeenCalledTimes(1);
      expect(mockExecutor.continueExistingExecution).not.toHaveBeenCalled();
    });

    it('falls through when priorExecutionIds is an empty array on retry', async () => {
      const job = createMockJob(
        {
          priorExecutionIds: [],
          triggerEvent: {
            data: {},
            organizationId: 'org-1',
            platform: 'twitter',
            type: 'mentionTrigger',
            userId: 'user-1',
          },
          type: 'trigger',
        },
        { attemptsMade: 1 },
      );

      await processor.process(job as never);

      expect(mockExecutor.handleTriggerEvent).toHaveBeenCalledTimes(1);
      expect(mockExecutor.continueExistingExecution).not.toHaveBeenCalled();
    });

    it('schedules delay resume jobs when continuing prior executions on retry', async () => {
      const delayJobData = {
        delayNodeId: 'delay-1',
        executionId: 'exec-1',
        nodeOutputCache: {
          'delay-1': { delayMs: 60000, resumeAt: new Date().toISOString() },
        },
        organizationId: 'org-1',
        remainingNodeIds: ['action-1'],
        triggerEvent: {
          data: {},
          organizationId: 'org-1',
          platform: 'twitter',
          type: 'mentionTrigger',
          userId: 'user-1',
        },
        userId: 'user-1',
        workflowId: 'wf-1',
      };

      mockExecutor.continueExistingExecution.mockResolvedValueOnce({
        _delayJobData: delayJobData,
        executionId: 'exec-1',
        nodeResults: [],
        startedAt: new Date(),
        status: WorkflowExecutionStatus.RUNNING,
        totalCreditsUsed: 0,
        workflowId: 'wf-1',
      });

      const job = createMockJob(
        {
          priorExecutionIds: ['exec-1'],
          triggerEvent: delayJobData.triggerEvent,
          type: 'trigger',
        },
        { attemptsMade: 1 },
      );

      await processor.process(job as never);

      expect(mockQueue.queueDelayedResume).toHaveBeenCalledWith(
        delayJobData,
        expect.any(Number),
        WORKFLOW_EXECUTION_QUEUE,
      );
      expect(mockExecutor.handleTriggerEvent).not.toHaveBeenCalled();
    });

    describe('redelivery of one queued job (#14153)', () => {
      const triggerData = {
        triggerEvent: {
          data: {},
          organizationId: 'org-1',
          platform: 'twitter',
          type: 'mentionTrigger',
          userId: 'user-1',
        },
        type: 'trigger' as const,
      };

      function useKeyedTrigger() {
        const executions = createKeyedExecutions();
        const run = async (
          _event: unknown,
          options?: { idempotencyKeyPrefix?: string },
          workflowIds = ['wf-1', 'wf-2'],
        ) =>
          workflowIds.map((workflowId) => ({
            executionId: executions.start(
              options?.idempotencyKeyPrefix &&
                `${options.idempotencyKeyPrefix}:${workflowId}`,
            ),
            status: WorkflowExecutionStatus.COMPLETED,
            workflowId,
          }));
        mockExecutor.handleTriggerEvent.mockImplementation(run);
        return { executions, run };
      }

      it('keeps one execution per workflow when the worker crashed mid-run', async () => {
        const { executions, run } = useKeyedTrigger();
        mockExecutor.handleTriggerEvent.mockImplementationOnce(
          async (event: unknown, options?: object) => {
            await run(event, options, ['wf-1']);
            throw new Error('worker lost');
          },
        );
        const job = createMockJob(triggerData);

        await expect(processor.process(job as never)).rejects.toThrow(
          'worker lost',
        );
        await processor.process(job as never);

        expect(executions.ids).toEqual(['exec-1', 'exec-2']);
      });

      it('reuses the executions when a stalled job is delivered again with no attempt made', async () => {
        const { executions } = useKeyedTrigger();

        await processor.process(createMockJob(triggerData) as never);
        await processor.process(createMockJob(triggerData) as never);

        expect(executions.ids).toEqual(['exec-1', 'exec-2']);
      });

      it.each([
        ['another job', { id: 'job-2' }],
        ['a reused job id', { timestamp: 1_800_000_000_001 }],
      ])('starts new executions for %s', async (_label, overrides) => {
        const { executions } = useKeyedTrigger();

        await processor.process(createMockJob(triggerData) as never);
        await processor.process(createMockJob(triggerData, overrides) as never);

        expect(executions.ids).toHaveLength(4);
      });

      it('continues the recorded executions of a job queued before the deploy', async () => {
        const { executions } = useKeyedTrigger();
        const job = createMockJob({
          ...triggerData,
          priorExecutionIds: ['exec-legacy'],
        });

        const result = await processor.process(job as never);

        expect(executions.ids).toEqual([]);
        expect(result).toEqual(
          expect.objectContaining({ priorExecutionIds: ['exec-legacy'] }),
        );
      });

      it('keeps one execution for a redelivered system run', async () => {
        const executions = createKeyedExecutions();
        mockSystemWorkflowRunner.startWorkflow.mockImplementation(
          async (input: { idempotencyKey?: string }) => {
            const executionId = executions.start(input.idempotencyKey);
            return {
              execution: {
                executionId,
                status: WorkflowExecutionStatus.COMPLETED,
              },
              provenance: {
                executionId,
                workflowId: 'wf-system',
                workflowLabel: 'System workflow',
              },
              userId: 'user-1',
            };
          },
        );
        const data: WorkflowExecutionJobData = {
          systemRun: {
            input: {
              actionType: 'publish',
              canonicalId: 'publish',
              organizationId: 'org-1',
              source: 'scheduler',
            },
          },
          type: 'system-run',
        };

        await processor.process(createMockJob(data) as never);
        await processor.process(createMockJob(data) as never);

        expect(executions.ids).toEqual(['exec-1']);
      });

      it('runs terminal failure compensation once when the failed job is delivered again', async () => {
        const executions = createKeyedExecutions();
        mockSystemWorkflowRunner.startWorkflow.mockRejectedValue(
          new Error('publish failed'),
        );
        mockSystemWorkflowRunner.runWorkflow.mockImplementation(
          async (input: { idempotencyKey?: string }) => {
            executions.start(input.idempotencyKey);
            return {};
          },
        );
        const data: WorkflowExecutionJobData = {
          systemRun: {
            failureWorkflow: { canonicalId: 'publish-failed', inputValues: {} },
            input: {
              actionType: 'publish',
              canonicalId: 'publish',
              organizationId: 'org-1',
              source: 'scheduler',
            },
          },
          type: 'system-run',
        };

        for (let delivery = 0; delivery < 2; delivery += 1) {
          await expect(
            processor.process(createMockJob(data) as never),
          ).rejects.toThrow('publish failed');
        }

        expect(executions.ids).toEqual(['exec-1']);
      });
    });

    it('should detect and schedule delay resume jobs', async () => {
      const delayJobData = {
        delayNodeId: 'delay-1',
        executionId: 'exec-1',
        nodeOutputCache: {
          'delay-1': { delayMs: 60000, resumeAt: new Date().toISOString() },
        },
        organizationId: 'org-1',
        remainingNodeIds: ['action-1'],
        triggerEvent: {
          data: {},
          organizationId: 'org-1',
          platform: 'twitter',
          type: 'mentionTrigger',
          userId: 'user-1',
        },
        userId: 'user-1',
        workflowId: 'wf-1',
      };

      mockExecutor.handleTriggerEvent.mockResolvedValue([
        {
          _delayJobData: delayJobData,
          executionId: 'exec-1',
          nodeResults: [],
          startedAt: new Date(),
          status: WorkflowExecutionStatus.RUNNING,
          totalCreditsUsed: 0,
          workflowId: 'wf-1',
        },
      ]);

      const job = createMockJob({
        triggerEvent: {
          data: {},
          organizationId: 'org-1',
          platform: 'twitter',
          type: 'mentionTrigger',
          userId: 'user-1',
        },
        type: 'trigger',
      });

      await processor.process(job as never);

      expect(mockQueue.queueDelayedResume).toHaveBeenCalledWith(
        delayJobData,
        60000,
        WORKFLOW_EXECUTION_QUEUE,
      );
    });
  });

  describe('process - a run held by a dead worker (#14153)', () => {
    const leaseExpiry = () => new Date(Date.now() + 20 * 60_000);
    const running = {
      executionId: 'exec-1',
      nodeResults: [],
      startedAt: new Date(),
      status: WorkflowExecutionStatus.RUNNING,
      totalCreditsUsed: 0,
      workflowId: 'wf-1',
    };
    const triggerEvent = {
      data: {},
      organizationId: 'org-1',
      platform: 'twitter',
      type: 'mentionTrigger',
      userId: 'user-1',
    };
    const systemRun = {
      input: {
        canonicalId: 'system.test',
        organizationId: 'org-1',
        userId: 'user-1',
      },
    };

    /** A job that remembers its stored data and where it was delayed to. */
    function createDelayableJob(data: object) {
      const delayedTo: number[] = [];
      const job = createMockJob(data as WorkflowExecutionJobData, {
        moveToDelayed: async (timestamp: number) => {
          delayedTo.push(timestamp);
        },
        updateData: async (next: WorkflowExecutionJobData) => {
          job.data = next;
        },
      });
      return { delayedTo, job };
    }

    it('keeps a trigger job until the claim expires, then continues only its own runs', async () => {
      const expiry = leaseExpiry();
      mockExecutor.handleTriggerEvent.mockResolvedValueOnce([running]);
      mockExecutor.findHeldClaimExpiry.mockResolvedValueOnce(expiry);
      const { delayedTo, job } = createDelayableJob({
        triggerEvent,
        type: 'trigger',
      });

      await expect(
        processor.process(job as never, 'token'),
      ).rejects.toBeInstanceOf(DelayedError);
      expect(delayedTo[0]).toBeGreaterThanOrEqual(expiry.getTime());

      const second = await processor.process(job as never, 'token');

      expect(second).toMatchObject({
        results: [{ executionId: 'exec-1', status: 'COMPLETED' }],
      });
      expect(mockExecutor.handleTriggerEvent).toHaveBeenCalledTimes(1);
    });

    it('keeps a delay-resume job until the claim expires', async () => {
      const expiry = leaseExpiry();
      mockExecutor.resumeAfterDelay.mockResolvedValueOnce(running);
      mockExecutor.findHeldClaimExpiry.mockResolvedValueOnce(expiry);
      const { delayedTo, job } = createDelayableJob({
        delayResumeData: {
          delayNodeId: 'delay-1',
          executionId: 'exec-1',
          nodeOutputCache: {},
          organizationId: 'org-1',
          remainingNodeIds: ['publish'],
          triggerEvent,
          userId: 'user-1',
          workflowId: 'wf-1',
        },
        type: 'delay-resume',
      });

      await expect(
        processor.process(job as never, 'token'),
      ).rejects.toBeInstanceOf(DelayedError);
      expect(delayedTo[0]).toBeGreaterThanOrEqual(expiry.getTime());
    });

    it('keeps a system run until the claim expires', async () => {
      const expiry = leaseExpiry();
      mockSystemWorkflowRunner.startWorkflow.mockResolvedValueOnce({
        execution: running,
        provenance: {
          executionId: 'exec-1',
          workflowId: 'wf-1',
          workflowLabel: 'System workflow',
        },
        userId: 'user-1',
      });
      mockExecutor.findHeldClaimExpiry.mockResolvedValueOnce(expiry);
      const { delayedTo, job } = createDelayableJob({
        systemRun,
        type: 'system-run',
      });

      await expect(
        processor.process(job as never, 'token'),
      ).rejects.toBeInstanceOf(DelayedError);
      expect(delayedTo[0]).toBeGreaterThanOrEqual(expiry.getTime());
    });

    it('continues a system run that was recorded as running while its claim was held', async () => {
      mockExecutor.findHeldClaimExpiry.mockResolvedValueOnce(
        new Date(Date.now() - 1_000),
      );
      const { job } = createDelayableJob({
        systemRun: {
          ...systemRun,
          priorExecution: {
            executionId: 'exec-1',
            status: WorkflowExecutionStatus.RUNNING,
            userId: 'user-1',
            workflowId: 'wf-1',
            workflowLabel: 'System workflow',
          },
        },
        type: 'system-run',
      });

      await expect(
        processor.process(job as never, 'token'),
      ).resolves.toMatchObject({
        executionId: 'exec-1',
        status: WorkflowExecutionStatus.COMPLETED,
      });
    });

    it('completes the job when a running run holds no claim', async () => {
      mockExecutor.handleTriggerEvent.mockResolvedValueOnce([running]);
      const { delayedTo, job } = createDelayableJob({
        triggerEvent,
        type: 'trigger',
      });

      await expect(
        processor.process(job as never, 'token'),
      ).resolves.toMatchObject({
        results: [{ executionId: 'exec-1', status: 'RUNNING' }],
      });
      expect(delayedTo).toEqual([]);
    });
  });

  describe('process - delay resume jobs', () => {
    it.each([
      WORKFLOW_EXECUTION_QUEUE,
      WORKFLOW_BACKGROUND_QUEUE,
      PLATFORM_SYSTEM_WORKFLOW_QUEUE,
    ])('keeps successive delays on %s', async (queueName) => {
      const nextDelay = {
        delayNodeId: 'delay-2',
        executionId: 'exec-1',
        nodeOutputCache: {
          'delay-2': { delayMs: 45_000 },
        },
        organizationId: 'org-1',
        remainingNodeIds: ['publish'],
        triggerEvent: {
          data: {},
          organizationId: 'org-1',
          platform: 'manual',
          type: 'manual',
          userId: 'user-1',
        },
        userId: 'user-1',
        workflowId: 'wf-1',
      };
      mockExecutor.resumeAfterDelay.mockResolvedValueOnce({
        _delayJobData: nextDelay,
        executionId: 'exec-1',
        nodeResults: [],
        startedAt: new Date(),
        status: WorkflowExecutionStatus.RUNNING,
        totalCreditsUsed: 0,
        workflowId: 'wf-1',
      });

      await processor.process(
        createMockJob(
          {
            delayResumeData: {
              ...nextDelay,
              delayNodeId: 'delay-1',
            },
            type: 'delay-resume',
          },
          { queueName },
        ) as never,
      );

      expect(mockQueue.queueDelayedResume).toHaveBeenCalledWith(
        nextDelay,
        45_000,
        queueName,
      );
    });
  });

  describe('process - delay-resume jobs', () => {
    it('should resume execution via executor service', async () => {
      const delayResumeData = {
        delayNodeId: 'delay-1',
        executionId: 'exec-1',
        nodeOutputCache: {},
        organizationId: 'org-1',
        remainingNodeIds: ['action-1'],
        triggerEvent: {
          data: {},
          organizationId: 'org-1',
          platform: 'twitter',
          type: 'mentionTrigger',
          userId: 'user-1',
        },
        userId: 'user-1',
        workflowId: 'wf-1',
      };

      const job = createMockJob({
        delayResumeData,
        type: 'delay-resume',
      });

      const result = await processor.process(job as never);

      expect(mockExecutor.resumeAfterDelay).toHaveBeenCalledWith(
        delayResumeData,
      );
      expect(result).toEqual(
        expect.objectContaining({
          executionId: 'exec-1',
          status: WorkflowExecutionStatus.COMPLETED,
        }),
      );
    });

    it('should throw when delay resume data is missing', async () => {
      const job = createMockJob({
        type: 'delay-resume',
      });

      await expect(processor.process(job as never)).rejects.toThrow(
        'missing delayResumeData',
      );
    });
  });

  describe('process - scheduled-fire jobs', () => {
    it('should execute the scheduled workflow via the scheduler service', async () => {
      const job = createMockJob({
        type: 'scheduled-fire',
        workflowId: 'wf-1',
      });

      const result = await processor.process(job as never);

      expect(mockScheduler.executeScheduledWorkflow).toHaveBeenCalledWith(
        'wf-1',
        'job-1',
      );
      expect(result).toEqual({ workflowId: 'wf-1' });
    });

    it('should throw when workflowId is missing', async () => {
      const job = createMockJob({
        type: 'scheduled-fire',
      });

      await expect(processor.process(job as never)).rejects.toThrow(
        'missing workflowId',
      );
      expect(mockScheduler.executeScheduledWorkflow).not.toHaveBeenCalled();
    });
  });

  describe('process - scheduled-conversation-fire jobs', () => {
    it('runs the scheduled conversation keyed on the tick job id', async () => {
      const job = createMockJob({
        organizationId: 'org-1',
        scheduledConversationId: 'sc-1',
        type: 'scheduled-conversation-fire',
      });

      const result = await processor.process(job as never);

      expect(
        mockScheduledConversationRunner.executeScheduledFire,
      ).toHaveBeenCalledWith('sc-1', 'org-1', 'job-1');
      expect(result).toEqual({ scheduledConversationId: 'sc-1' });
    });

    it('rejects a fire with no scheduled conversation id', async () => {
      const job = createMockJob({ type: 'scheduled-conversation-fire' });

      await expect(processor.process(job as never)).rejects.toThrow(
        'missing scheduledConversationId',
      );
      expect(
        mockScheduledConversationRunner.executeScheduledFire,
      ).not.toHaveBeenCalled();
    });
  });

  describe('process - unknown job types', () => {
    it('should throw for unknown job type', async () => {
      const job = createMockJob({
        type: 'unknown' as WorkflowExecutionJobData['type'],
      });

      await expect(processor.process(job as never)).rejects.toThrow(
        'Unknown workflow execution job type',
      );
    });
  });

  describe('delay calculation', () => {
    it('should calculate delay from delayMs in node output cache', async () => {
      const futureTime = new Date(Date.now() + 300000).toISOString();
      const delayJobData = {
        delayNodeId: 'delay-1',
        executionId: 'exec-1',
        nodeOutputCache: {
          'delay-1': { delayMs: 300000, resumeAt: futureTime },
        },
        organizationId: 'org-1',
        remainingNodeIds: ['action-1'],
        triggerEvent: {
          data: {},
          organizationId: 'org-1',
          platform: 'twitter',
          type: 'mentionTrigger',
          userId: 'user-1',
        },
        userId: 'user-1',
        workflowId: 'wf-1',
      };

      mockExecutor.handleTriggerEvent.mockResolvedValue([
        {
          _delayJobData: delayJobData,
          executionId: 'exec-1',
          nodeResults: [],
          startedAt: new Date(),
          status: WorkflowExecutionStatus.RUNNING,
          totalCreditsUsed: 0,
          workflowId: 'wf-1',
        },
      ]);

      const job = createMockJob({
        triggerEvent: {
          data: {},
          organizationId: 'org-1',
          platform: 'twitter',
          type: 'mentionTrigger',
          userId: 'user-1',
        },
        type: 'trigger',
      });

      await processor.process(job as never);

      expect(mockQueue.queueDelayedResume).toHaveBeenCalledWith(
        delayJobData,
        300000,
        WORKFLOW_EXECUTION_QUEUE,
      );
    });
  });

  describe('logging', () => {
    it('should log job processing start', async () => {
      const job = createMockJob({
        triggerEvent: {
          data: {},
          organizationId: 'org-1',
          platform: 'twitter',
          type: 'mentionTrigger',
          userId: 'user-1',
        },
        type: 'trigger',
      });

      await processor.process(job as never);

      expect(mockLogger.log).toHaveBeenCalledWith(
        expect.stringContaining('processing job'),
        expect.objectContaining({
          jobId: 'job-1',
          type: 'trigger',
        }),
      );
    });

    it('should log errors on failure', async () => {
      mockExecutor.handleTriggerEvent.mockRejectedValue(
        new Error('Service unavailable'),
      );

      const job = createMockJob({
        triggerEvent: {
          data: {},
          organizationId: 'org-1',
          platform: 'twitter',
          type: 'mentionTrigger',
          userId: 'user-1',
        },
        type: 'trigger',
      });

      await expect(processor.process(job as never)).rejects.toThrow(
        'Service unavailable',
      );

      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('job failed'),
        expect.any(Error),
        expect.objectContaining({
          jobId: 'job-1',
        }),
      );
    });
  });
});
