import {
  SPEND_RUN_METADATA_KEY,
  SPEND_STRATEGY_METADATA_KEY,
} from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import {
  readRetryCreditBudget,
  reopenStrategyRun,
} from '@api/collections/workflow-executions/services/strategy-run-retry.util';
import { AgentStrategySpendFixture } from '@api-test/fixtures/agent-strategy-spend.fixture';
import { WorkflowExecutionStatus } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
vi.unmock('pg');

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL.
const connectionString = process.env.AGENT_MASTER_THREAD_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'retried agent runs against PostgreSQL',
  () => {
    let agents: AgentStrategySpendFixture;

    /** A failed agent turn that charged part of its budget. */
    const failedTurn = async (
      budget: number,
      charged: number,
      strategy = agents.strategyId,
    ) => {
      const run = await agents.createRun({
        budget,
        metadata: { canonicalId: 'agent.turn.execute' },
        status: WorkflowExecutionStatus.FAILED,
        strategy,
      });
      await agents.charge(charged, { run });
      return run;
    };

    const reopen = (run: string) =>
      reopenStrategyRun(
        asPrismaService(agents.database),
        agents.spendService(),
        agents.organizationId,
        run,
      );

    const retryBudget = (run: string) =>
      readRetryCreditBudget(
        asPrismaService(agents.database),
        agents.organizationId,
        run,
      );

    const status = async (run: string) => (await agents.readRun(run)).status;

    beforeAll(() => {
      agents = new AgentStrategySpendFixture(connectionString ?? '');
    });
    beforeEach(() => agents.seed());
    afterAll(() => agents.database.$disconnect());

    it('gives a retry what is left of the budget the run started with', async () => {
      const run = await failedTurn(40, 15);

      await expect(reopen(run)).resolves.toBe(true);

      await expect(status(run)).resolves.toBe(WorkflowExecutionStatus.RUNNING);
      await expect(retryBudget(run)).resolves.toBe(25);
      // What the retry charges comes off it, and the limits hold only the rest.
      await agents.charge(10, { run });
      await expect(retryBudget(run)).resolves.toBe(15);
      await expect(
        agents
          .spendService()
          .readSpend(agents.organizationId, { id: agents.strategyId }),
      ).resolves.toMatchObject({
        day: { committedCredits: 40, spentCredits: 25 },
      });
    });

    it('gives a retry less when the limits leave less', async () => {
      const run = await failedTurn(40, 10);
      await agents.spend(80);

      await expect(reopen(run)).resolves.toBe(true);

      await expect(retryBudget(run)).resolves.toBe(10);
    });

    it('does not raise the original budget over several retries', async () => {
      const run = await failedTurn(40, 10);
      const failAgain = () =>
        agents.database.workflowExecution.updateMany({
          data: { status: WorkflowExecutionStatus.FAILED },
          where: {
            id: run,
            isDeleted: false,
            organizationId: agents.organizationId,
          },
        });
      await reopen(run);
      await agents.charge(20, { run });
      await failAgain();

      await reopen(run);
      await expect(retryBudget(run)).resolves.toBe(10);

      await agents.charge(10, { run });
      await failAgain();
      await expect(reopen(run)).rejects.toMatchObject({
        isHeldByActiveRuns: false,
        limit: 'run',
      });
      await expect(status(run)).resolves.toBe(WorkflowExecutionStatus.FAILED);
    });

    it.each([
      { config: { dailyCreditBudget: 100 }, limit: 'daily' },
      {
        config: { dailyCreditBudget: 500, weeklyCreditBudget: 100 },
        limit: 'weekly',
      },
      {
        config: { dailyCreditBudget: 500, weeklyCreditBudget: 500 },
        limit: 'monthly',
        monthlyCreditBudget: 100,
      },
    ])(
      'refuses a retry over the $limit limit and leaves the run failed',
      async ({ config, limit, monthlyCreditBudget }) => {
        const strategyId = await agents.createStrategy(config, {
          policies: { budgetPolicy: { monthlyCreditBudget } },
        });
        const run = await failedTurn(40, 10, strategyId);
        await agents.spend(90, strategyId);

        await expect(reopen(run)).rejects.toMatchObject({
          isHeldByActiveRuns: false,
          limit,
        });
        await expect(status(run)).resolves.toBe(WorkflowExecutionStatus.FAILED);
      },
    );

    it('reopens a run once when it is retried twice at the same moment', async () => {
      const run = await failedTurn(40, 10);

      const outcomes = await Promise.all([reopen(run), reopen(run)]);

      expect(outcomes.sort()).toEqual([false, true]);
      await expect(retryBudget(run)).resolves.toBe(30);
    });

    it('holds a helper run to the limits of the agent it counts toward', async () => {
      const run = await agents.createRun({
        metadata: { [SPEND_STRATEGY_METADATA_KEY]: agents.strategyId },
        status: WorkflowExecutionStatus.FAILED,
      });
      await agents.spend(100);

      await expect(reopen(run)).rejects.toMatchObject({ limit: 'daily' });
    });

    it('keeps a retried helper inside the part it was given, tools included', async () => {
      const parent = await agents.createRun({ strategy: agents.strategyId });
      const helper = await agents.createHelper(parent, {
        budget: 40,
        status: WorkflowExecutionStatus.FAILED,
      });
      await agents.charge(5, { run: helper });
      // A tool that bills itself charges on a run of its own.
      const tool = await agents.createRun({
        metadata: {
          [SPEND_RUN_METADATA_KEY]: helper,
          [SPEND_STRATEGY_METADATA_KEY]: agents.strategyId,
        },
      });
      await agents.charge(25, { run: tool });

      await expect(reopen(helper)).resolves.toBe(true);

      await expect(retryBudget(helper)).resolves.toBe(10);
    });

    it('does not give a retried run what its helpers were given', async () => {
      const run = await failedTurn(40, 10);
      await agents.createHelper(run, { budget: 25 });

      await expect(reopen(run)).resolves.toBe(true);

      // 30 left, of which 25 stay set aside for the helper.
      await expect(retryBudget(run)).resolves.toBe(30);
      await expect(
        agents
          .spendService()
          .readSpend(agents.organizationId, { id: agents.strategyId }),
      ).resolves.toMatchObject({ day: { committedCredits: 15 } });

      const spent = await failedTurn(40, 10);
      await agents.createHelper(spent, { budget: 30 });
      await expect(reopen(spent)).rejects.toMatchObject({ limit: 'run' });
    });

    it('has no retry budget for a run that was never retried', async () => {
      await expect(retryBudget(await failedTurn(40, 10))).resolves.toBe(
        undefined,
      );
    });
  },
);
