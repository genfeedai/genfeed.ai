import {
  BUDGETED_WORKFLOW_ID,
  readStrategySpend,
  SPEND_RUN_METADATA_KEY,
  SPEND_STRATEGY_METADATA_KEY,
  syncStrategySpend,
} from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import type { AgentCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import { withInheritedSpendStrategy } from '@api/collections/workflow-executions/services/run-spend-attribution.util';
import { runWithWorkflowAccounting } from '@api/collections/workflow-executions/services/workflow-accounting.context';
import { AgentStrategySpendFixture } from '@api-test/fixtures/agent-strategy-spend.fixture';
import { CreditTransactionCategory } from '@genfeedai/contracts';
import { WorkflowExecutionStatus } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import {
  afterAll,
  afterEach,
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
  'agent credit limits against PostgreSQL',
  () => {
    let agents: AgentStrategySpendFixture;

    const read = (
      id = agents.strategyId,
      options: { timezone?: string; now?: Date; excludeRunId?: string } = {},
    ) =>
      readStrategySpend(
        agents.database,
        { id, timezone: options.timezone },
        {
          excludeRunId: options.excludeRunId,
          now: options.now,
          organizationId: agents.organizationId,
        },
      );

    const sync = () =>
      agents.database.$transaction((transaction) =>
        syncStrategySpend(transaction, {
          organizationId: agents.organizationId,
          strategyId: agents.strategyId,
        }),
      );

    /** The limit that refused the start, or null when the run started. */
    const refusal = async (
      input?: Parameters<AgentStrategySpendFixture['start']>[0],
    ) =>
      agents.start(input).then(
        () => null,
        ({ limit, isHeldByActiveRuns }: AgentCreditLimitError) => ({
          isHeldByActiveRuns,
          limit,
        }),
      );

    const setNow = (iso: string) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(iso));
    };

    beforeAll(() => {
      agents = new AgentStrategySpendFixture(connectionString ?? '');
    });
    beforeEach(() => agents.seed());
    afterEach(() => {
      vi.useRealTimers();
    });
    afterAll(() => agents.database.$disconnect());

    it('counts every run of the strategy once, whatever its outcome', async () => {
      const strategy = agents.strategyId;
      const completed = await agents.createRun({ strategy });
      const failed = await agents.createRun({
        status: WorkflowExecutionStatus.FAILED,
        strategy,
      });
      const cancelled = await agents.createRun({
        status: WorkflowExecutionStatus.CANCELLED,
        strategy,
      });
      const child = await agents.createRun({
        metadata: { [SPEND_STRATEGY_METADATA_KEY]: strategy },
      });
      const deleted = await agents.createRun({ isDeleted: true, strategy });
      const attributed = {
        strategyBudgetAttribution: { strategyId: strategy },
      };
      await agents.charge(10, { run: completed });
      await agents.charge(5, { run: failed });
      await agents.charge(3, { run: cancelled });
      // The same charge is found through its run and through its attribution.
      await agents.charge(2, { metadata: attributed, run: child });
      await agents.charge(1, { run: deleted });
      await agents.charge(4, { metadata: attributed });
      await agents.charge(2, {
        category: CreditTransactionCategory.REFUND,
        run: completed,
      });
      await agents.spend(50, await agents.createStrategy());
      await agents.charge(70, { run: await agents.createRun() });

      const total = { committedCredits: 23, spentCredits: 23 };
      await expect(read()).resolves.toMatchObject({
        day: total,
        month: total,
        week: total,
      });
      // A repeated or concurrent finish writes the same totals, never a sum.
      await Promise.all([sync(), sync(), sync()]);
      await sync();
      await expect(agents.storedConfig()).resolves.toMatchObject({
        creditsUsedThisWeek: 23,
        creditsUsedToday: 23,
        dailyCreditsUsed: 23,
        monthToDateCreditsUsed: 23,
      });
    });

    it("starts the day at midnight in the strategy's timezone", async () => {
      // 12:00 on 23 December in Auckland, which began at 11:00 UTC the day before.
      const now = new Date('2026-12-22T23:00:00.000Z');
      const id = agents.strategyId;
      await agents.spend(7, id, new Date('2026-12-22T10:59:00.000Z'));
      await agents.spend(11, id, new Date('2026-12-22T11:00:00.000Z'));

      await expect(
        read(id, { now, timezone: 'Pacific/Auckland' }),
      ).resolves.toMatchObject({
        day: { end: new Date('2026-12-23T11:00:00.000Z'), spentCredits: 11 },
      });
      await expect(read(id, { now, timezone: 'UTC' })).resolves.toMatchObject({
        day: { spentCredits: 18 },
      });
    });

    it('starts the week on Monday and the month on its first day, both UTC', async () => {
      const id = agents.strategyId;
      // Monday 30 November and Tuesday 1 December share a week, not a month.
      await agents.spend(1, id, new Date('2026-11-29T23:59:59.000Z'));
      await agents.spend(2, id, new Date('2026-11-30T00:00:00.000Z'));
      await agents.spend(4, id, new Date('2026-12-01T00:00:00.000Z'));

      await expect(
        read(id, { now: new Date('2026-12-02T12:00:00.000Z') }),
      ).resolves.toMatchObject({
        day: { spentCredits: 0 },
        month: {
          end: new Date('2027-01-01T00:00:00.000Z'),
          spentCredits: 4,
        },
        week: { end: new Date('2026-12-07T00:00:00.000Z'), spentCredits: 6 },
      });
      await expect(
        read(id, { now: new Date('2026-12-07T00:00:00.000Z') }),
      ).resolves.toMatchObject({
        month: { spentCredits: 4 },
        week: { spentCredits: 0 },
      });
    });

    it('holds open charges and the unspent budget of runs in progress', async () => {
      const strategy = agents.strategyId;
      const running = await agents.createRun({
        budget: 40,
        status: WorkflowExecutionStatus.RUNNING,
        strategy,
      });
      await agents.charge(10, { run: running });
      await agents.hold(5, running);
      const done = await agents.createRun({ budget: 30, strategy });
      await agents.hold(8, done);

      // 10 spent, 13 held, and the 25 the running run may still use.
      const total = { committedCredits: 48, spentCredits: 10 };
      await expect(read()).resolves.toMatchObject({
        day: total,
        month: total,
        week: total,
      });
      await expect(
        read(strategy, { excludeRunId: running }),
      ).resolves.toMatchObject({ day: { committedCredits: 23 } });
    });

    it('counts a helper’s part of a run’s budget once, whichever ends first', async () => {
      const { COMPLETED, RUNNING } = WorkflowExecutionStatus;
      const committed = async () => (await read()).day.committedCredits;
      const start = async () => {
        const parent = await agents.createRun({
          budget: 40,
          status: RUNNING,
          strategy: agents.strategyId,
        });
        await agents.charge(10, { run: parent });
        const helper = await agents.createHelper(parent, {
          budget: 20,
          status: RUNNING,
        });
        return { helper, parent };
      };
      const first = await start();
      await expect(committed()).resolves.toBe(40);
      await agents.charge(5, { run: first.helper });
      await expect(committed()).resolves.toBe(40);

      // The parent ends: 10 it spent and the helper's 20 remain.
      await agents.setStatus(first.parent, COMPLETED);
      await expect(committed()).resolves.toBe(30);
      await agents.setStatus(first.helper, COMPLETED);
      await expect(committed()).resolves.toBe(15);

      // The helper ends first: the 15 it left are not the parent's again.
      const second = await start();
      await agents.charge(5, { run: second.helper });
      await agents.setStatus(second.helper, COMPLETED);
      await expect(committed()).resolves.toBe(15 + 10 + 5 + 10);
    });

    it('never hands two runs starting together the same remainder', async () => {
      const outcomes = await Promise.all([refusal(), refusal()]);

      expect(outcomes).toContain(null);
      expect(outcomes).toContainEqual({
        isHeldByActiveRuns: true,
        limit: 'daily',
      });
    });

    it('splits what is left between runs that ask for part of it', async () => {
      const handles = await Promise.all([
        agents.start({ creditBudget: 60 }),
        agents.start({ creditBudget: 60 }),
      ]);

      const budgets = await Promise.all(
        handles.map(({ executionId }) => agents.grantedBudget(executionId)),
      );
      expect(budgets.sort()).toEqual([40, 60]);
    });

    it.each([
      {
        // Saturday to Sunday: the same week and month.
        limit: 'daily',
        config: { dailyCreditBudget: 100 },
        spentAt: '2026-12-12T09:00:00.000Z',
        lastMoment: '2026-12-12T23:59:59.000Z',
        reset: '2026-12-13T00:00:00.000Z',
      },
      {
        // Friday to Monday inside one month.
        limit: 'weekly',
        config: { dailyCreditBudget: 200, weeklyCreditBudget: 100 },
        spentAt: '2026-12-11T09:00:00.000Z',
        lastMoment: '2026-12-13T23:59:59.000Z',
        reset: '2026-12-14T00:00:00.000Z',
      },
      {
        // The month turns on a Friday, inside a week.
        limit: 'monthly',
        config: { dailyCreditBudget: 200, weeklyCreditBudget: 1000 },
        monthlyCreditBudget: 100,
        spentAt: '2026-12-02T09:00:00.000Z',
        lastMoment: '2026-12-31T23:59:59.000Z',
        reset: '2027-01-01T00:00:00.000Z',
      },
      {
        // Set on an agent that has no daily budget at all.
        limit: 'weekly',
        config: { weeklyCreditBudget: 100 },
        spentAt: '2026-12-11T09:00:00.000Z',
        lastMoment: '2026-12-13T23:59:59.000Z',
        reset: '2026-12-14T00:00:00.000Z',
      },
      {
        limit: 'monthly',
        config: {},
        monthlyCreditBudget: 100,
        spentAt: '2026-12-02T09:00:00.000Z',
        lastMoment: '2026-12-31T23:59:59.000Z',
        reset: '2027-01-01T00:00:00.000Z',
      },
    ])(
      'refuses a run over the $limit limit of $config until $reset',
      async ({
        limit,
        config,
        monthlyCreditBudget,
        spentAt,
        lastMoment,
        reset,
      }) => {
        const strategyId = await agents.createStrategy(config, {
          policies: { budgetPolicy: { monthlyCreditBudget } },
        });
        await agents.spend(100, strategyId, new Date(spentAt));

        setNow(lastMoment);
        await expect(refusal({ strategyId })).resolves.toEqual({
          isHeldByActiveRuns: false,
          limit,
        });
        setNow(reset);
        await expect(refusal({ strategyId })).resolves.toBeNull();
      },
    );

    it('gives a run the smallest remainder of all its limits', async () => {
      const brandId = await agents.createBrand();
      await agents.setGovernance({ brandDailyCreditCap: 90 });
      const strategyId = await agents.createStrategy(
        { dailyCreditBudget: 100, weeklyCreditBudget: 80 },
        { brandId, policies: { budgetPolicy: { monthlyCreditBudget: 70 } } },
      );
      await agents.spend(20, strategyId);

      const { executionId } = await agents.start({
        creditBudget: 95,
        strategyId,
      });

      await expect(agents.grantedBudget(executionId)).resolves.toBe(50);
    });

    it('never hands two agents of one brand the same last credits', async () => {
      const brandId = await agents.createBrand();
      await agents.setGovernance({ brandDailyCreditCap: 100 });
      const pair = await Promise.all([
        agents.createStrategy({}, { brandId }),
        agents.createStrategy({ dailyCreditBudget: 500 }, { brandId }),
      ]);
      await agents.spend(40, pair[0]);
      // Neither an agent of no brand nor yesterday counts toward the cap.
      await agents.spend(500);
      await agents.spend(500, pair[1], new Date(Date.now() - 48 * 3_600_000));

      const outcomes = await Promise.allSettled(
        pair.map((strategyId) => agents.start({ strategyId })),
      );

      const started = outcomes.flatMap((outcome) =>
        outcome.status === 'fulfilled' ? [outcome.value.executionId] : [],
      );
      expect(started).toHaveLength(1);
      await expect(agents.grantedBudget(started[0] ?? '')).resolves.toBe(60);
      expect(
        outcomes.find((outcome) => outcome.status === 'rejected'),
      ).toMatchObject({ reason: { isHeldByActiveRuns: true, limit: 'brand' } });
    });

    it('refuses every agent of a brand that used up its day', async () => {
      const brandId = await agents.createBrand();
      await agents.setGovernance({ brandDailyCreditCap: 100 });
      await agents.spend(100, await agents.createStrategy({}, { brandId }));
      const strategyId = await agents.createStrategy({}, { brandId });

      await expect(refusal({ strategyId })).resolves.toEqual({
        isHeldByActiveRuns: false,
        limit: 'brand',
      });
      // An agent of no brand is not held to it.
      await expect(refusal()).resolves.toBeNull();
    });

    it('leaves an agent without budgets unlimited', async () => {
      // The weekly budget of 0 is what is stored when nobody sets one.
      const strategyId = await agents.createStrategy({
        dailyCreditBudget: 0,
        weeklyCreditBudget: 0,
      });
      await agents.spend(100_000, strategyId);

      const { executionId } = await agents.start({ strategyId });

      await expect(agents.grantedBudget(executionId)).resolves.toBeUndefined();
    });

    it('returns the run a repeated request already started', async () => {
      const first = await agents.start({ clientRequestId: 'event-1' });

      await expect(
        agents.start({ clientRequestId: 'event-1' }),
      ).resolves.toMatchObject({ executionId: first.executionId });
    });

    it('charges runs started from a strategy run to the same strategy', async () => {
      const parent = await agents.createRun({ strategy: agents.strategyId });
      const stranger = await agents.createRun();
      const stamp = (run: string, metadata: Record<string, unknown>) =>
        runWithWorkflowAccounting(
          {
            organizationId: agents.organizationId,
            workflowExecutionId: run,
            workflowNodeId: 'node',
            workflowOperationId: 'operation',
          },
          () =>
            withInheritedSpendStrategy(
              asPrismaService(agents.database),
              agents.organizationId,
              metadata,
            ),
        );

      const inherited = { [SPEND_STRATEGY_METADATA_KEY]: agents.strategyId };
      await expect(stamp(parent, { source: 'agent' })).resolves.toEqual({
        source: 'agent',
        ...inherited,
      });
      const child = await agents.createRun({ metadata: inherited });
      await expect(stamp(child, {})).resolves.toEqual(inherited);
      await expect(stamp(stranger, {})).resolves.toEqual({});

      // What an agent turn starts also names the turn, however deep it runs.
      const turn = await agents.createRun({
        metadata: { canonicalId: BUDGETED_WORKFLOW_ID },
        strategy: agents.strategyId,
      });
      const fromTurn = { ...inherited, [SPEND_RUN_METADATA_KEY]: turn };
      await expect(stamp(turn, {})).resolves.toEqual(fromTurn);
      const tool = await agents.createRun({ metadata: fromTurn });
      await expect(stamp(tool, {})).resolves.toEqual(fromTurn);
      const helper = await agents.createHelper(turn);
      await expect(stamp(helper, {})).resolves.toEqual({
        ...inherited,
        [SPEND_RUN_METADATA_KEY]: helper,
      });
    });
  },
);
