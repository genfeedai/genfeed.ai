import type { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { WorkflowDelayRecoveryService } from '@api/collections/workflows/services/workflow-delay-recovery.service';
import {
  type WorkflowExecutionJobData,
  WorkflowExecutionQueueService,
} from '@api/collections/workflows/services/workflow-execution-queue.service';
import type { DelayResumeJobData } from '@api/collections/workflows/services/workflow-executor.types';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { runWithOrganizationModule } from '@api/common/organization-modules/organization-module-execution.context';
import {
  WORKFLOW_BACKGROUND_QUEUE,
  WORKFLOW_EXECUTION_QUEUE,
} from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { WorkflowExecutionProcessor } from '@workers/processors/api/collections/workflows/services/workflow-execution.processor';
import type { Job } from 'bullmq';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DELAY_ENDS = new Date('2026-03-01T10:00:00.000Z');
const ORGANIZATION_ID = 'org-1';
const OWNER = { organizationId: ORGANIZATION_ID, userId: 'user-1' };

type StoredJob = {
  attempts: number;
  attemptsMade: number;
  data: WorkflowExecutionJobData;
  id: string;
  queueName: string;
  returnvalue: unknown;
  state: 'active' | 'completed' | 'failed' | 'waiting';
};
type Step = {
  nodeId: string;
  nodeType: string;
  output: Record<string, unknown>;
  status: string;
};
type JsonCondition = {
  equals?: unknown;
  gte?: string;
  lt?: string;
  lte?: string;
  path: string[];
};
type StepFilter = {
  AND?: Array<{ output: JsonCondition }>;
  nodeType?: string;
  status?: string;
};

function matchesStep(step: Step, filter: StepFilter): boolean {
  if (filter.nodeType && step.nodeType !== filter.nodeType) return false;
  if (filter.status && step.status !== filter.status) return false;
  return (filter.AND ?? []).every(({ output: condition }) => {
    const value = step.output[condition.path[0] ?? ''];
    if ('equals' in condition && value !== condition.equals) return false;
    if (condition.gte && !(String(value) >= condition.gte)) return false;
    if (condition.lte && !(String(value) <= condition.lte)) return false;
    return !condition.lt || String(value) < condition.lt;
  });
}

/**
 * One run waiting at a delay, and everything that can end the wait: the worker,
 * the module gate, the queue service and the sweep are the real ones. Redis,
 * the tables and the graph itself are held here.
 */
function createWorld(pausedModule: 'automation' | 'publishing' = 'automation') {
  const jobs = new Map<string, StoredJob>();
  const failedJobs: string[] = [];
  /** What owners are told when their run is ended. */
  const notices: string[] = [];
  let changeStep = () => {};
  const resumed: DelayResumeJobData[] = [];
  const platform = { areFlagsReadable: true, flags: {} as object };
  const run = {
    error: null as string | null,
    id: 'run-1',
    metadata: {},
    nodeResults: [
      {
        nodeId: 'wait',
        nodeType: 'delay',
        output: {
          data: 'brief',
          paused: true,
          resume: {
            moduleId: pausedModule,
            queueName: WORKFLOW_BACKGROUND_QUEUE,
          },
          resumeAt: DELAY_ENDS.toISOString(),
        } as Record<string, unknown>,
        status: 'COMPLETED',
      },
    ] as Step[],
    startedAt: new Date(DELAY_ENDS.getTime() - HOUR_MS),
    status: 'RUNNING',
    workflowId: 'workflow-1',
    ...OWNER,
  };

  const queue = (queueName: string) => ({
    // Like BullMQ, an id that is taken is never added again.
    add: async (
      _name: string,
      data: WorkflowExecutionJobData,
      { attempts, jobId: id }: { attempts: number; jobId: string },
    ) => {
      if (!jobs.has(id)) {
        jobs.set(id, {
          attempts,
          attemptsMade: 0,
          data,
          id,
          queueName,
          returnvalue: null,
          state: 'waiting',
        });
      }
      return { id };
    },
    getJob: async (id: string) => {
      const job = jobs.get(id);
      if (job?.queueName !== queueName) return undefined;
      return {
        getState: async () => job.state,
        id,
        remove: async () => {
          if (job.state === 'active') throw new Error('Job is locked');
          jobs.delete(id);
        },
        returnvalue: job.returnvalue,
      };
    },
  });

  const workflow = {
    id: run.workflowId,
    isDeleted: false,
    metadata: {},
    ...OWNER,
  };
  const prisma = asPrismaService({
    organization: {
      findFirst: async () => ({ id: ORGANIZATION_ID, settings: { id: 's' } }),
    },
    workflowExecution: {
      findFirst: async () => ({
        workflowVersion: { workflow, workflowId: run.workflowId, ...OWNER },
      }),
      findMany: async ({
        where,
      }: {
        where: { nodeResults: { none?: StepFilter; some: StepFilter } };
      }) => {
        const { none, some } = where.nodeResults;
        const steps = run.nodeResults.filter((step) => matchesStep(step, some));
        const isExcluded =
          none && run.nodeResults.some((step) => matchesStep(step, none));
        if (run.status !== 'RUNNING' || !steps.length || isExcluded) return [];
        return [
          {
            id: run.id,
            nodeResults: steps.map(({ nodeId }) => ({ nodeId })),
            organizationId: ORGANIZATION_ID,
          },
        ];
      },
    },
    workflowExecutionNodeResult: {
      updateMany: async ({
        data,
        where,
      }: {
        data: { output: Record<string, unknown> };
        where: { nodeId: string; output: JsonCondition };
      }) => {
        changeStep();
        for (const step of run.nodeResults) {
          if (step.nodeId !== where.nodeId) continue;
          if (matchesStep(step, { AND: [{ output: where.output }] })) {
            step.output = data.output;
          }
        }
      },
    },
    workflowNodeClaim: { findFirst: async () => null },
  });
  const logger = createMockLogger();
  const moduleAccess = new OrganizationModuleAccessService(
    prisma,
    {} as never,
    {
      getFeatureSettingsState: async () => {
        if (!platform.areFlagsReadable) throw new Error('connection lost');
        return { isResolved: true, settings: { flags: platform.flags } };
      },
    } as never,
  );
  const queueService = new (
    WorkflowExecutionQueueService as unknown as new (
      ...args: unknown[]
    ) => WorkflowExecutionQueueService
  )(
    queue(WORKFLOW_EXECUTION_QUEUE),
    queue('platform'),
    queue(WORKFLOW_BACKGROUND_QUEUE),
    queue('agent-turn'),
    queue('scheduled-publish'),
    logger,
    moduleAccess,
  );
  const executor = {
    failUnresumableExecution: async (input: { errorMessage: string }) => {
      notices.push(input.errorMessage);
      run.status = 'FAILED';
      run.error = input.errorMessage;
    },
    findHeldClaimExpiry: async () => null,
    resumeAfterDelay: async (data: DelayResumeJobData) => {
      resumed.push(data);
      const step = run.nodeResults.find(
        ({ nodeId }) => nodeId === data.delayNodeId,
      );
      if (step) step.output = { data: 'brief' };
      run.status = 'COMPLETED';
      return {
        executionId: run.id,
        status: run.status,
        workflowId: run.workflowId,
      };
    },
  };
  const processor = new WorkflowExecutionProcessor(
    logger,
    executor as never,
    queueService,
    {} as never,
    new SystemWorkflowRunnerService(prisma, {
      get: () => moduleAccess,
    } as never),
    {} as never,
    {} as never,
  );
  const recovery = new WorkflowDelayRecoveryService(
    prisma,
    { findOne: async () => run } as unknown as WorkflowExecutionsService,
    queueService,
    logger,
    executor as never,
    moduleAccess,
  );

  return {
    /** Something that happens just before the sweep writes to a step. */
    beforeStepUpdate: (change: () => void) => {
      changeStep = change;
    },
    failedJobs,
    jobs,
    notices,
    /** What the graph runner does when the run reaches its delay. */
    pause: () =>
      runWithOrganizationModule(
        { moduleId: pausedModule, organizationId: ORGANIZATION_ID },
        () =>
          queueService.queueDelayedResume(
            {
              delayNodeId: 'wait',
              executionId: run.id,
              nodeOutputCache: { wait: { data: 'brief' } },
              remainingNodeIds: ['publish'],
              triggerEvent: {
                data: {},
                platform: 'manual',
                type: 'manual',
                ...OWNER,
              },
              workflowId: run.workflowId,
              ...OWNER,
            },
            HOUR_MS,
            WORKFLOW_BACKGROUND_QUEUE,
          ),
      ),
    platform,
    reportedErrors: () => logger.error.mock.calls.map(([message]) => message),
    resumed,
    run,
    sweepAt: async (minutesAfterDelay: number) => {
      vi.setSystemTime(DELAY_ENDS.getTime() + minutesAfterDelay * MINUTE_MS);
      await recovery.recoverOverdueDelays();
    },
    /** The worker runs every job that is due, with its attempts. */
    work: async () => {
      for (const job of jobs.values()) {
        while (job.state === 'waiting') {
          job.state = 'active';
          try {
            job.returnvalue = await processor.process(
              {
                attemptsMade: job.attemptsMade,
                data: job.data,
                id: job.id,
                name: job.data.type,
                opts: { attempts: job.attempts },
                queueName: job.queueName,
              } as unknown as Job<WorkflowExecutionJobData>,
              'token',
            );
            job.state = 'completed';
          } catch {
            job.attemptsMade += 1;
            job.state = job.attemptsMade < job.attempts ? 'waiting' : 'failed';
            if (job.state === 'failed') failedJobs.push(job.id);
          }
        }
      }
    },
  };
}

const OFF = { automation: false };

describe('a delay that ends while its module is switched off (#14819)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: DELAY_ENDS });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resumes the run exactly once after the module is back', async () => {
    const world = createWorld();
    await world.pause();
    world.platform.flags = OFF;
    await world.work();
    await world.sweepAt(5);
    await world.work();
    expect(world.resumed).toEqual([]);

    world.platform.flags = {};
    for (const minute of [10, 11, 12]) {
      await world.sweepAt(minute);
      await world.sweepAt(minute);
      await world.work();
    }

    expect(world.resumed.map(({ executionId }) => executionId)).toEqual([
      'run-1',
    ]);
    expect(world.run.status).toBe('COMPLETED');
    // On the queue it was running on.
    expect([...world.jobs.values()].map(({ queueName }) => queueName)).toEqual([
      WORKFLOW_BACKGROUND_QUEUE,
    ]);
  });

  it('leaves the run waiting and reports nothing while the module is off', async () => {
    const world = createWorld();
    await world.pause();
    world.platform.flags = OFF;

    await world.work();
    for (const minute of [5, 60, 23 * 60]) {
      await world.sweepAt(minute);
      await world.work();
    }

    expect(world.run).toMatchObject({ error: null, status: 'RUNNING' });
    expect(world.run.nodeResults[0]?.output.paused).toBe(true);
    expect(world.failedJobs).toEqual([]);
    expect(world.reportedErrors()).toEqual([]);
  });

  it('waits for the module that refused, not the one the run was started from', async () => {
    const world = createWorld('publishing');
    await world.pause();
    world.platform.flags = OFF;
    await world.work();
    const [refused] = world.jobs.values();

    await world.sweepAt(5);

    // No new job that could only be refused again.
    expect([...world.jobs.values()]).toEqual([refused]);
    world.platform.flags = {};
    await world.sweepAt(6);
    await world.work();
    expect(world.resumed).toHaveLength(1);
  });

  it('never resumes a run again whose resume job has done its work', async () => {
    const world = createWorld();
    await world.pause();
    await world.work();
    // The sweep read the run just before the job recorded the delay as over.
    world.run.status = 'RUNNING';
    const [step] = world.run.nodeResults;
    if (step) {
      step.output = {
        paused: true,
        resume: { moduleId: 'automation' },
        resumeAt: DELAY_ENDS.toISOString(),
      };
    }

    await world.sweepAt(5);
    await world.work();

    expect(world.resumed).toHaveLength(1);
  });

  it('retries a resume whose module access could not be verified', async () => {
    const world = createWorld();
    await world.pause();
    world.platform.areFlagsReadable = false;
    const [job] = world.jobs.values();

    await world.work();

    expect(job).toMatchObject({ attempts: 3, attemptsMade: 3 });
    expect(world.failedJobs).toHaveLength(1);
    expect(world.reportedErrors()).toContain(
      'WorkflowExecutionProcessor job failed',
    );
  });

  describe('once the run can no longer be recovered', () => {
    const DAY_MINUTES = 24 * 60;

    async function strand(world: ReturnType<typeof createWorld>) {
      await world.pause();
      world.platform.flags = OFF;
      await world.work();
    }

    it.each(['automation', 'publishing'] as const)(
      'ends a run started from %s and names the module that stayed off',
      async (startedFrom) => {
        const world = createWorld(startedFrom);
        await strand(world);
        await world.sweepAt(1);

        await world.sweepAt(DAY_MINUTES);
        expect(world.run.status).toBe('RUNNING');
        await world.sweepAt(DAY_MINUTES + 1);
        await world.sweepAt(DAY_MINUTES + 2);

        expect(world.notices).toEqual([
          'This run waited at a delay and could not continue within 24 hours of the delay ending, because Workflows is switched off.',
        ]);
        expect(world.run.status).toBe('FAILED');
        world.platform.flags = {};
        await world.sweepAt(DAY_MINUTES + 3);
        await world.work();
        expect(world.resumed).toEqual([]);
      },
    );

    it('leaves an overdue run alone while its module is allowed', async () => {
      const world = createWorld();
      await strand(world);
      await world.sweepAt(1);
      world.platform.flags = {};

      for (const days of [1, 3, 6]) {
        await world.sweepAt(days * DAY_MINUTES + 5);
        await world.work();
      }

      expect(world.run).toMatchObject({ error: null, status: 'RUNNING' });
      expect(world.notices).toEqual([]);
      expect(world.resumed).toEqual([]);
    });

    it('sends no notice at the first sweep for a run refused for days', async () => {
      const world = createWorld();
      await strand(world);

      await world.sweepAt(3 * DAY_MINUTES);
      await world.sweepAt(4 * DAY_MINUTES - 1);
      expect(world.notices).toEqual([]);
      expect(world.run).toMatchObject({ error: null, status: 'RUNNING' });

      await world.sweepAt(4 * DAY_MINUTES);
      expect(world.notices).toHaveLength(1);
    });

    it('does not pause a run again that went on while its refusal was stored', async () => {
      const world = createWorld();
      await strand(world);
      const [step] = world.run.nodeResults;
      world.beforeStepUpdate(() => {
        if (step) step.output = { data: 'brief' };
      });

      await world.sweepAt(1);

      expect(step?.output).toEqual({ data: 'brief' });
    });

    it('leaves a run whose resume job is still queued to that job', async () => {
      const world = createWorld();
      await world.pause();
      world.platform.flags = OFF;
      await world.sweepAt(DAY_MINUTES + 1);
      await world.sweepAt(3 * DAY_MINUTES);
      expect(world.run.status).toBe('RUNNING');

      world.platform.flags = {};
      await world.work();

      expect(world.resumed).toHaveLength(1);
      expect(world.run.status).toBe('COMPLETED');
    });

    it('leaves a run that also waits at a later delay', async () => {
      const world = createWorld();
      await strand(world);
      await world.sweepAt(1);
      world.run.nodeResults.push({
        nodeId: 'wait-longer',
        nodeType: 'delay',
        output: {
          paused: true,
          resumeAt: new Date(DELAY_ENDS.getTime() + 72 * HOUR_MS).toISOString(),
        },
        status: 'COMPLETED',
      });

      await world.sweepAt(DAY_MINUTES + 1);

      expect(world.run.status).toBe('RUNNING');
    });

    it('waits while access to the module cannot be verified', async () => {
      const world = createWorld();
      await strand(world);
      await world.sweepAt(1);
      world.platform.areFlagsReadable = false;

      await world.sweepAt(DAY_MINUTES + 1);

      expect(world.run.status).toBe('RUNNING');
    });
  });
});
