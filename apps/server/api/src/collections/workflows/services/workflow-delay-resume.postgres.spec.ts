import { randomUUID } from 'node:crypto';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { WorkflowCoreExecutorRegistrarService } from '@api/collections/workflows/services/workflow-core-executor-registrar.service';
import { WorkflowDelayRecoveryService } from '@api/collections/workflows/services/workflow-delay-recovery.service';
import { WorkflowEngineAdapterService } from '@api/collections/workflows/services/workflow-engine-adapter.service';
import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowExecutionPurgeService } from '@api/collections/workflows/services/workflow-execution-purge.service';
import {
  type WorkflowExecutionJobData,
  WorkflowExecutionQueueService,
} from '@api/collections/workflows/services/workflow-execution-queue.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import { WorkflowRunControlService } from '@api/collections/workflows/services/workflow-run-control.service';
import { WorkflowSchedulerService } from '@api/collections/workflows/services/workflow-scheduler.service';
import { WorkflowWebhookService } from '@api/collections/workflows/services/workflow-webhook.service';
import type { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { runOnWorkflowQueue } from '@api/collections/workflows/utils/workflow-delay-pause.util';
import { ModuleSwitchedOffException } from '@api/common/organization-modules/module-access-denial.util';
import { runWithOrganizationModule } from '@api/common/organization-modules/organization-module-execution.context';
import {
  MemberRole,
  WorkflowExecutionTrigger,
  WorkflowLifecycle,
  WorkflowStatus,
} from '@genfeedai/contracts';
import {
  AGENT_TURN_QUEUE,
  PLATFORM_SYSTEM_WORKFLOW_QUEUE,
  SCHEDULED_PUBLISH_QUEUE,
  WORKFLOW_BACKGROUND_QUEUE,
  WORKFLOW_EXECUTION_QUEUE,
} from '@genfeedai/contracts/queue';
import { PrismaClient } from '@genfeedai/prisma';
import type { NodeExecutor, WorkflowEngine } from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { Queue, Worker } from 'bullmq';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
vi.unmock('pg');
vi.unmock('bullmq');

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL. Every test uses fresh ids and rows are not cleaned up.
const connectionString = process.env.AGENT_MASTER_THREAD_TEST_DATABASE_URL;
const redisUrl = process.env.CRUN_TEST_REDIS_URL;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** In the constructor order of `WorkflowExecutionQueueService`. */
const QUEUE_NAMES = [
  WORKFLOW_EXECUTION_QUEUE,
  PLATFORM_SYSTEM_WORKFLOW_QUEUE,
  WORKFLOW_BACKGROUND_QUEUE,
  AGENT_TURN_QUEUE,
  SCHEDULED_PUBLISH_QUEUE,
] as const;

type StoredJob = {
  data: WorkflowExecutionJobData;
  delay: number;
  getState: () => Promise<string>;
  id: string;
  queueName: string;
  state: 'completed' | 'delayed';
};

/** What Redis holds: like BullMQ, an id that is taken is never added again. */
class QueueStore {
  readonly jobs = new Map<string, StoredJob>();
  isReachable = true;

  queue(queueName: string) {
    return {
      add: async (
        _name: string,
        data: WorkflowExecutionJobData,
        { delay = 0, jobId: id }: { delay?: number; jobId: string },
      ) => {
        if (!this.isReachable) throw new Error('Redis is not reachable');
        const job = this.jobs.get(id) ?? {
          data,
          delay,
          id,
          getState: async () => this.jobs.get(id)?.state ?? 'unknown',
          queueName,
          state: 'delayed' as const,
        };
        this.jobs.set(id, job);
        return job;
      },
      getJob: async (id: string) => {
        const job = this.jobs.get(id);
        return job?.queueName === queueName ? job : undefined;
      },
    };
  }

  waiting(organizationId: string): StoredJob[] {
    return [...this.jobs.values()].filter(
      ({ data, state }) =>
        state === 'delayed' &&
        data.delayResumeData?.organizationId === organizationId,
    );
  }
}

type Step = {
  config: Record<string, unknown>;
  id: string;
  /** The output of the step before it, and the input it is handed to. */
  link?: { sourceHandle: string; targetHandle: string };
  type: string;
};

const step = (id: string): Step => ({
  config: { operator: 'isEmpty' },
  id,
  type: 'condition',
});
/** One of the few actions a resumed run may repeat after a failure. */
const RETRYABLE_ACTION_ID = 'article.review.load-context';
const retryable = (id: string, link?: Step['link']): Step => ({
  config: {
    actionId: RETRYABLE_ACTION_ID,
    parameters: { articleId: 'article-1' },
  },
  id,
  link,
  type: 'genfeedAction',
});
const delay = (id: string, duration = 30, unit = 'minutes'): Step => ({
  config: { duration, mode: 'fixed', unit },
  id,
  type: 'delay',
});

/**
 * #14345: a run that pauses at a delay resumes, whoever started it. The
 * executor, its claims, the run rows, the queue service, the sweeps and the
 * entry points are the real ones. The Redis behind the queue service is a map,
 * except in the last block.
 */
describe.skipIf(!connectionString)(
  'runs that reach a delay against PostgreSQL (#14345)',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!prisma) {
        throw new Error('AGENT_MASTER_THREAD_TEST_DATABASE_URL is required');
      }
      return prisma;
    };

    let organizationId: string;
    let userId: string;
    let store: QueueStore;
    /** Steps that ran, in order, with what they were given. */
    let ran: Array<{ id: string; inputs: unknown[] }>;
    let failing: Set<string>;
    let isModuleOff: boolean;

    /** A workflow whose steps run one after another, as published. */
    async function createWorkflow(
      steps: Step[],
      config: Record<string, unknown> = {},
    ) {
      const id = randomUUID();
      const graph = {
        edges: steps.slice(1).map(({ id: target, link }, index) => ({
          ...link,
          id: `to-${target}`,
          source: steps[index]?.id,
          target,
        })),
        nodes: steps.map((node, index) => ({
          data: { config: node.config, label: node.id },
          id: node.id,
          position: { x: index * 200, y: 0 },
          type: node.type,
        })),
      };
      // It and its version reference each other: one statement inserts both.
      await database().$executeRaw`
        WITH workflow AS (
          INSERT INTO workflows (id, label, status, lifecycle, "userId", "organizationId", "currentVersionId", "isScheduleEnabled", config, "updatedAt")
          VALUES (${id}, 'Wait, then go on', ${WorkflowStatus.ACTIVE}, ${WorkflowLifecycle.PUBLISHED}, ${userId}, ${organizationId}, ${id}, true, ${JSON.stringify(config)}::jsonb, now())
          RETURNING id
        )
        INSERT INTO workflow_versions (id, "workflowId", "organizationId", "userId", version, graph, "contentHash")
        SELECT ${id}, id, ${organizationId}, ${userId}, 1,
               ${JSON.stringify(graph)}::jsonb, ${`sha256:v1:${'0'.repeat(64)}`}
        FROM workflow`;
      return id;
    }

    /** Everything one API or worker process holds in memory. */
    function bootProcess(
      queues: unknown[] = QUEUE_NAMES.map((n) => store.queue(n)),
    ) {
      const db = asPrismaService(database());
      const logger = createMockLogger();
      const moduleAccess = {
        assertAccess: async () => {
          if (isModuleOff) throw new ModuleSwitchedOffException('automation');
        },
      };
      const executions = new WorkflowExecutionsService(
        db,
        logger,
        { emitExecutionOutcome: async () => undefined } as never,
        {
          afterCommit: async () => undefined,
          recordInTransaction: async () => undefined,
        } as never,
        {} as never,
        {} as never,
      );
      const queue = new (
        WorkflowExecutionQueueService as unknown as new (
          ...args: unknown[]
        ) => WorkflowExecutionQueueService
      )(...queues, logger, moduleAccess);

      const registerCoreSteps = (engine: WorkflowEngine) => {
        const observed = {
          registerExecutor: (type: string, executor: NodeExecutor) =>
            engine.registerExecutor(type, async (node, inputs, context) => {
              ran.push({ id: node.id, inputs: [...inputs.values()] });
              if (failing.has(node.id)) throw new Error('Request timed out');
              return executor(node, inputs, context);
            }),
        } as unknown as WorkflowEngine;
        new WorkflowCoreExecutorRegistrarService(
          {
            wrapEngineExecutor: () => async () => undefined,
          } as unknown as WorkflowEngineExecutorHelperService,
          logger,
        ).register(observed);
        observed.registerExecutor(RETRYABLE_ACTION_ID, async () => ({
          article: {},
          harnessContext: {},
          modelConfig: {},
          organizationId,
        }));
      };
      const engine = new WorkflowEngineAdapterService(
        logger,
        { register: registerCoreSteps } as never,
        {} as never,
      );
      const executor = new WorkflowExecutorService(
        db,
        logger,
        engine,
        executions,
        queue,
      );
      const workflows = {
        findOne: (where: { id: string; organizationId?: string }) =>
          database().workflow.findFirst({
            where: { ...where, isDeleted: false },
          }),
      } as unknown as WorkflowsService;

      return {
        executions,
        executor,
        queue,
        recovery: new WorkflowDelayRecoveryService(
          db,
          executions,
          queue,
          logger,
          executor,
          moduleAccess as never,
        ),
        runControl: new WorkflowRunControlService(
          workflows,
          executor,
          executions,
        ),
        scheduler: new WorkflowSchedulerService(
          db,
          logger,
          {} as never,
          executor,
          queue,
          moduleAccess as never,
          {} as never,
          executions,
        ),
        staleRuns: new WorkflowExecutionPurgeService(db, logger),
        webhooks: new WorkflowWebhookService(
          db,
          {} as never,
          workflows,
          moduleAccess as never,
          executor,
        ),
        /** The delay passes and a worker runs the one job that is due. */
        workNextJob: async () => {
          const jobs = store.waiting(organizationId);
          expect(jobs).toHaveLength(1);
          const [job] = jobs;
          if (!job?.data.delayResumeData) throw new Error('No resume job');
          job.state = 'completed';
          return executor.resumeAfterDelay(job.data.delayResumeData);
        },
      };
    }

    const readRun = (id: string) =>
      database().workflowExecution.findFirstOrThrow({
        where: { id, isDeleted: false, organizationId },
      });
    const latestRun = (workflowId: string) =>
      database().workflowExecution.findFirst({
        where: { isDeleted: false, organizationId, workflowId },
      });
    const workflowStatus = async (id: string) =>
      (
        await database().workflow.findFirstOrThrow({
          where: { id, isDeleted: false, organizationId },
        })
      ).status;
    const stepsRun = () => ran.map(({ id }) => id);

    /** Moves the end of a recorded delay, as if the run had paused earlier. */
    async function endDelayAt(executionId: string, resumeAt: Date) {
      await database().$executeRaw`
        UPDATE workflow_execution_node_results
        SET output = jsonb_set(output, '{resumeAt}', to_jsonb(${resumeAt.toISOString()}::text))
        WHERE "executionId" = ${executionId} AND "nodeType" = 'delay'`;
    }

    const startManually = (
      process: ReturnType<typeof bootProcess>,
      workflowId: string,
    ) =>
      process.executor.executeManualWorkflow(
        workflowId,
        userId,
        organizationId,
        {},
      );

    beforeEach(async () => {
      const db = database();
      organizationId = randomUUID();
      userId = randomUUID();
      store = new QueueStore();
      ran = [];
      failing = new Set();
      isModuleOff = false;
      await db.user.create({ data: { handle: userId, id: userId } });
      await db.organization.create({
        data: {
          id: organizationId,
          label: organizationId,
          slug: organizationId,
          userId,
        },
      });
      const role = await db.role.create({
        data: { key: randomUUID(), label: 'Owner' },
      });
      const brand = await db.brand.create({
        data: { label: 'Brand', organizationId, slug: randomUUID(), userId },
      });
      await db.member.create({
        data: {
          currentBrandId: brand.id,
          organizationId,
          roleId: role.id,
          userId,
        },
      });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it('completes a manual run after its delay', async () => {
      const process = bootProcess();
      const workflowId = await createWorkflow([
        step('first'),
        delay('wait'),
        step('last'),
      ]);

      const { executionId } = await startManually(process, workflowId);

      expect((await readRun(executionId)).status).toBe('RUNNING');
      expect(stepsRun()).toEqual(['first', 'wait']);
      const [job] = store.waiting(organizationId);
      expect(job?.queueName).toBe(WORKFLOW_EXECUTION_QUEUE);
      expect(job?.delay).toBeGreaterThan(29 * MINUTE_MS);
      expect(job?.delay).toBeLessThanOrEqual(30 * MINUTE_MS);

      await process.workNextJob();

      expect((await readRun(executionId)).status).toBe('COMPLETED');
      expect(stepsRun()).toEqual(['first', 'wait', 'last']);
      expect(store.waiting(organizationId)).toEqual([]);
    });

    it('completes a scheduled run and keeps its workflow active', async () => {
      const process = bootProcess();
      const workflowId = await createWorkflow([delay('wait'), step('last')]);

      await process.scheduler.executeScheduledWorkflow(workflowId, 'fire-1');
      // The fire answers once the run has started, not once it has paused.
      await vi.waitFor(
        () => expect(store.waiting(organizationId)).toHaveLength(1),
        5_000,
      );
      const run = await latestRun(workflowId);
      expect(run).toMatchObject({
        status: 'RUNNING',
        trigger: WorkflowExecutionTrigger.SCHEDULED,
      });

      await process.workNextJob();

      expect((await latestRun(workflowId))?.status).toBe('COMPLETED');
      expect(await workflowStatus(workflowId)).toBe(WorkflowStatus.ACTIVE);
    });

    it('completes a webhook run under the module it started in', async () => {
      const process = bootProcess();
      const webhookId = `hook-${randomUUID()}`;
      await createWorkflow([delay('wait'), step('last')], { webhookId });

      const { runId } = await process.webhooks.triggerViaWebhook(webhookId, {});

      expect(store.waiting(organizationId)[0]?.data).toMatchObject({
        organizationModuleContext: { moduleId: 'automation', organizationId },
      });
      await process.workNextJob();
      expect((await readRun(runId)).status).toBe('COMPLETED');
    });

    it('completes a failed run that is resumed and then reaches a delay', async () => {
      const process = bootProcess();
      const workflowId = await createWorkflow([
        retryable('first'),
        delay('wait'),
        step('last'),
      ]);
      failing.add('first');
      const { executionId } = await startManually(process, workflowId);
      expect((await readRun(executionId)).status).toBe('FAILED');

      failing.clear();
      await process.runControl.resumeFromFailed(
        workflowId,
        executionId,
        userId,
        organizationId,
      );
      await process.workNextJob();

      expect((await readRun(executionId)).status).toBe('COMPLETED');
    });

    it('hands the step after a delay the same input when that step is retried', async () => {
      const process = bootProcess();
      const workflowId = await createWorkflow([
        retryable('first'),
        {
          ...delay('wait'),
          link: { sourceHandle: 'organizationId', targetHandle: 'trigger' },
        },
        retryable('last', { sourceHandle: 'data', targetHandle: 'focus' }),
      ]);
      failing.add('last');
      const { executionId } = await startManually(process, workflowId);
      await process.workNextJob();
      expect((await readRun(executionId)).status).toBe('FAILED');

      failing.clear();
      await process.runControl.resumeFromFailed(
        workflowId,
        executionId,
        userId,
        organizationId,
      );

      expect((await readRun(executionId)).status).toBe('COMPLETED');
      // It did not wait a second time.
      expect(stepsRun()).toEqual(['first', 'wait', 'last', 'last']);
      expect(ran[2]?.inputs).toContain(organizationId);
      expect(ran[3]?.inputs).toEqual(ran[2]?.inputs);
    });

    it('waits at each of two delays in one run', async () => {
      const process = bootProcess();
      const workflowId = await createWorkflow([
        delay('wait-1'),
        step('middle'),
        delay('wait-2'),
        step('last'),
      ]);

      const { executionId } = await startManually(process, workflowId);
      await process.workNextJob();

      expect((await readRun(executionId)).status).toBe('RUNNING');
      expect(stepsRun()).toEqual(['wait-1', 'middle', 'wait-2']);

      await process.workNextJob();

      expect((await readRun(executionId)).status).toBe('COMPLETED');
      expect(stepsRun()).toEqual(['wait-1', 'middle', 'wait-2', 'last']);
    });

    it('keeps the first resume job when a paused run is delivered again', async () => {
      const process = bootProcess();
      const workflowId = await createWorkflow([delay('wait'), step('last')]);
      const { executionId } = await runOnWorkflowQueue(
        WORKFLOW_BACKGROUND_QUEUE,
        () => startManually(process, workflowId),
      );
      const [first] = store.waiting(organizationId);
      expect(first?.queueName).toBe(WORKFLOW_BACKGROUND_QUEUE);

      // Redelivered to another process, and on another queue.
      await bootProcess().executor.continueExistingExecution(executionId, {
        data: {},
        organizationId,
        platform: 'manual',
        type: 'manual',
        userId,
      });

      expect(store.waiting(organizationId)).toEqual([first]);
      expect(stepsRun()).toEqual(['wait']);
      await process.workNextJob();
      expect((await readRun(executionId)).status).toBe('COMPLETED');
    });

    it('does nothing for a run that was cancelled while it waited', async () => {
      const process = bootProcess();
      const workflowId = await createWorkflow([delay('wait'), step('last')]);
      const { executionId } = await startManually(process, workflowId);
      await process.executions.cancelExecution(executionId, organizationId);

      await process.workNextJob();

      expect((await readRun(executionId)).status).toBe('CANCELLED');
      expect(stepsRun()).toEqual(['wait']);
    });

    describe('a member held to some brands (#14732)', () => {
      let keptBrandId: string;
      let runBrandId: string;

      beforeEach(async () => {
        vi.stubEnv('GENFEED_CLOUD', '1');
        const db = database();
        const createBrand = () =>
          db.brand.create({
            data: { label: 'B', organizationId, slug: randomUUID(), userId },
          });
        runBrandId = (await createBrand()).id;
        keptBrandId = (await createBrand()).id;
        const role = await db.role.upsert({
          create: { key: MemberRole.CREATOR, label: MemberRole.CREATOR },
          update: {},
          where: { key: MemberRole.CREATOR },
        });
        await assign([runBrandId, keptBrandId], role.id);
      });
      afterEach(() => vi.unstubAllEnvs());

      async function assign(brandIds: string[], roleId?: string) {
        const member = await database().member.findFirstOrThrow({
          select: { id: true },
          where: { isDeleted: false, organizationId, userId },
        });
        await database().member.update({
          data: {
            brands: { set: brandIds.map((id) => ({ id })) },
            ...(roleId ? { roleId } : {}),
          },
          where: { id: member.id },
        });
      }

      const start = async (
        process: ReturnType<typeof bootProcess>,
        pause: Step,
      ) => {
        const workflowId = await createWorkflow([
          step('first'),
          pause,
          step('last'),
        ]);
        const { executionId } = await runWithBrandLimit([runBrandId], () =>
          startManually(process, workflowId),
        );
        expect((await readRun(executionId)).status).toBe('RUNNING');
        return { executionId, workflowId };
      };
      const gate: Step = {
        config: {},
        id: 'review',
        type: 'reviewGate',
      };
      const approve = (
        process: ReturnType<typeof bootProcess>,
        run: { executionId: string; workflowId: string },
      ) =>
        process.executor.submitReviewGateApproval(
          run.workflowId,
          run.executionId,
          userId,
          organizationId,
          'review',
          true,
        );

      it('stops at the delay when the brand was taken away', async () => {
        const process = bootProcess();
        const { executionId } = await start(process, delay('wait'));
        await assign([keptBrandId]);

        await process.workNextJob();

        const run = await readRun(executionId);
        expect(run.status).toBe('FAILED');
        expect(run.error).toContain('no longer has access to a brand');
        expect(stepsRun()).toEqual(['first', 'wait']);
      });

      it('stops at the review when the brand was taken away', async () => {
        const process = bootProcess();
        const run = await start(process, gate);
        await assign([keptBrandId]);

        await expect(approve(process, run)).rejects.toThrow(
          'no longer has access to a brand',
        );

        expect((await readRun(run.executionId)).status).toBe('FAILED');
        expect(stepsRun()).toEqual(['first']);
      });

      it('goes on after the delay and the review while the brand is assigned', async () => {
        const process = bootProcess();
        const delayed = await start(process, delay('wait'));
        await process.workNextJob();
        expect((await readRun(delayed.executionId)).status).toBe('COMPLETED');

        const reviewed = await start(process, gate);
        await approve(process, reviewed);
        expect((await readRun(reviewed.executionId)).status).toBe('COMPLETED');
      });
    });

    describe('a pause whose resume job was never queued', () => {
      /** The queue cannot be reached: the same rows as a crash leaves. */
      async function strandRun(queueName: string = WORKFLOW_EXECUTION_QUEUE) {
        const process = bootProcess();
        const workflowId = await createWorkflow([
          step('first'),
          delay('wait'),
          step('last'),
        ]);
        store.isReachable = false;
        const { executionId } = await runOnWorkflowQueue(queueName, () =>
          startManually(process, workflowId),
        );
        store.isReachable = true;
        expect((await readRun(executionId)).status).toBe('RUNNING');
        expect(store.waiting(organizationId)).toEqual([]);
        return { executionId, process };
      }

      it('is resumed once its delay is over, on the queue it belongs to', async () => {
        const { executionId, process } = await strandRun(
          WORKFLOW_BACKGROUND_QUEUE,
        );

        await process.recovery.recoverOverdueDelays();
        expect(store.waiting(organizationId)).toEqual([]);

        await endDelayAt(executionId, new Date(Date.now() - 2 * MINUTE_MS));
        await process.recovery.recoverOverdueDelays();
        await process.recovery.recoverOverdueDelays();

        const jobs = store.waiting(organizationId);
        expect(jobs).toHaveLength(1);
        expect(jobs[0]?.queueName).toBe(WORKFLOW_BACKGROUND_QUEUE);
        await process.workNextJob();
        expect((await readRun(executionId)).status).toBe('COMPLETED');
        expect(stepsRun()).toEqual(['first', 'wait', 'last']);
        expect(ran[2]?.inputs).toEqual([
          expect.objectContaining({ data: expect.anything() }),
        ]);

        await process.recovery.recoverOverdueDelays();
        expect(store.waiting(organizationId)).toEqual([]);
      });

      it.each([
        [23, 1],
        [25, 0],
      ])(
        '%i hours after its delay ended gets %i resume jobs',
        async (hours, expected) => {
          const { executionId, process } = await strandRun();
          await endDelayAt(executionId, new Date(Date.now() - hours * HOUR_MS));

          await process.recovery.recoverOverdueDelays();

          expect(store.waiting(organizationId)).toHaveLength(expected);
          expect((await readRun(executionId)).status).toBe('RUNNING');
        },
      );

      it('ends 24 hours after its module was first seen refused (#14819)', async () => {
        const { executionId, process } = await runWithOrganizationModule(
          { moduleId: 'automation', organizationId },
          () => strandRun(),
        );
        const start = Date.now();
        await endDelayAt(executionId, new Date(start - 3 * DAY_MS));
        const sweepAfter = (hours: number) =>
          process.recovery.recoverOverdueDelays(
            new Date(start + hours * HOUR_MS),
          );
        isModuleOff = true;

        await sweepAfter(0);
        await sweepAfter(23);
        expect((await readRun(executionId)).status).toBe('RUNNING');

        await sweepAfter(24);
        expect(await readRun(executionId)).toMatchObject({
          error: expect.stringContaining('because Workflows is switched off'),
          status: 'FAILED',
        });
      });
    });

    it('does not fail a run in a long delay as stale, and fails it once the delay is long over', async () => {
      const process = bootProcess();
      const workflowId = await createWorkflow([
        delay('wait', 30, 'days'),
        step('last'),
      ]);
      const { executionId } = await startManually(process, workflowId);
      const makeSilent = () => database().$executeRaw`
        UPDATE workflow_executions
        SET "updatedAt" = ${new Date(Date.now() - 20 * DAY_MS)}
        WHERE id = ${executionId}`;

      await makeSilent();
      await process.staleRuns.failStaleExecutions();
      expect((await readRun(executionId)).status).toBe('RUNNING');

      await endDelayAt(executionId, new Date(Date.now() - 2 * DAY_MS));
      await makeSilent();
      await process.staleRuns.failStaleExecutions();
      expect((await readRun(executionId)).status).toBe('FAILED');
    });

    describe.skipIf(!redisUrl)('through BullMQ on Redis', () => {
      /** Real queues under their own prefix, and a worker on the first one. */
      function openQueues() {
        const connection = { maxRetriesPerRequest: null, url: redisUrl };
        const prefix = `delay-resume-${randomUUID()}`;
        const queues = QUEUE_NAMES.map(
          (name) => new Queue(name, { connection, prefix }),
        );
        const process = bootProcess(queues);
        const resumed: string[] = [];
        const worker = new Worker<WorkflowExecutionJobData>(
          WORKFLOW_EXECUTION_QUEUE,
          async ({ data }) => {
            if (!data.delayResumeData) return;
            resumed.push(data.delayResumeData.delayNodeId);
            await process.executor.resumeAfterDelay(data.delayResumeData);
          },
          { connection, prefix },
        );
        return {
          close: async () => {
            await worker.close();
            await queues[0]?.obliterate({ force: true });
            await Promise.all(queues.map((queue) => queue.close()));
          },
          process,
          queue: queues[0] as Queue<WorkflowExecutionJobData>,
          resumed,
        };
      }

      it('resumes a run once, when its delay is over', async () => {
        const { close, process, queue, resumed } = openQueues();
        try {
          const workflowId = await createWorkflow([
            delay('wait', 2, 'seconds'),
            step('last'),
          ]);
          const { executionId } = await startManually(process, workflowId);
          expect(await queue.getDelayedCount()).toBe(1);

          // Delivered again while it is paused.
          await process.executor.continueExistingExecution(executionId, {
            data: {},
            organizationId,
            platform: 'manual',
            type: 'manual',
            userId,
          });
          expect(await queue.getDelayedCount()).toBe(1);

          await vi.waitFor(
            async () =>
              expect((await readRun(executionId)).status).toBe('COMPLETED'),
            { interval: 100, timeout: 15_000 },
          );
          expect(resumed).toEqual(['wait']);
          expect(stepsRun()).toEqual(['wait', 'last']);
        } finally {
          await close();
        }
      }, 30_000);

      it('wakes the same waiting step again after its last wake-up is done', async () => {
        const { close, process, queue, resumed } = openQueues();
        try {
          const workflowId = await createWorkflow([step('last')]);
          const { executionId } = await startManually(process, workflowId);
          const wakeUp = () =>
            process.queue.queueWaitingNodeWakeUp({
              executionId,
              nodeId: 'agent-run',
              organizationId,
              triggerEvent: {
                data: {},
                organizationId,
                platform: 'manual',
                type: 'manual',
                userId,
              },
              userId,
              workflowId,
            });

          for (const count of [1, 2]) {
            await wakeUp();
            await vi.waitFor(
              async () => {
                expect(resumed).toHaveLength(count);
                expect(await queue.getCompletedCount()).toBe(1);
              },
              { interval: 100, timeout: 10_000 },
            );
          }
          expect(resumed).toEqual(['agent-run', 'agent-run']);
        } finally {
          await close();
        }
      }, 30_000);
    });
  },
);
