import { randomUUID } from 'node:crypto';
import type { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import type { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { WorkflowAgentEventExecutorRegistrarService } from '@api/collections/workflows/services/workflow-agent-event-executor-registrar.service';
import { WorkflowEngineAdapterService } from '@api/collections/workflows/services/workflow-engine-adapter.service';
import type { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import type { DelayResumeJobData } from '@api/collections/workflows/services/workflow-executor.types';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { AgentEventRunService } from '@api/services/agent-event-run/agent-event-run.service';
import { AgentEventWaitService } from '@api/services/agent-event-run/agent-event-wait.service';
import { AgentRuntimeService } from '@api/services/agent-runtime/agent-runtime.service';
import { WorkflowLifecycle, WorkflowStatus } from '@genfeedai/contracts';
import {
  AgentEventRunStatus,
  PrismaClient,
  WorkflowExecutionStatus,
} from '@genfeedai/prisma';
import type { WorkflowEngine } from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
vi.unmock('pg');

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL. Every test uses fresh ids and rows are not cleaned up.
const connectionString = process.env.AGENT_MASTER_THREAD_TEST_DATABASE_URL;

const HOUR_MS = 60 * 60 * 1000;
const DAILY_LIMIT = 40;
const STEP_ID = 'agent-run';

/**
 * #14337: an event whose agent has its credits held by a run in progress waits
 * and starts later. The workflow executor, its claims, the spend reads, the
 * runtime and the sweep are the real ones over real rows. Only the queues are
 * stood in for: a wake-up is a captured job, and an agent turn is the run row
 * its enqueue writes.
 */
describe.skipIf(!connectionString)(
  'agent events waiting for credits against PostgreSQL (#14337)',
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
    let brandId: string;
    let strategyId: string;
    let workflowId: string;
    let turnWorkflowId: string;
    let isWithheld: ReturnType<typeof vi.fn<() => Promise<boolean>>>;

    /** A workflow and its version reference each other: one statement inserts both. */
    async function createWorkflow(graph: Record<string, unknown>) {
      const id = randomUUID();
      await database().$executeRaw`
        WITH workflow AS (
          INSERT INTO workflows (id, label, status, lifecycle, "userId", "organizationId", "currentVersionId", "updatedAt")
          VALUES (${id}, 'Reply to mentions', ${WorkflowStatus.ACTIVE}, ${WorkflowLifecycle.PUBLISHED}, ${userId}, ${organizationId}, ${id}, now())
          RETURNING id
        )
        INSERT INTO workflow_versions (id, "workflowId", "organizationId", "userId", version, graph, "contentHash")
        SELECT ${id}, id, ${organizationId}, ${userId}, 1,
               ${JSON.stringify(graph)}::jsonb, ${`sha256:v1:${'0'.repeat(64)}`}
        FROM workflow`;
      return id;
    }

    async function createAgentRun(input: {
      budget: number;
      content?: string;
      idempotencyKey?: string;
      runStrategyId?: string;
    }) {
      const run = await database().workflowExecution.create({
        data: {
          idempotencyKey: input.idempotencyKey,
          organizationId,
          result: {
            inputValues: {
              request: { content: input.content, creditBudget: input.budget },
            },
            metadata: { strategyId: input.runStrategyId ?? strategyId },
          },
          status: WorkflowExecutionStatus.RUNNING,
          userId,
          workflowId: turnWorkflowId,
          workflowVersionId: turnWorkflowId,
        },
      });
      return run.id;
    }

    async function endAgentRun(runId: string, spent: number) {
      await database().creditTransaction.create({
        data: {
          amount: spent,
          category: 'deduct',
          organizationId,
          workflowExecutionId: runId,
        },
      });
      await database().workflowExecution.update({
        data: { status: WorkflowExecutionStatus.COMPLETED },
        where: { id: runId, isDeleted: false, organizationId },
      });
    }

    /** Everything one API or worker process holds in memory. */
    function bootProcess() {
      const db = asPrismaService(database());
      const logger = createMockLogger();
      const strategies = {
        findOneById: async (id: string, orgId: string) => {
          const row = await database().agentStrategy.findFirst({
            where: { id, isDeleted: false, organizationId: orgId },
          });
          const config = row?.config as Record<string, unknown> | undefined;
          return row && { ...row, ...config, config, model: null };
        },
        syncDailySpend: async () => undefined,
      } as unknown as AgentStrategiesService;
      const spend = new AgentStrategySpendService(db, {
        get: (key: string) =>
          key === 'DATABASE_URL' ? connectionString : undefined,
      });
      const runtime = new AgentRuntimeService(
        logger,
        {
          create: async () => ({ id: `thread-${randomUUID()}` }),
        } as unknown as AgentThreadsService,
        {
          enqueueWorkflow: async (request: {
            idempotencyKey?: string;
            inputValues: {
              request: { content: string; creditBudget?: number };
            };
          }) => {
            const { idempotencyKey } = request;
            const { content, creditBudget } = request.inputValues.request;
            const existing = await database().workflowExecution.findFirst({
              where: { idempotencyKey, isDeleted: false, organizationId },
            });
            return {
              executionId:
                existing?.id ??
                (await createAgentRun({
                  budget: creditBudget ?? 0,
                  content,
                  idempotencyKey,
                })),
            };
          },
        } as unknown as SystemWorkflowRunnerService,
        spend,
        db,
      );
      const eventRuns = new AgentEventRunService(
        db,
        strategies,
        runtime,
        spend,
        logger,
      );
      eventRuns.bindContentGate({ isWithheld });
      const registrar = new WorkflowAgentEventExecutorRegistrarService(
        eventRuns,
      );
      const executions = new WorkflowExecutionsService(
        db,
        logger,
        { emitExecutionOutcome: async () => undefined } as never,
        {
          afterCommit: async () => undefined,
          recordInTransaction: async () => undefined,
        } as never,
        strategies,
        spend,
      );
      const executor = new WorkflowExecutorService(
        db,
        logger,
        new WorkflowEngineAdapterService(
          logger,
          {
            register: (engine: WorkflowEngine) => registrar.register(engine),
          } as never,
          {} as never,
        ),
        executions,
        {} as unknown as WorkflowExecutionQueueService,
      );
      const jobs: DelayResumeJobData[] = [];
      const waits = new AgentEventWaitService(
        db,
        strategies,
        spend,
        executions,
        {
          queueWaitingNodeWakeUp: async ({
            nodeId,
            ...run
          }: Parameters<
            WorkflowExecutionQueueService['queueWaitingNodeWakeUp']
          >[0]) => {
            // The sweep covers every tenant, other tests' included.
            if (run.organizationId !== organizationId) return;
            jobs.push({
              ...run,
              delayNodeId: nodeId,
              nodeOutputCache: {},
              remainingNodeIds: [],
            });
          },
        } as unknown as WorkflowExecutionQueueService,
        logger,
      );
      return {
        /** One queued trigger event, and the workflow run it answered with. */
        deliver: async (
          postId = 'post-1',
          deliveryId: string = randomUUID(),
        ) => {
          const [run] = await executor.handleTriggerEvent(
            {
              data: { postId, text: `Which tool drafts posts? (${postId})` },
              organizationId,
              platform: 'twitter',
              type: 'mentionTrigger',
              userId,
            },
            { idempotencyKeyPrefix: deliveryId },
          );
          if (!run?.executionId) {
            throw new Error(run?.error ?? 'No workflow answered the event');
          }
          return run;
        },
        /** One sweep's jobs, not yet run. */
        jobsOfSweep: async () => {
          jobs.length = 0;
          await waits.wakeWaitingEvents();
          return [...jobs];
        },
        resume: (job: DelayResumeJobData) => executor.resumeAfterDelay(job),
        /** One minute's sweep, and the worker running what it queued. */
        sweep: async () => {
          jobs.length = 0;
          await waits.wakeWaitingEvents();
          for (const job of [...jobs]) await executor.resumeAfterDelay(job);
          return jobs.length;
        },
      };
    }

    const eventRow = (postOrder = 0) =>
      database()
        .agentEventRun.findMany({
          orderBy: { createdAt: 'asc' },
          where: { isDeleted: false, organizationId, strategyId },
        })
        .then((rows) => rows[postOrder]);

    const step = (executionId: string) =>
      database().workflowExecutionNodeResult.findFirstOrThrow({
        select: { output: true, status: true },
        where: { executionId, nodeId: STEP_ID, organizationId },
      });

    const runStatus = async (executionId: string) =>
      (
        await database().workflowExecution.findFirstOrThrow({
          where: { id: executionId, isDeleted: false, organizationId },
        })
      ).status;

    /** Agent runs an event started; the run that held the credits has no key. */
    const startedRuns = () =>
      database().workflowExecution.findMany({
        where: {
          idempotencyKey: { contains: 'agent-event:' },
          isDeleted: false,
          organizationId,
          workflowId: turnWorkflowId,
        },
      });

    const ageWait = (hours: number) =>
      database().agentEventRun.updateMany({
        data: { createdAt: new Date(Date.now() - hours * HOUR_MS) },
        where: { isDeleted: false, organizationId, strategyId },
      });

    beforeEach(async () => {
      const db = database();
      organizationId = randomUUID();
      userId = randomUUID();
      isWithheld = vi.fn(async () => false);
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
        data: {
          label: 'Brand',
          organizationId,
          slug: randomUUID(),
          userId,
        },
      });
      brandId = brand.id;
      await db.member.create({
        data: {
          currentBrandId: brand.id,
          organizationId,
          roleId: role.id,
          userId,
        },
      });
      const strategy = await db.agentStrategy.create({
        data: {
          agentType: 'x_content',
          config: {
            autonomyMode: 'SUPERVISED',
            dailyCreditBudget: DAILY_LIMIT,
          },
          isActive: true,
          label: 'Launch writer',
          organizationId,
          userId,
        },
      });
      strategyId = strategy.id;
      turnWorkflowId = await createWorkflow({ edges: [], nodes: [] });
      workflowId = await createWorkflow({
        edges: [
          ['text', 'eventText'],
          ['postId', 'eventId'],
        ].map(([sourceHandle, targetHandle]) => ({
          id: `mention-${targetHandle}`,
          source: 'mention',
          sourceHandle,
          target: STEP_ID,
          targetHandle,
        })),
        nodes: [
          {
            data: { config: {}, label: 'New mention' },
            id: 'mention',
            position: { x: 0, y: 0 },
            type: 'mentionTrigger',
          },
          {
            data: {
              config: {
                actionId: 'agentEventRun',
                parameters: {
                  instruction: 'Draft a reply post',
                  strategyId,
                },
              },
              label: 'Run agent',
            },
            id: STEP_ID,
            position: { x: 200, y: 0 },
            type: 'genfeedAction',
          },
        ],
      });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it('waits for a run in progress and starts once that run ends', async () => {
      const holding = await createAgentRun({ budget: DAILY_LIMIT });
      const worker = bootProcess();

      const run = await worker.deliver();

      expect(await runStatus(run.executionId)).toBe('RUNNING');
      await expect(step(run.executionId)).resolves.toMatchObject({
        output: {
          message: expect.stringContaining('Waiting for credits'),
          reason: 'waiting_for_credits',
          started: false,
        },
        status: 'RUNNING',
      });
      // Nothing is held while it waits, and the row carries no event text.
      expect(
        await database().workflowNodeClaim.count({
          where: { executionId: run.executionId, organizationId },
        }),
      ).toBe(0);
      expect(JSON.stringify(await eventRow())).not.toContain('Which tool');
      expect(await worker.sweep()).toBe(0);
      expect(await startedRuns()).toHaveLength(0);

      await endAgentRun(holding, 10);
      expect(await worker.sweep()).toBe(1);

      const [started] = await startedRuns();
      expect(started?.result).toMatchObject({
        inputValues: {
          request: {
            content: expect.stringContaining('Which tool drafts posts?'),
            creditBudget: DAILY_LIMIT - 10,
          },
        },
      });
      await expect(step(run.executionId)).resolves.toMatchObject({
        output: { agentExecutionId: started?.id, started: true },
        status: 'COMPLETED',
      });
      expect(await runStatus(run.executionId)).toBe('COMPLETED');
      expect((await eventRow())?.status).toBe(AgentEventRunStatus.STARTED);
      // The classifier costs money: one event, one check.
      expect(isWithheld).toHaveBeenCalledTimes(1);
      expect(await worker.sweep()).toBe(0);
      // The workflow still answers the next event.
      const workflow = await database().workflow.findFirstOrThrow({
        where: { id: workflowId, isDeleted: false, organizationId },
      });
      expect(workflow.status).toBe(WorkflowStatus.ACTIVE);
    });

    it('still skips the event of an agent whose settled spend used up the day', async () => {
      await endAgentRun(await createAgentRun({ budget: 0 }), DAILY_LIMIT);

      const run = await bootProcess().deliver();

      await expect(step(run.executionId)).resolves.toMatchObject({
        output: { reason: 'budget_reached', started: false },
        status: 'COMPLETED',
      });
      expect(await eventRow()).toBeUndefined();
    });

    it('stops waiting when settled spend uses up the day', async () => {
      const holding = await createAgentRun({ budget: DAILY_LIMIT });
      const worker = bootProcess();
      const run = await worker.deliver();

      await endAgentRun(holding, DAILY_LIMIT);
      await worker.sweep();

      await expect(step(run.executionId)).resolves.toMatchObject({
        output: { reason: 'budget_reached' },
        status: 'COMPLETED',
      });
      expect(await startedRuns()).toHaveLength(0);
    });

    /** Leaves the week as the only limit in reach; answers who holds it. */
    async function limitByWeek() {
      await database().agentStrategy.update({
        data: {
          config: {
            autonomyMode: 'SUPERVISED',
            dailyCreditBudget: 1_000,
            weeklyCreditBudget: DAILY_LIMIT,
          },
        },
        where: { id: strategyId, isDeleted: false, organizationId },
      });
      return strategyId;
    }

    /** Leaves the brand as the only limit in reach, taken by another agent. */
    async function limitByBrand() {
      const config = {
        autonomyMode: 'SUPERVISED',
        dailyCreditBudget: 1_000,
      };
      await database().organizationSetting.create({
        data: {
          agentPolicy: {
            creditGovernance: { brandDailyCreditCap: DAILY_LIMIT },
          },
          organizationId,
        },
      });
      await database().agentStrategy.update({
        data: { brandId, config },
        where: { id: strategyId, isDeleted: false, organizationId },
      });
      const other = await database().agentStrategy.create({
        data: {
          agentType: 'x_content',
          brandId,
          config,
          isActive: true,
          label: 'Second writer',
          organizationId,
          userId,
        },
      });
      return other.id;
    }

    it.each([
      ['weekly', limitByWeek],
      ['brand', limitByBrand],
    ])(
      'waits while a run in progress holds only the %s limit, and starts once it is free',
      async (_limit, applyLimit) => {
        const runStrategyId = await applyLimit();
        const holding = await createAgentRun({
          budget: DAILY_LIMIT,
          runStrategyId,
        });
        const worker = bootProcess();

        const run = await worker.deliver();

        await expect(step(run.executionId)).resolves.toMatchObject({
          output: { reason: 'waiting_for_credits', started: false },
          status: 'RUNNING',
        });
        expect(await worker.sweep()).toBe(0);

        await endAgentRun(holding, 10);
        await worker.sweep();

        const [started] = await startedRuns();
        expect(started?.result).toMatchObject({
          inputValues: { request: { creditBudget: DAILY_LIMIT - 10 } },
        });
      },
    );

    it.each([
      ['weekly', limitByWeek],
      ['brand', limitByBrand],
    ])(
      'skips an event once the %s limit is used up, arriving or waiting',
      async (_limit, applyLimit) => {
        const runStrategyId = await applyLimit();
        const holding = await createAgentRun({
          budget: DAILY_LIMIT,
          runStrategyId,
        });
        const worker = bootProcess();
        const waiting = await worker.deliver('post-1');

        await endAgentRun(holding, DAILY_LIMIT);
        await worker.sweep();
        const late = await worker.deliver('post-2');

        for (const { executionId } of [waiting, late]) {
          await expect(step(executionId)).resolves.toMatchObject({
            output: { reason: 'budget_reached', started: false },
            status: 'COMPLETED',
          });
        }
        expect(await startedRuns()).toHaveLength(0);
      },
    );

    it('gives up 24 hours after the event arrived, and says so', async () => {
      await createAgentRun({ budget: DAILY_LIMIT });
      const worker = bootProcess();
      const run = await worker.deliver();

      await ageWait(23.9);
      expect(await worker.sweep()).toBe(0);
      await ageWait(24);
      await worker.sweep();

      await expect(step(run.executionId)).resolves.toMatchObject({
        output: {
          message: expect.stringContaining('waited 24 hours'),
          reason: 'wait_expired',
          started: false,
        },
        status: 'COMPLETED',
      });
      expect(await runStatus(run.executionId)).toBe('COMPLETED');
      expect((await eventRow())?.status).toBe(AgentEventRunStatus.FAILED);
      expect(await startedRuns()).toHaveLength(0);
    });

    it('starts one run when two workers wake the event at once', async () => {
      const holding = await createAgentRun({ budget: DAILY_LIMIT });
      const [first, second] = [bootProcess(), bootProcess()];
      const run = await first.deliver();
      await endAgentRun(holding, 0);
      const [job] = await first.jobsOfSweep();
      const [sameJob] = await second.jobsOfSweep();

      await Promise.allSettled([first.resume(job), second.resume(sameJob)]);

      expect(await startedRuns()).toHaveLength(1);
      expect((await eventRow())?.status).toBe(AgentEventRunStatus.STARTED);
      await expect(step(run.executionId)).resolves.toMatchObject({
        output: { started: true },
        status: 'COMPLETED',
      });
    });

    it('answers a replay of the waiting event as a duplicate, and starts it once', async () => {
      const holding = await createAgentRun({ budget: DAILY_LIMIT });
      const worker = bootProcess();
      const run = await worker.deliver();

      const replay = await worker.deliver();

      expect(replay.executionId).not.toBe(run.executionId);
      await expect(step(replay.executionId)).resolves.toMatchObject({
        output: { reason: 'duplicate_event' },
        status: 'COMPLETED',
      });
      await endAgentRun(holding, 0);
      await worker.sweep();
      await worker.sweep();
      expect(await startedRuns()).toHaveLength(1);
    });

    it('goes on waiting when the queue delivers the same job again', async () => {
      const holding = await createAgentRun({ budget: DAILY_LIMIT });
      const worker = bootProcess();
      const run = await worker.deliver('post-1', 'job-7');
      const arrived = await eventRow();

      const redelivered = await worker.deliver('post-1', 'job-7');

      expect(redelivered.executionId).toBe(run.executionId);
      const waiting = await eventRow();
      expect(waiting?.status).toBe(AgentEventRunStatus.WAITING);
      expect(waiting?.createdAt).toEqual(arrived?.createdAt);
      await endAgentRun(holding, 0);
      await worker.sweep();
      expect(await startedRuns()).toHaveLength(1);
    });

    it('starts the event from the database alone after every process restarted', async () => {
      const holding = await createAgentRun({ budget: DAILY_LIMIT });
      const run = await bootProcess().deliver();
      await endAgentRun(holding, 0);

      await bootProcess().sweep();

      expect(await startedRuns()).toHaveLength(1);
      expect(await runStatus(run.executionId)).toBe('COMPLETED');
    });

    it('starts the event after a worker died holding its claim', async () => {
      const holding = await createAgentRun({ budget: DAILY_LIMIT });
      const worker = bootProcess();
      const run = await worker.deliver();
      await endAgentRun(holding, 0);
      const [job] = await worker.jobsOfSweep();
      // The worker claimed the event and died before it started the run.
      await database().agentEventRun.updateMany({
        data: { status: AgentEventRunStatus.CLAIMED },
        where: { isDeleted: false, organizationId, strategyId },
      });

      await bootProcess().resume(job);

      expect(await startedRuns()).toHaveLength(1);
      expect(await runStatus(run.executionId)).toBe('COMPLETED');
    });

    it('ends the wait when the agent is disabled', async () => {
      await createAgentRun({ budget: DAILY_LIMIT });
      const worker = bootProcess();
      const run = await worker.deliver();
      await database().agentStrategy.update({
        data: { isActive: false },
        where: { id: strategyId, isDeleted: false, organizationId },
      });

      await worker.sweep();

      expect(await runStatus(run.executionId)).toBe('FAILED');
      expect((await eventRow())?.status).toBe(AgentEventRunStatus.FAILED);
      expect(await startedRuns()).toHaveLength(0);
    });

    it('starts nothing once the caller lost access to the organization', async () => {
      const holding = await createAgentRun({ budget: DAILY_LIMIT });
      const worker = bootProcess();
      const run = await worker.deliver();
      await database().member.updateMany({
        data: { isActive: false },
        where: { isDeleted: false, organizationId, userId },
      });
      await endAgentRun(holding, 0);

      await worker.sweep();
      await worker.sweep();

      expect(await runStatus(run.executionId)).toBe('FAILED');
      expect((await eventRow())?.status).toBe(AgentEventRunStatus.FAILED);
      expect(await startedRuns()).toHaveLength(0);
    });

    it.each([
      [
        'run is cancelled',
        async (executionId: string) => {
          await database().workflowExecution.update({
            data: { status: WorkflowExecutionStatus.CANCELLED },
            where: { id: executionId, isDeleted: false, organizationId },
          });
        },
      ],
      [
        'run is deleted',
        async (executionId: string) => {
          await database().workflowExecution.update({
            data: { isDeleted: true },
            where: { id: executionId, isDeleted: false, organizationId },
          });
        },
      ],
      [
        'workflow is deleted',
        async () => {
          await database().workflow.update({
            data: { isDeleted: true },
            where: { id: workflowId, isDeleted: false, organizationId },
          });
        },
      ],
    ])(
      'ends the wait when the %s, even with a wake-up queued',
      async (_case, end) => {
        const holding = await createAgentRun({ budget: DAILY_LIMIT });
        const worker = bootProcess();
        const run = await worker.deliver();
        await endAgentRun(holding, 0);
        const [job] = await worker.jobsOfSweep();

        await end(run.executionId);
        await Promise.allSettled([worker.resume(job)]);
        await worker.sweep();

        expect(await startedRuns()).toHaveLength(0);
        expect((await eventRow())?.status).toBe(AgentEventRunStatus.FAILED);
      },
    );

    it('starts waiting events in the order they arrived, ahead of a new one', async () => {
      const holding = await createAgentRun({ budget: DAILY_LIMIT });
      const worker = bootProcess();
      await worker.deliver('post-1');
      await worker.deliver('post-2');
      await endAgentRun(holding, 0);

      // Credits are free again, but two events came first.
      const late = await worker.deliver('post-3');
      await expect(step(late.executionId)).resolves.toMatchObject({
        output: { reason: 'waiting_for_credits' },
      });

      const order: string[] = [];
      for (let turn = 0; turn < 3; turn += 1) {
        await worker.sweep();
        const running = (await startedRuns()).find(
          (run) => run.status === WorkflowExecutionStatus.RUNNING,
        );
        order.push(
          JSON.stringify(running?.result).match(/\(post-\d\)/)?.[0] ?? 'none',
        );
        if (running) await endAgentRun(running.id, 1);
      }

      expect(order).toEqual(['(post-1)', '(post-2)', '(post-3)']);
    });

    it('counts a waited event against the cap on the day it starts', async () => {
      const holding = await createAgentRun({ budget: DAILY_LIMIT });
      const worker = bootProcess();
      const run = await worker.deliver();
      await database().agentEventRun.createMany({
        data: Array.from({ length: 10 }, (_unused, index) => ({
          eventKey: `other-${index}`,
          organizationId,
          status: AgentEventRunStatus.STARTED,
          strategyId,
        })),
      });
      await endAgentRun(holding, 0);

      await worker.sweep();

      await expect(step(run.executionId)).resolves.toMatchObject({
        output: { reason: 'daily_cap_reached' },
        status: 'COMPLETED',
      });
      expect(await startedRuns()).toHaveLength(0);
    });

    it('closes a run that could not be resumed within an hour of its limit', async () => {
      await createAgentRun({ budget: DAILY_LIMIT });
      const worker = bootProcess();
      const run = await worker.deliver();
      await ageWait(25.1);

      expect(await worker.jobsOfSweep()).toEqual([]);

      expect(await runStatus(run.executionId)).toBe('FAILED');
      expect((await eventRow())?.status).toBe(AgentEventRunStatus.FAILED);
    });
  },
);
