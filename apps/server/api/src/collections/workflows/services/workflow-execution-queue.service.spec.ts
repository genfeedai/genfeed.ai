import { readStoredBrandLimit } from '@api/collections/workflow-executions/services/run-brand-limit.util';
import {
  WorkflowExecutionQueueService,
  workflowSchedulerId,
} from '@api/collections/workflows/services/workflow-execution-queue.service';
import type {
  DelayResumeJobData,
  TriggerEvent,
} from '@api/collections/workflows/services/workflow-executor.service';
import { buildSystemWorkflowMetadata } from '@api/collections/workflows/system-workflow.contract';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import {
  getOrganizationModuleExecutionContext,
  runWithOrganizationModule,
} from '@api/common/organization-modules/organization-module-execution.context';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { runWithActionOrigin } from '@api/index';
import {
  ActionOrigin,
  WorkflowExecutionStatus,
  WorkflowStatus,
} from '@genfeedai/contracts';
import {
  AGENT_TURN_QUEUE,
  PLATFORM_SYSTEM_WORKFLOW_QUEUE,
  SCHEDULED_PUBLISH_QUEUE,
  SystemWorkflowDispatchClass,
  WORKFLOW_BACKGROUND_QUEUE,
} from '@genfeedai/contracts/queue';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { HttpException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

function createMockQueue() {
  return {
    add: vi.fn().mockResolvedValue({
      getState: vi.fn().mockResolvedValue('waiting'),
      id: 'job-123',
    }),
    getJob: vi.fn().mockResolvedValue(undefined),
    getJobs: vi.fn().mockResolvedValue([]),
    removeJobScheduler: vi.fn().mockResolvedValue(true),
    upsertJobScheduler: vi.fn().mockResolvedValue({ id: 'scheduled-job-1' }),
  };
}

function createTriggerEvent(): TriggerEvent {
  return {
    data: { postId: 'post-1' },
    organizationId: 'org-1',
    platform: 'twitter',
    type: 'mentionTrigger',
    userId: 'user-1',
  };
}

function createDelayResumeData(): DelayResumeJobData {
  return {
    delayNodeId: 'delay-1',
    executionId: 'exec-1',
    nodeOutputCache: { 'trigger-1': { data: 'test' } },
    organizationId: 'org-1',
    remainingNodeIds: ['action-1'],
    triggerEvent: createTriggerEvent(),
    userId: 'user-1',
    workflowId: 'wf-1',
  };
}

describe('workflowSchedulerId', () => {
  it('keeps the shipped colon scheduler id so production leases are not forked', () => {
    expect(workflowSchedulerId('wf-1')).toBe('workflow-schedule:wf-1');
  });
});

describe('WorkflowExecutionQueueService', () => {
  let service: WorkflowExecutionQueueService;
  let mockQueue: ReturnType<typeof createMockQueue>;
  let mockPlatformQueue: ReturnType<typeof createMockQueue>;
  let mockBackgroundQueue: ReturnType<typeof createMockQueue>;
  let mockAgentTurnQueue: ReturnType<typeof createMockQueue>;
  let mockScheduledPublishQueue: ReturnType<typeof createMockQueue>;
  let mockLogger: MockLogger;
  let mockModuleAccess: { assertAccess: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    mockQueue = createMockQueue();
    mockPlatformQueue = createMockQueue();
    mockBackgroundQueue = createMockQueue();
    mockAgentTurnQueue = createMockQueue();
    mockScheduledPublishQueue = createMockQueue();
    mockLogger = createMockLogger();
    mockModuleAccess = { assertAccess: vi.fn().mockResolvedValue(undefined) };

    service = new (
      WorkflowExecutionQueueService as unknown as new (
        ...args: unknown[]
      ) => WorkflowExecutionQueueService
    )(
      mockQueue,
      mockPlatformQueue,
      mockBackgroundQueue,
      mockAgentTurnQueue,
      mockScheduledPublishQueue,
      mockLogger,
      mockModuleAccess,
    );
  });

  describe('the brands of whoever queues a system run', () => {
    const queueRun = (canStandInForOwner?: boolean) =>
      service.queueSystemWorkflow(
        {
          canStandInForOwner,
          actionType: 'test',
          canonicalId: 'test',
          organizationId: 'org-1',
          source: 'web',
        },
        'brand-job',
        { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
      );

    it('travel with the job', async () => {
      await runWithBrandLimit(['brand-1'], () => queueRun(), 'org-1');

      expect(readStoredBrandLimit(mockQueue.add.mock.calls[0]?.[1])).toEqual({
        brandIds: ['brand-1'],
        sharedCharactersIn: 'org-1',
      });
    });

    it('are left out of upkeep that covers the organization', async () => {
      await runWithBrandLimit(['brand-1'], () => queueRun(true));

      expect(
        readStoredBrandLimit(mockQueue.add.mock.calls[0]?.[1]),
      ).toBeUndefined();
    });

    it('are left out when the caller has every brand', async () => {
      await queueRun();

      expect(
        readStoredBrandLimit(mockQueue.add.mock.calls[0]?.[1]),
      ).toBeUndefined();
    });
  });

  describe('trusted module queue admission', () => {
    it('captures the authenticated scope and ignores input metadata claiming another module', async () => {
      await runWithOrganizationModule(
        { organizationId: 'org-1', moduleId: 'turbo' },
        () =>
          service.queueSystemWorkflow(
            {
              actionType: 'test',
              canonicalId: 'test',
              organizationId: 'org-1',
              source: 'web',
              metadata: {
                organizationModuleContext: {
                  moduleId: 'playground',
                  organizationId: 'org-1',
                },
              },
            },
            'scoped-job',
            { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
          ),
      );
      expect(mockModuleAccess.assertAccess).toHaveBeenCalledWith(
        'org-1',
        'turbo',
      );
      expect(mockQueue.add).toHaveBeenCalledWith(
        'system-run',
        expect.objectContaining({
          organizationModuleContext: {
            organizationId: 'org-1',
            moduleId: 'turbo',
          },
        }),
        expect.any(Object),
      );
    });

    it('rejects revoked access before reserving or adding a queued job', async () => {
      mockModuleAccess.assertAccess.mockRejectedValueOnce(
        new Error('Module disabled'),
      );
      await expect(
        runWithOrganizationModule(
          { organizationId: 'org-1', moduleId: 'turbo' },
          () =>
            service.queueSystemWorkflow(
              {
                actionType: 'test',
                canonicalId: 'test',
                organizationId: 'org-1',
                source: 'web',
              },
              'scoped-job',
              { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
            ),
        ),
      ).rejects.toThrow('Module disabled');
      expect(mockQueue.getJob).not.toHaveBeenCalled();
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('rejects cross-organization fanout instead of borrowing the parent grant', async () => {
      await expect(
        runWithOrganizationModule(
          { organizationId: 'other-org', moduleId: 'turbo' },
          () => service.queueTriggerEvent(createTriggerEvent()),
        ),
      ).rejects.toThrow('Invalid queued organization module execution context');
      expect(mockModuleAccess.assertAccess).not.toHaveBeenCalled();
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('carries the module purpose through trigger and delayed jobs', async () => {
      await runWithOrganizationModule(
        { organizationId: 'org-1', moduleId: 'clipper' },
        async () => {
          await service.queueTriggerEvent(createTriggerEvent());
          await service.queueDelayedResume(createDelayResumeData(), 500);
        },
      );
      expect(mockModuleAccess.assertAccess).toHaveBeenCalledTimes(2);
      for (const [, data] of mockQueue.add.mock.calls)
        expect(data.organizationModuleContext).toEqual({
          organizationId: 'org-1',
          moduleId: 'clipper',
        });
    });

    it('requires Automation for legacy triggers without a saved module envelope', async () => {
      const work = vi.fn(async () => getOrganizationModuleExecutionContext());
      const result = await service.runWithQueuedOrganizationModule(
        { type: 'trigger', triggerEvent: createTriggerEvent() },
        work,
      );
      expect(result).toEqual({
        organizationId: 'org-1',
        moduleId: 'automation',
      });
      expect(mockModuleAccess.assertAccess).toHaveBeenCalledWith(
        'org-1',
        'automation',
      );
      expect(work).toHaveBeenCalledOnce();
      expect(getOrganizationModuleExecutionContext()).toBeUndefined();
    });

    it('does not borrow Publishing admission for user-authored trigger work', async () => {
      const data = {
        type: 'trigger' as const,
        triggerEvent: createTriggerEvent(),
        organizationModuleContext: {
          organizationId: 'org-1',
          moduleId: 'publishing' as const,
        },
      };
      const work = vi.fn(async () => getOrganizationModuleExecutionContext());
      expect(await service.runWithQueuedOrganizationModule(data, work)).toEqual(
        { organizationId: 'org-1', moduleId: 'automation' },
      );
      expect(mockModuleAccess.assertAccess).toHaveBeenCalledWith(
        'org-1',
        'automation',
      );
    });

    it('skips a trigger for good while Automation is switched off', async () => {
      const flags = { automation: false };
      const access = new OrganizationModuleAccessService(
        {
          organization: {
            findFirst: async () => ({ id: 'org-1', settings: { id: 's-1' } }),
          },
        } as never,
        {} as never,
        {
          getFeatureSettingsState: async () => ({
            isResolved: true,
            settings: { flags },
          }),
        } as never,
      );
      mockModuleAccess.assertAccess.mockImplementation(
        access.assertAccess.bind(access),
      );
      const ran: string[] = [];
      const deliver = (event: string) =>
        service.runWithQueuedOrganizationModule(
          { type: 'trigger', triggerEvent: createTriggerEvent() },
          async () => ran.push(event),
        );

      expect(await deliver('while off')).toBeUndefined();
      flags.automation = true;
      await deliver('back on');

      expect(ran).toEqual(['back on']);
    });

    it('still fails a trigger when something else is missing', async () => {
      mockModuleAccess.assertAccess.mockRejectedValueOnce(
        new NotFoundException('Organization', 'org-1'),
      );

      await expect(
        service.runWithQueuedOrganizationModule(
          { type: 'trigger', triggerEvent: createTriggerEvent() },
          async () => 'executed',
        ),
      ).rejects.toThrow("Organization with identifier 'org-1' not found");
    });

    it('does not silently discard a trigger when access policy is unavailable', async () => {
      mockModuleAccess.assertAccess.mockRejectedValueOnce(
        new HttpException('Module access unavailable', 503),
      );
      const work = vi.fn(async () => 'executed');
      await expect(
        service.runWithQueuedOrganizationModule(
          { type: 'trigger', triggerEvent: createTriggerEvent() },
          work,
        ),
      ).rejects.toThrow('Module access unavailable');
      expect(work).not.toHaveBeenCalled();
      expect(mockLogger.debug).not.toHaveBeenCalled();
    });

    it('rejects a trigger without an organization before policy lookup', async () => {
      const work = vi.fn(async () => 'executed');
      await expect(
        service.runWithQueuedOrganizationModule({ type: 'trigger' }, work),
      ).rejects.toThrow(
        'Workflow trigger is missing its organization identity',
      );
      expect(work).not.toHaveBeenCalled();
      expect(mockModuleAccess.assertAccess).not.toHaveBeenCalled();
    });

    it('rechecks current policy before each queued attempt and restores child scope', async () => {
      const data = {
        type: 'delay-resume' as const,
        delayResumeData: createDelayResumeData(),
        organizationModuleContext: {
          organizationId: 'org-1',
          moduleId: 'clipper' as const,
        },
      };
      const work = vi.fn(async () => {
        await Promise.resolve();
        return getOrganizationModuleExecutionContext();
      });
      expect(await service.runWithQueuedOrganizationModule(data, work)).toEqual(
        data.organizationModuleContext,
      );
      expect(getOrganizationModuleExecutionContext()).toBeUndefined();
      mockModuleAccess.assertAccess.mockRejectedValueOnce(
        new Error('Subscription expired'),
      );
      await expect(
        service.runWithQueuedOrganizationModule(data, work),
      ).rejects.toThrow('Subscription expired');
      expect(work).toHaveBeenCalledTimes(1);
      expect(mockModuleAccess.assertAccess).toHaveBeenCalledTimes(2);
    });

    it('rejects mismatched persisted scope and delay trigger identity before running work', async () => {
      const work = vi.fn(async () => undefined);
      const data = {
        type: 'delay-resume' as const,
        delayResumeData: createDelayResumeData(),
        organizationModuleContext: {
          organizationId: 'other-org',
          moduleId: 'clipper' as const,
        },
      };
      await expect(
        service.runWithQueuedOrganizationModule(data, work),
      ).rejects.toThrow('Invalid queued organization module execution context');
      data.organizationModuleContext.organizationId = 'org-1';
      data.delayResumeData.triggerEvent.organizationId = 'other-org';
      await expect(
        service.runWithQueuedOrganizationModule(data, work),
      ).rejects.toThrow('Invalid queued organization module execution context');
      expect(work).not.toHaveBeenCalled();
      expect(mockModuleAccess.assertAccess).not.toHaveBeenCalled();
    });
  });

  describe('queueTriggerEvent', () => {
    it('should add a trigger job to the queue', async () => {
      const event = createTriggerEvent();

      const jobId = await service.queueTriggerEvent(event);

      expect(jobId).toBe('job-123');
      expect(mockQueue.add).toHaveBeenCalledWith(
        'trigger',
        {
          actionContext: { origin: ActionOrigin.UNKNOWN },
          triggerEvent: event,
          type: 'trigger',
        },
        expect.objectContaining({
          attempts: 1,
          removeOnComplete: 200,
        }),
      );
    });

    it('propagates MCP action context with a trigger job', async () => {
      await runWithActionOrigin(
        {
          actorUserId: 'user-1',
          apiKeyId: 'key-1',
          origin: ActionOrigin.MCP,
        },
        () => service.queueTriggerEvent(createTriggerEvent()),
      );

      expect(mockQueue.add).toHaveBeenCalledWith(
        'trigger',
        expect.objectContaining({
          actionContext: {
            actorUserId: 'user-1',
            apiKeyId: 'key-1',
            origin: ActionOrigin.MCP,
          },
        }),
        expect.anything(),
      );
    });

    it('should log the queued event', async () => {
      await service.queueTriggerEvent(createTriggerEvent());

      expect(mockLogger.log).toHaveBeenCalledWith(
        expect.stringContaining('queued trigger event'),
        expect.objectContaining({
          jobId: 'job-123',
          triggerType: 'mentionTrigger',
        }),
      );
    });

    it('should use a caller-provided job id to deduplicate trigger retries', async () => {
      await service.queueTriggerEvent(createTriggerEvent(), {
        jobId: 'social-comment-trigger-org-1-message-1',
      });

      expect(mockQueue.add).toHaveBeenCalledWith(
        'trigger',
        expect.anything(),
        expect.objectContaining({
          jobId: 'social-comment-trigger-org-1-message-1',
        }),
      );
    });
  });

  describe('queueSystemWorkflow', () => {
    it('queues registered workflow identity and runtime input without a graph', async () => {
      const input = {
        actionType: 'clipper-continuity',
        canonicalId: 'clipper-continuity:v1:1',
        inputValues: { projectId: 'project-1' },
        organizationId: 'org-1',
        source: 'clipper-generation-completion',
      };

      await expect(
        service.queueSystemWorkflow(input, 'clipper-continuity-project-1', {
          dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
          failureWorkflow: {
            canonicalId: 'clipper.continuity.failure',
            inputValues: { projectId: 'project-1' },
          },
        }),
      ).resolves.toBe('job-123');
      expect(mockQueue.add).toHaveBeenCalledWith(
        'system-run',
        {
          actionContext: { origin: ActionOrigin.UNKNOWN },
          systemRun: {
            failureWorkflow: {
              canonicalId: 'clipper.continuity.failure',
              inputValues: { projectId: 'project-1' },
            },
            input,
          },
          type: 'system-run',
        },
        expect.objectContaining({
          attempts: 3,
          jobId: 'clipper-continuity-project-1',
        }),
      );
    });

    it('stamps the expiry of a run that must start within its cycle', async () => {
      const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
      try {
        await service.queueSystemWorkflow(
          {
            actionType: 'agent.autopilot.proactive',
            canonicalId: 'agent.autopilot.proactive',
            organizationId: 'org-1',
            source: 'platform-workflow-schedule',
          },
          'platform:proactive-agent-strategies:org-1:2',
          {
            dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
            expireAfterMs: 600_000,
            usePlatformQueue: true,
          },
        );
      } finally {
        now.mockRestore();
      }

      expect(mockPlatformQueue.add).toHaveBeenCalledWith(
        'system-run',
        expect.objectContaining({
          systemRun: expect.objectContaining({ expiresAt: 1_600_000 }),
        }),
        expect.anything(),
      );
    });

    it('supports durable delayed child workflow dispatch', async () => {
      const input = {
        actionType: 'campaign-reply-target',
        canonicalId: 'campaign-reply-target',
        inputValues: { targetId: 'target-1' },
        organizationId: 'org-1',
        source: 'workflow.for-each',
      };

      await service.queueSystemWorkflow(input, 'campaign-target-1', {
        delayMs: 30_000,
        dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
      });

      expect(mockQueue.add).toHaveBeenCalledWith(
        'system-run',
        expect.anything(),
        expect.objectContaining({ delay: 30_000 }),
      );
    });

    it('queues an already-created immutable parent execution', async () => {
      const input = {
        actionType: 'workflow.batch.execute',
        canonicalId: 'workflow.batch.execute',
        organizationId: 'org-1',
        source: 'batch',
        userId: 'user-1',
      };
      const priorExecution = {
        executionId: 'parent-execution',
        status: WorkflowExecutionStatus.PENDING,
        userId: 'user-1',
        workflowId: 'hidden-parent',
        workflowLabel: 'Execute Workflow Batch',
      };

      await service.queueSystemWorkflow(input, 'system-workflow-parent', {
        dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
        priorExecution,
      });

      expect(mockQueue.add).toHaveBeenCalledWith(
        'system-run',
        expect.objectContaining({
          systemRun: { input, priorExecution },
        }),
        expect.objectContaining({ jobId: 'system-workflow-parent' }),
      );
    });

    it('removes a stale terminal job under the same id before re-adding (#5162)', async () => {
      // A retried acceptance call resolves to the same execution row through
      // WorkflowExecutionsService.createExecution's idempotency-key upsert,
      // so it reuses the same jobId. If the prior BullMQ job under that id is
      // still sitting in Redis in a terminal state, `add()` would otherwise
      // silently hand back the stale job instead of enqueueing new work.
      const staleJob = {
        getState: vi.fn().mockResolvedValue('completed'),
        remove: vi.fn().mockResolvedValue(undefined),
      };
      mockQueue.getJob.mockResolvedValueOnce(staleJob);
      const input = {
        actionType: 'voice.generate',
        canonicalId: 'voice.generate',
        organizationId: 'org-1',
        source: 'agent',
        userId: 'user-1',
      };

      await service.queueSystemWorkflow(input, 'system-workflow-exec-1', {
        dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
      });

      expect(staleJob.remove).toHaveBeenCalled();
      expect(mockQueue.add).toHaveBeenCalledWith(
        'system-run',
        expect.anything(),
        expect.objectContaining({ jobId: 'system-workflow-exec-1' }),
      );
    });

    it('skips re-adding and reports back when a job under the same id is still in flight', async () => {
      const inFlightJob = {
        getState: vi.fn().mockResolvedValue('active'),
        remove: vi.fn(),
      };
      mockQueue.getJob.mockResolvedValueOnce(inFlightJob);
      const input = {
        actionType: 'voice.generate',
        canonicalId: 'voice.generate',
        organizationId: 'org-1',
        source: 'agent',
        userId: 'user-1',
      };

      const jobId = await service.queueSystemWorkflow(
        input,
        'system-workflow-exec-2',
        { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
      );

      expect(jobId).toBe('system-workflow-exec-2');
      expect(inFlightJob.remove).not.toHaveBeenCalled();
      expect(mockQueue.add).not.toHaveBeenCalled();
      expect(mockLogger.log).toHaveBeenCalledWith(
        expect.stringContaining('system workflow already queued'),
        expect.objectContaining({ state: 'active' }),
      );
    });

    it('routes a platform-sweep dispatch to the platform queue instead of the interactive one (#5162)', async () => {
      const input = {
        actionType: 'agent.autopilot.proactive',
        canonicalId: 'agent.autopilot.proactive',
        organizationId: 'org-1',
        source: 'PlatformWorkflowSchedulesService',
        userId: 'user-1',
      };

      await service.queueSystemWorkflow(input, 'system-workflow-exec-6', {
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
        usePlatformQueue: true,
      });

      expect(mockPlatformQueue.add).toHaveBeenCalledWith(
        'system-run',
        expect.anything(),
        expect.anything(),
      );
      expect(mockQueue.add).not.toHaveBeenCalled();
      expect(mockBackgroundQueue.add).not.toHaveBeenCalled();
    });

    it('routes a background dispatch to the background queue instead of the interactive one (#5271)', async () => {
      const input = {
        actionType: 'rss-autopost-sweep',
        canonicalId: 'rss-autopost-sweep',
        organizationId: 'org-1',
        source: 'rss_autopost_sweep',
        userId: 'user-1',
      };

      await service.queueSystemWorkflow(input, 'system-workflow-exec-6b', {
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
      });

      expect(mockBackgroundQueue.add).toHaveBeenCalledWith(
        'system-run',
        expect.anything(),
        expect.anything(),
      );
      expect(mockQueue.add).not.toHaveBeenCalled();
      expect(mockPlatformQueue.add).not.toHaveBeenCalled();
    });

    it('routes a SCHEDULED_PUBLISH dispatch to the scheduled-publish queue only (#5890)', async () => {
      const input = {
        actionType: 'scheduled-post.publish',
        canonicalId: 'scheduled-post.publish',
        organizationId: 'org-1',
        source: 'scheduled_sweep',
        userId: 'user-1',
      };

      await service.queueSystemWorkflow(input, 'scheduled-post-1', {
        dispatchClass: SystemWorkflowDispatchClass.SCHEDULED_PUBLISH,
      });

      expect(mockScheduledPublishQueue.add).toHaveBeenCalledWith(
        'system-run',
        expect.anything(),
        expect.objectContaining({ jobId: 'scheduled-post-1' }),
      );
      expect(mockBackgroundQueue.add).not.toHaveBeenCalled();
      expect(mockQueue.add).not.toHaveBeenCalled();
      expect(mockPlatformQueue.add).not.toHaveBeenCalled();
      expect(mockAgentTurnQueue.add).not.toHaveBeenCalled();
    });

    it('a saturated background queue does not delay a scheduled publish (#5890)', async () => {
      // A background queue that never accepts a job models a saturated one:
      // every producer awaiting it is stuck behind the shared limiter.
      mockBackgroundQueue.add.mockReturnValue(new Promise(() => undefined));
      const stuckBackground = service.queueSystemWorkflow(
        {
          actionType: 'lifecycle-email',
          canonicalId: 'lifecycle-email',
          organizationId: 'org-1',
          source: 'lifecycle',
          userId: 'user-1',
        },
        'background-1',
        { dispatchClass: SystemWorkflowDispatchClass.BACKGROUND },
      );
      void stuckBackground;

      await expect(
        service.queueSystemWorkflow(
          {
            actionType: 'scheduled-post.publish',
            canonicalId: 'scheduled-post.publish',
            organizationId: 'org-1',
            source: 'scheduled_sweep',
            userId: 'user-1',
          },
          'scheduled-post-2',
          { dispatchClass: SystemWorkflowDispatchClass.SCHEDULED_PUBLISH },
        ),
      ).resolves.toBe('job-123');
      expect(mockScheduledPublishQueue.add).toHaveBeenCalledTimes(1);
    });

    it('keeps a non-agent interactive dispatch on the interactive queue (#5271)', async () => {
      const input = {
        actionType: 'voice.generate',
        canonicalId: 'voice.generate',
        organizationId: 'org-1',
        source: 'voice',
        userId: 'user-1',
      };

      await service.queueSystemWorkflow(input, 'system-workflow-exec-6c', {
        dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
      });

      expect(mockQueue.add).toHaveBeenCalledWith(
        'system-run',
        expect.anything(),
        expect.anything(),
      );
      expect(mockBackgroundQueue.add).not.toHaveBeenCalled();
      expect(mockPlatformQueue.add).not.toHaveBeenCalled();
    });

    it.each([
      'agent.turn.execute',
      'agent.thread.ui-action',
      'agent.thread.input-response',
    ])(
      'routes a live %s turn to the dedicated agent-turn queue (#5622)',
      async (canonicalId) => {
        const input = {
          actionType: canonicalId,
          canonicalId,
          organizationId: 'org-1',
          source: 'AgentTurnAcceptanceService.accept',
          userId: 'user-1',
        };

        await service.queueSystemWorkflow(input, 'system-workflow-exec-agent', {
          dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
        });

        expect(mockAgentTurnQueue.add).toHaveBeenCalledWith(
          'system-run',
          expect.anything(),
          expect.objectContaining({ jobId: 'system-workflow-exec-agent' }),
        );
        expect(mockQueue.add).not.toHaveBeenCalled();
        expect(mockBackgroundQueue.add).not.toHaveBeenCalled();
        expect(mockPlatformQueue.add).not.toHaveBeenCalled();
      },
    );

    it('keeps a proactive agent turn off the agent-turn queue (platform-sourced, #5622)', async () => {
      const input = {
        actionType: 'agent.turn.execute',
        canonicalId: 'agent.turn.execute',
        organizationId: 'org-1',
        source: 'proactive',
        userId: 'user-1',
      };

      await service.queueSystemWorkflow(input, 'system-workflow-exec-pro', {
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
        usePlatformQueue: true,
      });

      expect(mockPlatformQueue.add).toHaveBeenCalled();
      expect(mockAgentTurnQueue.add).not.toHaveBeenCalled();
    });

    it('a platform-sourced BACKGROUND dispatch still routes to the platform queue, not the background one (#5271)', async () => {
      const input = {
        actionType: 'analytics-sync',
        canonicalId: 'analytics-sync',
        organizationId: 'org-1',
        source: 'PlatformWorkflowSchedulesService',
        userId: 'user-1',
      };

      await service.queueSystemWorkflow(input, 'system-workflow-exec-6d', {
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
        usePlatformQueue: true,
      });

      expect(mockPlatformQueue.add).toHaveBeenCalledWith(
        'system-run',
        expect.anything(),
        expect.anything(),
      );
      expect(mockBackgroundQueue.add).not.toHaveBeenCalled();
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('reserves the jobId on the platform queue too, not just the interactive one', async () => {
      const staleJob = {
        getState: vi.fn().mockResolvedValue('completed'),
        remove: vi.fn().mockResolvedValue(undefined),
      };
      mockPlatformQueue.getJob.mockResolvedValueOnce(staleJob);
      const input = {
        actionType: 'agent.autopilot.proactive',
        canonicalId: 'agent.autopilot.proactive',
        organizationId: 'org-1',
        source: 'PlatformWorkflowSchedulesService',
        userId: 'user-1',
      };

      await service.queueSystemWorkflow(input, 'system-workflow-exec-7', {
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
        usePlatformQueue: true,
      });

      expect(mockQueue.getJob).not.toHaveBeenCalled();
      expect(staleJob.remove).toHaveBeenCalled();
    });

    it('reports success when a worker already finished the freshly added job', async () => {
      mockQueue.add.mockResolvedValueOnce({
        getState: vi.fn().mockResolvedValue('completed'),
        id: 'system-workflow-exec-8',
      });
      const input = {
        actionType: 'voice.generate',
        canonicalId: 'voice.generate',
        organizationId: 'org-1',
        source: 'agent',
        userId: 'user-1',
      };

      await expect(
        service.queueSystemWorkflow(input, 'system-workflow-exec-8', {
          dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
        }),
      ).resolves.toBe('system-workflow-exec-8');
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('reports the enqueue as accepted when a worker already failed the freshly added job', async () => {
      mockQueue.add.mockResolvedValueOnce({
        failedReason: 'Social inbox sync requires organizationId',
        getState: vi.fn().mockResolvedValue('failed'),
        id: 'social-inbox-sync-1',
      });
      const input = {
        actionType: 'social.inbox.sync.x-comments',
        canonicalId: 'social.inbox.sync.x-comments',
        organizationId: 'org-1',
        source: 'social-inbox-sync-api',
        userId: 'user-1',
      };

      await expect(
        service.queueSystemWorkflow(input, 'social-inbox-sync-1', {
          dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
        }),
      ).resolves.toBe('social-inbox-sync-1');
      expect(mockLogger.error).not.toHaveBeenCalled();
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('failed before enqueue returned'),
        expect.objectContaining({
          failedReason: 'Social inbox sync requires organizationId',
        }),
      );
    });

    it('fails loudly instead of silently when the enqueued job lands unclaimable (#5162)', async () => {
      mockQueue.add.mockResolvedValueOnce({
        getState: vi.fn().mockResolvedValue('unknown'),
        id: 'job-123',
      });
      const input = {
        actionType: 'voice.generate',
        canonicalId: 'voice.generate',
        organizationId: 'org-1',
        source: 'agent',
        userId: 'user-1',
      };

      await expect(
        service.queueSystemWorkflow(input, 'system-workflow-exec-3', {
          dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
        }),
      ).rejects.toThrow(/unclaimable state "unknown"/);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('will never claim it'),
        expect.objectContaining({ resultingState: 'unknown' }),
      );
    });
  });

  describe('queueDelayedResume', () => {
    it('keeps a delayed resume on the agent-turn queue it started on (#5622)', async () => {
      await service.queueDelayedResume(
        createDelayResumeData(),
        1000,
        AGENT_TURN_QUEUE,
      );

      expect(mockAgentTurnQueue.add).toHaveBeenCalledWith(
        'delay-resume',
        expect.anything(),
        expect.anything(),
      );
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it.each([
      WORKFLOW_BACKGROUND_QUEUE,
      PLATFORM_SYSTEM_WORKFLOW_QUEUE,
      SCHEDULED_PUBLISH_QUEUE,
    ])('retains the %s queue for a delayed resume', async (queueName) => {
      const data = createDelayResumeData();
      await service.queueDelayedResume(data, 5000, queueName);
      const queue = {
        [PLATFORM_SYSTEM_WORKFLOW_QUEUE]: mockPlatformQueue,
        [SCHEDULED_PUBLISH_QUEUE]: mockScheduledPublishQueue,
        [WORKFLOW_BACKGROUND_QUEUE]: mockBackgroundQueue,
      }[queueName];
      expect(queue?.add).toHaveBeenCalledWith(
        'delay-resume',
        expect.objectContaining({ delayResumeData: data }),
        expect.objectContaining({ delay: 5000 }),
      );
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it.each(['active', 'completed', 'delayed', 'failed', 'waiting'])(
      'leaves the first resume job of a delay alone while it is %s, whichever queue holds it (#14345)',
      async (state) => {
        const remove = vi.fn();
        mockBackgroundQueue.getJob.mockResolvedValue({
          getState: async () => state,
          remove,
        });

        await service.queueDelayedResume(createDelayResumeData(), 5000);

        expect(mockQueue.add).not.toHaveBeenCalled();
        expect(mockBackgroundQueue.add).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
      },
    );

    it('should add a delayed resume job with correct delay', async () => {
      const data = createDelayResumeData();
      const delayMs = 1800000; // 30 minutes

      const jobId = await service.queueDelayedResume(data, delayMs);

      expect(jobId).toBe('job-123');
      expect(mockQueue.add).toHaveBeenCalledWith(
        'delay-resume',
        {
          actionContext: { origin: ActionOrigin.UNKNOWN },
          delayResumeData: data,
          type: 'delay-resume',
        },
        expect.objectContaining({
          attempts: 3,
          delay: 1800000,
          jobId: expect.stringMatching(/^workflow-delay-/),
        }),
      );
    });

    it('should use exponential backoff for retries', async () => {
      await service.queueDelayedResume(createDelayResumeData(), 5000);

      expect(mockQueue.add).toHaveBeenCalledWith(
        'delay-resume',
        expect.anything(),
        expect.objectContaining({
          backoff: { delay: 5000, type: 'exponential' },
        }),
      );
    });

    it('should log the queued delay resume', async () => {
      await service.queueDelayedResume(createDelayResumeData(), 60000);

      expect(mockLogger.log).toHaveBeenCalledWith(
        expect.stringContaining('queued delay resume'),
        expect.objectContaining({
          delayMs: 60000,
          executionId: 'exec-1',
          workflowId: 'wf-1',
        }),
      );
    });
  });

  describe('queueWaitingNodeWakeUp', () => {
    const wakeUp = {
      executionId: 'exec-1',
      nodeId: 'agent-run',
      organizationId: 'org-1',
      triggerEvent: createTriggerEvent(),
      userId: 'user-1',
      workflowId: 'wf-1',
    };

    it('resumes the run at once, with no output for the waiting step', async () => {
      await service.queueWaitingNodeWakeUp(wakeUp);

      expect(mockQueue.add).toHaveBeenCalledWith(
        'delay-resume',
        expect.objectContaining({
          delayResumeData: expect.objectContaining({
            delayNodeId: 'agent-run',
            executionId: 'exec-1',
            nodeOutputCache: {},
          }),
        }),
        expect.objectContaining({ delay: 0 }),
      );
    });

    it('adds nothing while an earlier wake-up is still queued', async () => {
      mockQueue.getJob.mockResolvedValue({ getState: async () => 'waiting' });

      await service.queueWaitingNodeWakeUp(wakeUp);

      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it('can wake the same step again once its last wake-up is done', async () => {
      const remove = vi.fn().mockResolvedValue(undefined);
      mockQueue.getJob.mockResolvedValue({
        getState: async () => 'completed',
        remove,
      });

      await service.queueWaitingNodeWakeUp(wakeUp);

      expect(remove).toHaveBeenCalled();
      expect(mockQueue.add).toHaveBeenCalled();
    });
  });

  describe('upsertWorkflowScheduler', () => {
    it('should upsert a job scheduler keyed on the workflow id', async () => {
      await service.upsertWorkflowScheduler({
        cronExpression: '0 7 * * *',
        timezone: 'Europe/Amsterdam',
        workflowId: 'wf-1',
      });

      expect(mockQueue.upsertJobScheduler).toHaveBeenCalledWith(
        'workflow-schedule:wf-1',
        { pattern: '0 7 * * *', tz: 'Europe/Amsterdam' },
        {
          data: {
            actionContext: { origin: ActionOrigin.WORKFLOW },
            type: 'scheduled-fire',
            workflowId: 'wf-1',
          },
          name: 'scheduled-fire',
          opts: expect.objectContaining({ attempts: 1 }),
        },
      );
    });

    it('should use the same scheduler id when two producers upsert the same workflow', async () => {
      // Two API replicas sharing the queue converge on ONE scheduler id, which
      // is what makes BullMQ dedupe fires across replicas.
      const replicaA = new (
        WorkflowExecutionQueueService as unknown as new (
          ...args: unknown[]
        ) => WorkflowExecutionQueueService
      )(
        mockQueue,
        createMockQueue(),
        createMockQueue(),
        createMockQueue(),
        createMockQueue(),
        createMockLogger(),
      );
      const replicaB = new (
        WorkflowExecutionQueueService as unknown as new (
          ...args: unknown[]
        ) => WorkflowExecutionQueueService
      )(
        mockQueue,
        createMockQueue(),
        createMockQueue(),
        createMockQueue(),
        createMockQueue(),
        createMockLogger(),
      );

      await replicaA.upsertWorkflowScheduler({
        cronExpression: '*/5 * * * *',
        timezone: 'UTC',
        workflowId: 'wf-1',
      });
      await replicaB.upsertWorkflowScheduler({
        cronExpression: '*/5 * * * *',
        timezone: 'UTC',
        workflowId: 'wf-1',
      });

      const schedulerIds = mockQueue.upsertJobScheduler.mock.calls.map(
        (call) => call[0],
      );
      expect(schedulerIds).toEqual([
        workflowSchedulerId('wf-1'),
        workflowSchedulerId('wf-1'),
      ]);
    });
  });

  describe('removeWorkflowScheduler', () => {
    it('should remove the job scheduler for the workflow', async () => {
      await service.removeWorkflowScheduler('wf-1');

      expect(mockQueue.removeJobScheduler).toHaveBeenCalledWith(
        'workflow-schedule:wf-1',
      );
    });
  });

  describe('syncWorkflowScheduler', () => {
    it('should upsert an active enabled workflow schedule', async () => {
      await service.syncWorkflowScheduler({
        id: 'wf-1',
        isDeleted: false,
        isScheduleEnabled: true,
        schedule: '0 7 * * *',
        status: WorkflowStatus.ACTIVE,
        timezone: 'Europe/Amsterdam',
      });

      expect(mockQueue.upsertJobScheduler).toHaveBeenCalledWith(
        'workflow-schedule:wf-1',
        { pattern: '0 7 * * *', tz: 'Europe/Amsterdam' },
        expect.objectContaining({
          data: {
            actionContext: { origin: ActionOrigin.WORKFLOW },
            type: 'scheduled-fire',
            workflowId: 'wf-1',
          },
          name: 'scheduled-fire',
        }),
      );
      expect(mockQueue.removeJobScheduler).not.toHaveBeenCalled();
    });

    it('should remove instead of upserting protected system workflow rows', async () => {
      await service.syncWorkflowScheduler({
        id: 'wf-system',
        isDeleted: false,
        isScheduleEnabled: true,
        metadata: {
          systemWorkflow: buildSystemWorkflowMetadata({
            canonicalId: 'scheduled-post-publishing',
          }),
        },
        schedule: '*/15 * * * *',
        status: WorkflowStatus.ACTIVE,
        timezone: 'UTC',
      });

      expect(mockQueue.upsertJobScheduler).not.toHaveBeenCalled();
      expect(mockQueue.removeJobScheduler).toHaveBeenCalledWith(
        'workflow-schedule:wf-system',
      );
    });

    it('should remove when a row is no longer schedulable', async () => {
      await service.syncWorkflowScheduler({
        id: 'wf-disabled',
        isDeleted: false,
        isScheduleEnabled: false,
        schedule: '0 7 * * *',
        status: WorkflowStatus.ACTIVE,
        timezone: 'UTC',
      });

      expect(mockQueue.upsertJobScheduler).not.toHaveBeenCalled();
      expect(mockQueue.removeJobScheduler).toHaveBeenCalledWith(
        'workflow-schedule:wf-disabled',
      );
    });
  });

  describe('getPendingJobs', () => {
    it('should return pending jobs for a specific workflow', async () => {
      mockQueue.getJobs.mockResolvedValue([
        {
          data: {
            delayResumeData: { workflowId: 'wf-1' },
            type: 'delay-resume',
          },
          delay: 5000,
          id: 'job-1',
        },
        {
          data: {
            delayResumeData: { workflowId: 'wf-2' },
            type: 'delay-resume',
          },
          delay: 10000,
          id: 'job-2',
        },
        {
          data: {
            triggerEvent: { organizationId: 'org-1' },
            type: 'trigger',
          },
          id: 'job-3',
        },
      ]);

      const jobs = await service.getPendingJobs('wf-1');

      expect(jobs).toHaveLength(1);
      expect(jobs[0].id).toBe('job-1');
      expect(jobs[0].type).toBe('delay-resume');
    });

    it('should return empty array when no matching jobs', async () => {
      mockQueue.getJobs.mockResolvedValue([]);

      const jobs = await service.getPendingJobs('wf-nonexistent');

      expect(jobs).toEqual([]);
    });

    it('should query waiting, delayed, and active jobs', async () => {
      await service.getPendingJobs('wf-1');

      expect(mockQueue.getJobs).toHaveBeenCalledWith([
        'waiting',
        'delayed',
        'active',
      ]);
    });
  });

  describe('hasClaimableSystemWorkflowJob', () => {
    it('returns false when no queue has the job (#5162)', async () => {
      mockQueue.getJob.mockResolvedValue(undefined);
      mockPlatformQueue.getJob.mockResolvedValue(undefined);
      mockBackgroundQueue.getJob.mockResolvedValue(undefined);

      await expect(
        service.hasClaimableSystemWorkflowJob('system-workflow-exec-8'),
      ).resolves.toBe(false);
    });

    it('returns true when the interactive queue has a claimable job', async () => {
      mockQueue.getJob.mockResolvedValue({
        getState: vi.fn().mockResolvedValue('waiting'),
      });

      await expect(
        service.hasClaimableSystemWorkflowJob('system-workflow-exec-9'),
      ).resolves.toBe(true);
      // Already found on the first queue — no need to check the rest.
      expect(mockPlatformQueue.getJob).not.toHaveBeenCalled();
      expect(mockBackgroundQueue.getJob).not.toHaveBeenCalled();
    });

    it('returns true when the platform-sweep queue has a claimable job', async () => {
      mockQueue.getJob.mockResolvedValue(undefined);
      mockPlatformQueue.getJob.mockResolvedValue({
        getState: vi.fn().mockResolvedValue('active'),
      });

      await expect(
        service.hasClaimableSystemWorkflowJob('system-workflow-exec-10'),
      ).resolves.toBe(true);
    });

    it('returns true when the background queue has a claimable job (#5271)', async () => {
      mockQueue.getJob.mockResolvedValue(undefined);
      mockPlatformQueue.getJob.mockResolvedValue(undefined);
      mockBackgroundQueue.getJob.mockResolvedValue({
        getState: vi.fn().mockResolvedValue('delayed'),
      });

      await expect(
        service.hasClaimableSystemWorkflowJob('system-workflow-exec-10b'),
      ).resolves.toBe(true);
    });

    it('returns true when the agent-turn queue has a claimable job (#5622)', async () => {
      mockAgentTurnQueue.getJob.mockResolvedValue({
        getState: vi.fn().mockResolvedValue('waiting'),
      });

      await expect(
        service.hasClaimableSystemWorkflowJob('system-workflow-exec-10c'),
      ).resolves.toBe(true);
    });

    it('returns false when a job exists but is sitting in a terminal state (#5162)', async () => {
      // A stuck PENDING execution whose job already finished (or failed and
      // was cleaned up by removeOnFail) is exactly the case the bounded-
      // failure reconcile needs to catch — a job "existing" is not enough.
      mockQueue.getJob.mockResolvedValue({
        getState: vi.fn().mockResolvedValue('completed'),
      });

      await expect(
        service.hasClaimableSystemWorkflowJob('system-workflow-exec-11'),
      ).resolves.toBe(false);
    });
  });
  describe('withdrawUnstartedSystemWorkflowJob (#5622)', () => {
    function jobIn(
      state: string,
      remove = vi.fn().mockResolvedValue(undefined),
    ) {
      return { getState: vi.fn().mockResolvedValue(state), remove };
    }

    it('removes a job still waiting behind a backlog', async () => {
      const job = jobIn('waiting');
      mockAgentTurnQueue.getJob.mockResolvedValue(job);

      await expect(
        service.withdrawUnstartedSystemWorkflowJob('system-workflow-exec-w1'),
      ).resolves.toBe('removed');
      expect(job.remove).toHaveBeenCalledTimes(1);
    });

    it('finds the job on the legacy interactive queue too', async () => {
      const job = jobIn('waiting');
      mockQueue.getJob.mockResolvedValue(job);

      await expect(
        service.withdrawUnstartedSystemWorkflowJob('system-workflow-exec-w2'),
      ).resolves.toBe('removed');
      expect(job.remove).toHaveBeenCalledTimes(1);
    });

    it('never touches a job a worker has already started', async () => {
      const job = jobIn('active');
      mockAgentTurnQueue.getJob.mockResolvedValue(job);

      await expect(
        service.withdrawUnstartedSystemWorkflowJob('system-workflow-exec-w3'),
      ).resolves.toBe('started');
      expect(job.remove).not.toHaveBeenCalled();
    });

    it('reports started when a worker takes the lock between the state read and remove()', async () => {
      const job = jobIn(
        'waiting',
        vi.fn().mockRejectedValue(new Error('job is locked')),
      );
      mockAgentTurnQueue.getJob.mockResolvedValue(job);

      await expect(
        service.withdrawUnstartedSystemWorkflowJob('system-workflow-exec-w4'),
      ).resolves.toBe('started');
    });

    it('reports absent when there is no job, or only a terminal one', async () => {
      mockQueue.getJob.mockResolvedValue(jobIn('failed'));

      await expect(
        service.withdrawUnstartedSystemWorkflowJob('system-workflow-exec-w5'),
      ).resolves.toBe('absent');
    });
  });
});
