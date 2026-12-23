import { randomUUID } from 'node:crypto';
import {
  AgentDailyCreditLimitError,
  readStrategyDailySpend,
  SPEND_STRATEGY_METADATA_KEY,
  syncStrategyDailySpend,
} from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import type { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { withInheritedSpendStrategy } from '@api/collections/workflow-executions/services/run-spend-attribution.util';
import { runWithWorkflowAccounting } from '@api/collections/workflow-executions/services/workflow-accounting.context';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { AgentRuntimeService } from '@api/services/agent-runtime/agent-runtime.service';
import {
  CreditReservationStatus,
  CreditTransactionCategory,
} from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { PrismaClient, WorkflowExecutionStatus } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
vi.unmock('pg');

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL. Every test uses fresh ids and rows are not cleaned up.
const connectionString = process.env.AGENT_MASTER_THREAD_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'agent daily credit limit against PostgreSQL',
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
    let strategyId: string;
    let billingAccountId: string;
    let workflowId: string;
    let versionId: string;

    async function createStrategy(config: Record<string, unknown> = {}) {
      const strategy = await database().agentStrategy.create({
        data: {
          config: { dailyCreditBudget: 100, ...config },
          organizationId,
          userId,
        },
      });
      return strategy.id;
    }

    async function createRun(
      input: {
        strategy?: string;
        status?: WorkflowExecutionStatus;
        budget?: number;
        metadata?: Record<string, string>;
        isDeleted?: boolean;
        idempotencyKey?: string;
      } = {},
    ) {
      const run = await database().workflowExecution.create({
        data: {
          idempotencyKey: input.idempotencyKey,
          isDeleted: input.isDeleted ?? false,
          organizationId,
          result: {
            inputValues: {
              request:
                input.budget === undefined
                  ? {}
                  : { creditBudget: input.budget },
            },
            metadata: {
              ...(input.strategy ? { strategyId: input.strategy } : {}),
              ...input.metadata,
            },
          },
          status: input.status ?? WorkflowExecutionStatus.COMPLETED,
          userId,
          workflowId,
          workflowVersionId: versionId,
        },
      });
      return run.id;
    }

    async function charge(
      amount: number,
      input: {
        run?: string;
        category?: CreditTransactionCategory;
        createdAt?: Date;
        metadata?: { strategyBudgetAttribution: { strategyId: string } };
      } = {},
    ) {
      await database().creditTransaction.create({
        data: {
          amount,
          category: input.category ?? CreditTransactionCategory.DEDUCT,
          createdAt: input.createdAt,
          metadata: input.metadata,
          organizationId,
          workflowExecutionId: input.run,
        },
      });
    }

    async function hold(amount: number, run: string) {
      await database().creditReservation.create({
        data: {
          amount,
          billingAccountId,
          expiresAt: new Date(Date.now() + 60_000),
          idempotencyKey: randomUUID(),
          organizationId,
          status: CreditReservationStatus.RESERVED,
          workflowExecutionId: run,
        },
      });
    }

    const read = (id = strategyId, timezone?: string, now?: Date) =>
      readStrategyDailySpend(database(), {
        now,
        organizationId,
        strategyId: id,
        timezone,
      });

    const storedTotal = async (id = strategyId) => {
      const row = await database().agentStrategy.findFirstOrThrow({
        where: { id, isDeleted: false, organizationId },
      });
      return (row.config as Record<string, unknown>).dailyCreditsUsed;
    };

    const sync = (id = strategyId) =>
      database().$transaction((transaction) =>
        syncStrategyDailySpend(transaction, { organizationId, strategyId: id }),
      );

    // The runtime service against real rows. The queue is stood in for by the
    // row an enqueue writes, after a database pause long enough for a racing
    // start to overtake it if nothing held it back.
    function runtime() {
      const workflowRunner = {
        enqueueWorkflow: async (request: {
          idempotencyKey?: string;
          inputValues: { request: { creditBudget?: number } };
          metadata: { strategyId: string };
        }) => {
          const existing = request.idempotencyKey
            ? await database().workflowExecution.findFirst({
                where: {
                  idempotencyKey: request.idempotencyKey,
                  isDeleted: false,
                  organizationId,
                },
              })
            : null;
          if (existing) return { executionId: existing.id };
          await database().$executeRaw`SELECT pg_sleep(0.2)`;
          return {
            executionId: await createRun({
              budget: request.inputValues.request.creditBudget,
              idempotencyKey: request.idempotencyKey,
              status: WorkflowExecutionStatus.PENDING,
              strategy: request.metadata.strategyId,
            }),
          };
        },
      };
      const spend = new AgentStrategySpendService(asPrismaService(database()), {
        get: (key: string) =>
          key === 'DATABASE_URL' ? connectionString : undefined,
      });
      return new AgentRuntimeService(
        { error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
        {} as AgentThreadsService,
        workflowRunner as unknown as SystemWorkflowRunnerService,
        spend,
        asPrismaService(database()),
      );
    }

    const start = (
      service: AgentRuntimeService,
      creditBudget?: number,
      clientRequestId?: string,
    ) =>
      service.startTurn({
        creditBudget,
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
        label: 'Run',
        metadata: clientRequestId ? { clientRequestId } : {},
        objective: 'Draft a post',
        organizationId,
        strategyId,
        threadId: 'thread-1',
        userId,
      });

    const grantedBudget = async (executionId: string) => {
      const run = await database().workflowExecution.findFirstOrThrow({
        where: { id: executionId, isDeleted: false, organizationId },
      });
      return (
        run.result as {
          inputValues: { request: { creditBudget?: number } };
        }
      ).inputValues.request.creditBudget;
    };

    beforeEach(async () => {
      const suffix = randomUUID();
      organizationId = `org-${suffix}`;
      userId = `user-${suffix}`;
      billingAccountId = `billing-${suffix}`;
      workflowId = `workflow-${suffix}`;
      versionId = `version-${suffix}`;
      const db = database();
      await db.user.create({ data: { handle: userId, id: userId } });
      await db.organization.create({
        data: {
          id: organizationId,
          label: organizationId,
          slug: organizationId,
          userId,
        },
      });
      await db.billingAccount.create({ data: { id: billingAccountId } });
      // A workflow and its current version reference each other, so one
      // statement has to insert both.
      await db.$executeRaw`
        WITH workflow AS (
          INSERT INTO workflows (id, label, "userId", "organizationId", "currentVersionId", "updatedAt")
          VALUES (${workflowId}, 'Agent turn', ${userId}, ${organizationId}, ${versionId}, now())
          RETURNING id
        )
        INSERT INTO workflow_versions (id, "workflowId", "organizationId", "userId", version, graph, "contentHash")
        SELECT ${versionId}, id, ${organizationId}, ${userId}, 1,
               '{"nodes":[],"edges":[]}'::jsonb, ${workflowId}
        FROM workflow`;
      strategyId = await createStrategy();
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it('counts every run of the strategy once, whatever its outcome', async () => {
      const completed = await createRun({ strategy: strategyId });
      const failed = await createRun({
        status: WorkflowExecutionStatus.FAILED,
        strategy: strategyId,
      });
      const cancelled = await createRun({
        status: WorkflowExecutionStatus.CANCELLED,
        strategy: strategyId,
      });
      const child = await createRun({
        metadata: { [SPEND_STRATEGY_METADATA_KEY]: strategyId },
      });
      const deleted = await createRun({
        isDeleted: true,
        strategy: strategyId,
      });
      await charge(10, { run: completed });
      await charge(5, { run: failed });
      await charge(3, { run: cancelled });
      await charge(2, { run: child });
      await charge(1, { run: deleted });
      await charge(4, {
        metadata: { strategyBudgetAttribution: { strategyId } },
      });
      await charge(2, {
        category: CreditTransactionCategory.REFUND,
        run: completed,
      });
      const other = await createStrategy();
      await charge(50, { run: await createRun({ strategy: other }) });
      await charge(70, { run: await createRun() });

      await expect(read()).resolves.toMatchObject({
        committedCredits: 23,
        spentCredits: 23,
      });
      // A repeated or concurrent finish writes the same total, never a sum.
      await Promise.all([sync(), sync(), sync()]);
      await sync();
      await expect(storedTotal()).resolves.toBe(23);
    });

    it("starts the day at midnight in the strategy's timezone", async () => {
      // 12:00 on 23 December in Auckland, which began at 11:00 UTC the day before.
      const now = new Date('2026-12-22T23:00:00.000Z');
      const run = await createRun({ strategy: strategyId });
      await charge(7, {
        createdAt: new Date('2026-12-22T10:59:00.000Z'),
        run,
      });
      await charge(11, {
        createdAt: new Date('2026-12-22T11:00:00.000Z'),
        run,
      });

      await expect(
        read(strategyId, 'Pacific/Auckland', now),
      ).resolves.toMatchObject({
        dayEnd: new Date('2026-12-23T11:00:00.000Z'),
        spentCredits: 11,
      });
      await expect(read(strategyId, 'UTC', now)).resolves.toMatchObject({
        spentCredits: 18,
      });
    });

    it('holds open charges and the unspent budget of runs in progress', async () => {
      const running = await createRun({
        budget: 40,
        status: WorkflowExecutionStatus.RUNNING,
        strategy: strategyId,
      });
      await charge(10, { run: running });
      await hold(5, running);
      const done = await createRun({ budget: 30, strategy: strategyId });
      await hold(8, done);

      // 10 spent, 13 held, and the 25 the running run may still use.
      await expect(read()).resolves.toMatchObject({
        committedCredits: 48,
        spentCredits: 10,
      });
      await expect(
        readStrategyDailySpend(database(), {
          excludeRunId: running,
          organizationId,
          strategyId,
        }),
      ).resolves.toMatchObject({ committedCredits: 23 });
    });

    it('never hands two runs starting together the same remainder', async () => {
      const service = runtime();
      const outcomes = await Promise.allSettled([
        start(service),
        start(service),
      ]);

      const started = outcomes.filter(
        (outcome) => outcome.status === 'fulfilled',
      );
      const refused = outcomes.filter(
        (outcome) => outcome.status === 'rejected',
      );
      expect(started).toHaveLength(1);
      expect(refused).toHaveLength(1);
      expect(refused[0]).toMatchObject({
        reason: expect.any(AgentDailyCreditLimitError),
      });
      await expect(
        grantedBudget(
          (started[0] as PromiseFulfilledResult<{ executionId: string }>).value
            .executionId,
        ),
      ).resolves.toBe(100);
    });

    it('splits what is left between runs that ask for part of it', async () => {
      const service = runtime();
      const handles = await Promise.all([
        start(service, 60),
        start(service, 60),
      ]);

      const budgets = await Promise.all(
        handles.map((handle) => grantedBudget(handle.executionId)),
      );
      expect(budgets.sort()).toEqual([40, 60]);
    });

    it('refuses once the day is spent and admits again the next day', async () => {
      const service = runtime();
      await charge(100, { run: await createRun({ strategy: strategyId }) });

      await expect(start(service)).rejects.toBeInstanceOf(
        AgentDailyCreditLimitError,
      );

      await database().creditTransaction.updateMany({
        data: { createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
        where: { isDeleted: false, organizationId },
      });
      const handle = await start(service);
      await expect(grantedBudget(handle.executionId)).resolves.toBe(100);
    });

    it('returns the run a repeated request already started', async () => {
      const service = runtime();
      const first = await start(service, undefined, 'event-1');

      await expect(start(service, undefined, 'event-1')).resolves.toMatchObject(
        {
          executionId: first.executionId,
        },
      );
    });

    it('charges runs started from a strategy run to the same strategy', async () => {
      const parent = await createRun({ strategy: strategyId });
      const stranger = await createRun();
      const inside = <T>(run: string, callback: () => Promise<T>) =>
        runWithWorkflowAccounting(
          {
            organizationId,
            workflowExecutionId: run,
            workflowNodeId: 'node',
            workflowOperationId: 'operation',
          },
          callback,
        );
      const stamp = (run: string, metadata: Record<string, unknown>) =>
        inside(run, () =>
          withInheritedSpendStrategy(
            asPrismaService(database()),
            organizationId,
            metadata,
          ),
        );

      const metadata = await stamp(parent, { source: 'agent' });
      expect(metadata).toEqual({
        source: 'agent',
        [SPEND_STRATEGY_METADATA_KEY]: strategyId,
      });
      const child = await createRun({
        metadata: { [SPEND_STRATEGY_METADATA_KEY]: strategyId },
      });
      await expect(stamp(child, {})).resolves.toEqual({
        [SPEND_STRATEGY_METADATA_KEY]: strategyId,
      });
      await expect(stamp(stranger, {})).resolves.toEqual({});
    });
  },
);
