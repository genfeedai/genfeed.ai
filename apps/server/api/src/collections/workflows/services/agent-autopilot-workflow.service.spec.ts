import type { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { AgentCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import * as dispatchLock from '@api/collections/workflows/services/agent-autopilot-dispatch-lock.util';
import { AgentAutopilotScheduleService } from '@api/collections/workflows/services/agent-autopilot-schedule.service';
import { AgentAutopilotWorkflowService } from '@api/collections/workflows/services/agent-autopilot-workflow.service';
import { getActionDefinition } from '@genfeedai/actions';
import {
  ActivityKey,
  AgentAutonomyMode,
  AgentThreadMode,
  AgentThreadStatus,
} from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { getBrandLimit } from '@libs/prisma/brand-limit.context';
import { ForbiddenException } from '@nestjs/common';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');

beforeEach(() => {
  vi.spyOn(dispatchLock, 'withProactiveDispatchLock').mockImplementation(
    async (_config, _organizationId, _strategyId, run) =>
      run({
        assertOwned: () => {},
        verifyOwned: async () => {},
      }),
  );
});
afterEach(() => vi.restoreAllMocks());

const PROVENANCE = {
  nodeId: 'discover-credit-resets',
  runId: 'run',
  workflowId: 'workflow',
  workflowVersionId: 'v1',
};

function compileOutputContract(actionId: string) {
  const action = getActionDefinition(actionId);
  return compileActionContract(actionId, {
    inputSchema: (action?.inputSchema ?? {}) as Readonly<
      Record<string, unknown>
    >,
    outputSchema: (action?.outputSchema ?? {}) as Readonly<
      Record<string, unknown>
    >,
  });
}

describe('AgentAutopilotWorkflowService atomic actions', () => {
  it('discovers and resets one due credit window without iterating strategies internally', async () => {
    const config = {
      creditsUsedThisWeek: 8,
      dailyCreditsUsed: 99,
      timezone: 'Pacific/Auckland',
      dailyResetAt: '2020-01-01T00:00:00.000Z',
      weeklyResetAt: '2020-01-01T00:00:00.000Z',
    };
    // `isActive` scopes the query; discovery hands the graph a projected
    // snapshot, so the persisted row and the emitted item are not the same shape.
    const strategyRow = {
      brandId: null,
      config,
      agentType: 'social',
      platforms: ['linkedin'],
      goalId: null,
      id: 'strategy-1',
      isActive: true,
      label: null,
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const strategySnapshot = {
      config: { ...config, agentType: 'social', platforms: ['linkedin'] },
      id: 'strategy-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const prisma = {
      $queryRaw: vi.fn(async (query: unknown) =>
        Array.isArray(query) &&
        String(query[0]).includes('pg_try_advisory_xact_lock')
          ? [{ acquired: true }]
          : [
              {
                daySpent: 7,
                monthSpent: 20,
                reserved: 5,
                strategyId: 'strategy-1',
                weekSpent: 9,
              },
            ],
      ),
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn(prisma),
      ),
      agentStrategy: {
        findFirst: vi.fn().mockResolvedValue(strategyRow),
        findMany: vi.fn().mockResolvedValue([strategyRow]),
        update: vi.fn().mockResolvedValue(strategyRow),
      },
      workflowExecution: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const service = new AgentAutopilotWorkflowService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { get: () => undefined },
      {} as never,
      {} as never,
      {} as never,
    );

    const discovery = await service.discoverCreditResetStrategies('org-1', {
      state: { acquired: true },
    });
    expect(discovery.items).toEqual([strategySnapshot]);

    // Prod regression: the closed output contract rejected `baseInput.now`,
    // failing every sweep that took the lock.
    const contract = compileOutputContract(
      'agent.autopilot.discover-credit-resets',
    );
    expect(() => contract.validateOutput(discovery, PROVENANCE)).not.toThrow();
    const unacquired = await service.discoverCreditResetStrategies('org-1', {
      state: { acquired: false },
    });
    expect(unacquired).toEqual({
      baseInput: { organizationId: 'org-1' },
      items: [],
    });
    expect(() => contract.validateOutput(unacquired, PROVENANCE)).not.toThrow();

    await service.resetCreditWindow('org-1', {
      item: strategySnapshot,
      now: '2026-08-28T00:00:00.000Z',
    });
    expect(prisma.agentStrategy.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'strategy-1', isDeleted: false, organizationId: 'org-1' },
      }),
    );
    // Noon UTC is 00:00 the next day in Auckland: its day ends a day later.
    expect(prisma.agentStrategy.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          config: expect.objectContaining({
            creditsUsedToday: 7,
            dailyCreditsUsed: 7,
            dailyResetAt: '2026-08-28T12:00:00.000Z',
            creditsUsedThisWeek: 9,
            weeklyResetAt: '2026-08-31T00:00:00.000Z',
            monthToDateCreditsUsed: 20,
            monthlyResetAt: '2026-09-01T00:00:00.000Z',
          }),
        },
      }),
    );
  });
});

describe('AgentAutopilotWorkflowService.resetCreditWindow', () => {
  it('reports a strategy that vanished after discovery as skipped, within the output contract', async () => {
    const prisma = {
      $queryRaw: vi.fn(async (query: unknown) =>
        Array.isArray(query) &&
        String(query[0]).includes('pg_try_advisory_xact_lock')
          ? [{ acquired: true }]
          : [],
      ),
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn(prisma),
      ),
      agentStrategy: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const service = new AgentAutopilotWorkflowService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { get: () => undefined },
      {} as never,
      {} as never,
      {} as never,
    );
    const result = await service.resetCreditWindow('org-1', {
      item: {
        config: {},
        id: 'strategy-1',
        organizationId: 'org-1',
        userId: 'u',
      },
      now: '2026-08-28T00:00:00.000Z',
    });

    expect(result).toEqual({ status: 'skipped', strategyId: 'strategy-1' });
    expect(() =>
      compileOutputContract(
        'agent.autopilot.reset-credit-window',
      ).validateOutput(result, PROVENANCE),
    ).not.toThrow();
  });
});

describe('AgentAutopilotWorkflowService dispatch budgets', () => {
  function setup(config: Record<string, unknown>) {
    const row = {
      id: 'strategy',
      organizationId: 'org',
      userId: 'owner',
      brandId: 'brand',
      goalId: null,
      label: 'Agent',
      agentType: 'social',
      isActive: true,
      config,
    };
    const snapshot = {
      bestPlatformFormatPairs: [],
      bestPostingWindows: [],
      clicks: 0,
      costPerVisit: null,
      creditsSpent: 0,
      ctr: 0,
      generatedCount: 0,
      impressions: 0,
      publishedCount: 0,
      topHooks: [],
      topTopics: [],
      visits: null,
    };
    let savedThread: Record<string, unknown> | null = null;
    const performance = {
      getPerformanceSnapshot: vi.fn().mockResolvedValue(snapshot),
    };
    const credits = {
      getOrganizationCreditsBalance: vi.fn().mockResolvedValue(1000),
    };
    const prisma = {
      $queryRaw: vi.fn(async (query: unknown) =>
        Array.isArray(query) &&
        String(query[0]).includes('pg_try_advisory_xact_lock')
          ? [{ acquired: true }]
          : [],
      ),
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn(prisma),
      ),
      workflowExecution: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
      },
      brand: {
        findFirst: vi.fn().mockResolvedValue({
          agentConfig: {
            voice: { tone: 'warm', bannedPhrases: ['hype'] },
            strategy: {
              platforms: ['linkedin'],
              topics: ['design'],
              frequency: 'daily',
            },
          },
        }),
      },
      agentThread: {
        findFirst: vi.fn(async () => savedThread),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          savedThread = {
            id: 'thread',
            contextVersion: 1,
            isDeleted: false,
            ...data,
          };
          return savedThread;
        }),
      },
      agentStrategy: {
        findFirst: vi.fn().mockResolvedValue(row),
        findMany: vi.fn().mockResolvedValue([row]),
        update: vi.fn().mockResolvedValue(row),
      },
      post: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const activityRecorder = {
      afterCommit: vi.fn().mockResolvedValue(undefined),
      recordInTransaction: vi.fn().mockResolvedValue({
        activity: { id: 'activity' },
        commit: { activityId: 'activity' },
      }),
    };
    const runner = {
      enqueueWorkflow: vi.fn().mockResolvedValue({ executionId: 'run' }),
    };
    // `undefined` is an owner who sees every brand.
    const brandAccess = {
      distributionBrandIds: vi
        .fn<() => Promise<string[] | undefined>>()
        .mockResolvedValue(undefined),
    };
    // What the limits leave a run started now; null when nothing limits it.
    const limits = {
      remainingCredits: Number(config.dailyCreditBudget ?? 0) || null,
    };
    const spend = {
      readRemainingCredits: vi.fn(async () => limits.remainingCredits),
      startWithinLimits: vi.fn(
        async (request: {
          requestedCredits?: number;
          start: (creditBudget: number | undefined) => Promise<unknown>;
        }) => request.start(request.requestedCredits),
      ),
    };
    const service = new AgentAutopilotWorkflowService(
      prisma as never,
      performance as never,
      runner as never,
      credits as never,
      {} as never,
      {} as never,
      { error: vi.fn() } as never,
      { get: () => undefined },
      new AgentAutopilotScheduleService(
        prisma as never,
        activityRecorder as never,
      ),
      brandAccess as never,
      spend as unknown as AgentStrategySpendService,
    );
    return {
      limits,
      spend,
      activityRecorder,
      brandAccess,
      service,
      runner,
      prisma,
      row,
      performance,
      credits,
      snapshot,
    };
  }
  describe('a run owned by a brand-limited member', () => {
    async function dispatchedBrief(assigned: string[]) {
      const context = setup({ dailyCreditBudget: 20 });
      context.brandAccess.distributionBrandIds.mockResolvedValue(assigned);
      context.performance.getPerformanceSnapshot.mockImplementation(
        async () => ({
          ...context.snapshot,
          impressions: getBrandLimit()?.length === 1 ? 5 : 900,
        }),
      );

      await context.service.dispatchProactiveStrategy({ item: context.row });

      const [dispatch] = context.runner.enqueueWorkflow.mock.calls[0];
      return {
        brief: JSON.parse(
          dispatch.inputValues.request.content
            .split('<agent_brief_json>\n')[1]
            .split('\n</agent_brief_json>')[0],
        ),
        metadata: dispatch.metadata,
      };
    }

    it('reads results under the assigned brands', async () => {
      const { brief } = await dispatchedBrief(['brand']);

      expect(brief.weeklyPerformance.impressions).toBe(5);
    });

    // The hosted product does not start this run at all, see below.
    it('carries no results for a brand the owner is not assigned to', async () => {
      vi.stubEnv('GENFEED_CLOUD', '');
      onTestFinished(() => {
        vi.unstubAllEnvs();
      });
      const { brief, metadata } = await dispatchedBrief(['another-brand']);

      expect(brief.weeklyPerformance).toBeUndefined();
      expect(brief.goalSummary).toBeNull();
      expect(brief.performanceStatus).toBe('insufficient_data');
      expect(metadata.performanceSnapshot).toBeUndefined();
    });
  });

  function setupStored(config: Record<string, unknown>) {
    const context = setup({
      dailyCreditBudget: 20,
      minCreditThreshold: 50,
      ...config,
    });
    context.prisma.agentStrategy.update.mockImplementation(
      async ({ data }: { data: Partial<typeof context.row> }) =>
        Object.assign(context.row, data),
    );
    context.prisma.agentStrategy.findFirst.mockImplementation(
      async ({ where }: { where: { isActive?: boolean } }) =>
        where.isActive && !context.row.isActive ? null : context.row,
    );
    const sentAlerts: unknown[] = [];
    const dispatchedRuns: unknown[] = [];
    context.activityRecorder.recordInTransaction.mockImplementation(
      async (_transaction: unknown, input: unknown) => ({
        activity: { id: 'activity' },
        commit: input,
      }),
    );
    context.activityRecorder.afterCommit.mockImplementation(
      async (input: unknown) => {
        sentAlerts.push(input);
      },
    );
    context.runner.enqueueWorkflow.mockImplementation(
      async (input: unknown) => {
        dispatchedRuns.push(input);
        return { executionId: 'run' };
      },
    );
    return { ...context, dispatchedRuns, sentAlerts };
  }

  describe('when its person lost its brand', () => {
    beforeEach(() => vi.stubEnv('GENFEED_CLOUD', '1'));
    afterEach(() => vi.unstubAllEnvs());

    it.each([
      ['its brand', 'brand', ['another-brand']],
      ['every brand', null, []],
    ])(
      'is switched off without %s, tells them and the owner, and waits to be turned on',
      async (_what, brandId, left) => {
        const { service, row, brandAccess, dispatchedRuns, sentAlerts } =
          setupStored({});
        Object.assign(row, { brandId });
        brandAccess.distributionBrandIds.mockResolvedValue(left);

        await service.dispatchProactiveStrategy({ item: row });

        expect(row).toMatchObject({
          config: { nextRunAt: null, pauseReason: 'brand_access_lost' },
          isActive: false,
        });

        // The brand coming back does not start it.
        brandAccess.distributionBrandIds.mockResolvedValue(['brand']);
        await service.dispatchProactiveStrategy({ item: row });

        expect(dispatchedRuns).toEqual([]);
        expect(sentAlerts).toEqual([
          expect.objectContaining({
            alert: expect.objectContaining({
              isOwnerAlerted: true,
              payload: expect.objectContaining({
                failure: {
                  recovery: expect.stringContaining('turn the agent back on'),
                  summary: 'The person it runs for lost access to its brand.',
                  title: 'Agent paused: Agent',
                },
              }),
            }),
            key: ActivityKey.AGENT_RUN_FAILED,
            userId: 'owner',
          }),
        ]);
      },
    );

    it('pauses when they left the organization', async () => {
      const { service, row, brandAccess, dispatchedRuns } = setupStored({});
      brandAccess.distributionBrandIds.mockRejectedValue(
        new ForbiddenException(),
      );

      await service.dispatchProactiveStrategy({ item: row });

      expect(dispatchedRuns).toEqual([]);
      expect(row.config.pauseReason).toBe('brand_access_lost');
    });

    it('never pauses for an owner or admin', async () => {
      const { service, row, dispatchedRuns, sentAlerts } = setupStored({});

      await service.dispatchProactiveStrategy({ item: row });

      expect(dispatchedRuns).toHaveLength(1);
      expect(sentAlerts).toEqual([]);
    });

    it('does not pause when the brands cannot be read', async () => {
      const { service, row, brandAccess, sentAlerts } = setupStored({});
      brandAccess.distributionBrandIds.mockRejectedValue(new Error('db down'));

      await expect(
        service.dispatchProactiveStrategy({ item: row }),
      ).rejects.toThrow('db down');

      expect(row.config.pauseReason).toBeUndefined();
      expect(sentAlerts).toEqual([]);
    });
  });

  describe('when credits run low', () => {
    it('pauses but keeps the agent switched on and scheduled, telling the owner once', async () => {
      const { service, row, credits, dispatchedRuns, sentAlerts } = setupStored(
        {},
      );
      credits.getOrganizationCreditsBalance.mockResolvedValue(49);

      await service.dispatchProactiveStrategy({ item: row });
      const pausedAt = row.config.pausedAt;
      row.config.nextRunAt = '2026-01-01T00:00:00.000Z';
      await service.dispatchProactiveStrategy({ item: row });

      expect(dispatchedRuns).toEqual([]);
      expect(row.isActive).toBe(true);
      expect(row.config).toMatchObject({
        pauseReason: 'insufficient_credits',
        pausedAt,
      });
      expect(Date.parse(String(row.config.nextRunAt))).toBeGreaterThan(
        Date.now(),
      );
      expect(sentAlerts).toEqual([
        expect.objectContaining({
          entityId: 'strategy',
          key: ActivityKey.AGENT_PAUSED_LOW_CREDITS,
          organizationId: 'org',
          userId: 'owner',
        }),
      ]);
    });

    it('resumes by itself once the balance reaches the threshold, and warns again on a later pause', async () => {
      const { service, row, credits, dispatchedRuns, sentAlerts } = setupStored(
        {
          pauseReason: 'insufficient_credits',
          pausedAt: '2026-12-01T00:00:00.000Z',
        },
      );
      credits.getOrganizationCreditsBalance.mockResolvedValue(50);

      await service.dispatchProactiveStrategy({ item: row });

      expect(dispatchedRuns).toHaveLength(1);
      expect(row.config).toMatchObject({ pauseReason: null, pausedAt: null });
      expect(sentAlerts).toEqual([]);

      row.config.nextRunAt = '2026-01-01T00:00:00.000Z';
      credits.getOrganizationCreditsBalance.mockResolvedValue(10);
      await service.dispatchProactiveStrategy({ item: row });
      expect(sentAlerts).toHaveLength(1);
    });

    it('leaves an agent a member switched off alone', async () => {
      const { service, row, credits, dispatchedRuns, sentAlerts } = setupStored(
        {},
      );
      credits.getOrganizationCreditsBalance.mockImplementation(async () => {
        row.isActive = false;
        return 10;
      });

      await service.dispatchProactiveStrategy({ item: { ...row } });

      expect(row.isActive).toBe(false);
      expect(row.config.pauseReason).toBeUndefined();
      expect(sentAlerts).toEqual([]);
      expect(dispatchedRuns).toEqual([]);
    });
  });

  it('merges configuration over brand defaults, persists the weekly snapshot, and reuses its scoped thread', async () => {
    const { service, runner, prisma, row, snapshot } = setup({
      dailyCreditBudget: 20,
      platforms: ['instagram'],
      topics: ['craft'],
      voice: 'direct',
      postsPerWeek: 4,
      autonomyMode: AgentAutonomyMode.SUPERVISED,
    });
    await service.dispatchProactiveStrategy({ item: row });
    await service.dispatchProactiveStrategy({ item: row });
    expect(prisma.agentThread.create).toHaveBeenCalledTimes(1);
    expect(prisma.agentThread.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        agentStrategyId: row.id,
        mode: AgentThreadMode.AUTO,
        title: row.label,
        organizationId: row.organizationId,
        brandId: row.brandId,
      }),
    });
    const dispatch = runner.enqueueWorkflow.mock.calls[0][0];
    const brief = JSON.parse(
      dispatch.inputValues.request.content
        .split('<agent_brief_json>\n')[1]
        .split('\n</agent_brief_json>')[0],
    );
    expect(brief).toMatchObject({
      agentType: 'social',
      voice: { tone: 'direct', bannedPhrases: ['hype'] },
      strategy: {
        platforms: ['instagram'],
        topics: ['craft'],
        postsPerWeek: 4,
      },
      performanceStatus: 'insufficient_data',
      postsLeft: { thisRun: 1, thisWeek: 4 },
      weeklyPerformance: snapshot,
    });
    expect(dispatch.inputValues.request).toMatchObject({
      agentBrief: { platforms: ['instagram'], topics: ['craft'] },
      source: 'proactive',
      creditBudget: 20,
      autonomyMode: AgentAutonomyMode.SUPERVISED,
      agentType: 'social',
      threadId: 'thread',
      expectedContextVersion: 1,
    });
    expect(dispatch.metadata.performanceSnapshot).toEqual(snapshot);
    expect(dispatch.metadata.label).toBe('Agent run · Agent');
  });
  it('reports measured performance and takes brand topics when the agent sets none', async () => {
    const { service, runner, row, performance, snapshot } = setup({
      dailyCreditBudget: 20,
      platforms: ['instagram', 'tiktok'],
      topics: [],
    });
    const measured = {
      ...snapshot,
      impressions: 1200,
      clicks: 30,
      sampling: {
        limit: 250,
        matchedPosts: 3,
        matchedMeasurements: 3,
        postsSampled: 3,
        measurementsSampled: 3,
        truncated: false,
      },
    };
    performance.getPerformanceSnapshot.mockResolvedValueOnce(measured);
    await service.dispatchProactiveStrategy({ item: row });
    const dispatch = runner.enqueueWorkflow.mock.calls[0][0];
    const content = String(dispatch.inputValues.request.content);
    const brief = JSON.parse(
      content
        .split('<agent_brief_json>\n')[1]
        .split('\n</agent_brief_json>')[0],
    );
    expect(brief.performanceStatus).toBe('measured');
    expect(brief.weeklyPerformance).toEqual(measured);
    expect(dispatch.metadata.performanceSnapshot).toEqual(measured);
    expect(dispatch.inputValues.request.agentBrief).toEqual({
      platforms: ['instagram', 'tiktok'],
      topics: ['design'],
    });
    expect(content).not.toContain('twitter');
  });
  it('uses the persisted revision of an existing scoped strategy thread', async () => {
    const { service, runner, prisma, row } = setup({ dailyCreditBudget: 20 });
    prisma.agentThread.findFirst.mockResolvedValue({
      id: 'existing-thread',
      contextVersion: 7,
      organizationId: row.organizationId,
      brandId: row.brandId,
      userId: row.userId,
      isDeleted: false,
      status: AgentThreadStatus.ACTIVE,
    });
    await service.dispatchProactiveStrategy({ item: row });
    expect(
      runner.enqueueWorkflow.mock.calls[0][0].inputValues.request,
    ).toMatchObject({
      threadId: 'existing-thread',
      expectedContextVersion: 7,
    });
    expect(prisma.agentThread.create).not.toHaveBeenCalled();
  });
  it.each([{ platforms: ['linkedin'] }, { platforms: [] }])(
    'uses canonical column platforms $platforms over legacy config and brand defaults',
    async ({ platforms }) => {
      const { service, prisma, runner, row } = setup({
        dailyCreditBudget: 20,
        platforms: ['instagram'],
      });
      const canonical = { ...row, platforms };
      prisma.agentStrategy.findFirst.mockResolvedValue(canonical);
      await service.dispatchProactiveStrategy({ item: canonical });
      const input = runner.enqueueWorkflow.mock.calls[0][0].inputValues.request;
      const content = String(input.content);
      const brief = JSON.parse(
        content
          .split('<agent_brief_json>\n')[1]
          .split('\n</agent_brief_json>')[0],
      );
      expect(brief.strategy.platforms).toEqual(platforms);
      expect(brief.agentType).toBe(row.agentType);
    },
  );

  it('preserves explicitly empty platforms instead of silently choosing a network', async () => {
    const { service, runner, row } = setup({
      dailyCreditBudget: 20,
      platforms: [],
    });
    await service.dispatchProactiveStrategy({ item: row });
    const content =
      runner.enqueueWorkflow.mock.calls[0][0].inputValues.request.content;
    expect(content).toContain('"platforms":[]');
    expect(content).toContain(
      'request configuration and do not generate or publish',
    );
    expect(
      runner.enqueueWorkflow.mock.calls[0][0].inputValues.request.agentBrief,
    ).toEqual({ platforms: [], topics: ['design'] });
  });
  it.each([
    { isDeleted: true, status: 'active', brandId: 'brand', userId: 'owner' },
    { isDeleted: false, status: 'archived', brandId: 'brand', userId: 'owner' },
    { isDeleted: false, status: 'active', brandId: 'foreign', userId: 'owner' },
  ])(
    'refuses to replace or reuse an inactive or mismatched strategy thread',
    async (thread) => {
      const { service, runner, prisma, row } = setup({ dailyCreditBudget: 20 });
      prisma.agentThread.findFirst.mockResolvedValue({ id: 'old', ...thread });
      await service.dispatchProactiveStrategy({ item: row });
      expect(runner.enqueueWorkflow).not.toHaveBeenCalled();
      expect(prisma.agentThread.create).not.toHaveBeenCalled();
    },
  );
  it('records snapshot read failures and dispatch failures even when the thread has previous runs', async () => {
    const { service, runner, prisma, row, performance } = setup({
      dailyCreditBudget: 20,
    });
    performance.getPerformanceSnapshot.mockRejectedValueOnce(
      new Error('metrics unavailable'),
    );
    await service.dispatchProactiveStrategy({ item: row });
    expect(prisma.agentStrategy.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          config: expect.objectContaining({ consecutiveFailures: 1 }),
        }),
      }),
    );
    expect(runner.enqueueWorkflow).not.toHaveBeenCalled();
    runner.enqueueWorkflow.mockRejectedValueOnce(
      new Error('queue unavailable'),
    );
    await service.dispatchProactiveStrategy({ item: row });
    expect(prisma.agentStrategy.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          config: expect.objectContaining({ consecutiveFailures: 1 }),
        }),
      }),
    );
  });
  it('bounds the run by both what its limits leave and available organization credits', async () => {
    const { service, runner, row, limits, credits } = setup({
      dailyCreditBudget: 100,
    });
    limits.remainingCredits = 40;
    credits.getOrganizationCreditsBalance.mockResolvedValue(25);
    row.config.minCreditThreshold = 0;
    await service.dispatchProactiveStrategy({ item: row });
    expect(runner.enqueueWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        inputValues: { request: expect.objectContaining({ creditBudget: 25 }) },
      }),
      expect.objectContaining({
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
      }),
    );
  });
  it('does not double-record a failure after the current dispatch has persisted', async () => {
    const { service, runner, prisma, row } = setup({ dailyCreditBudget: 20 });
    prisma.workflowExecution.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ id: 'current-run' } as never);
    runner.enqueueWorkflow.mockRejectedValue(new Error('acknowledgement lost'));
    await service.dispatchProactiveStrategy({ item: row });
    const dispatchId =
      runner.enqueueWorkflow.mock.calls[0][0].metadata.dispatchId;
    expect(prisma.workflowExecution.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          idempotencyKey: dispatchId,
        }),
      }),
    );
    for (const [update] of prisma.agentStrategy.update.mock.calls) {
      expect(update.data.config).not.toHaveProperty('consecutiveFailures');
    }
  });
  it('does not enqueue, create a thread, or account a failure when ownership is lost during preparation', async () => {
    const { service, runner, prisma, row, performance, snapshot } = setup({
      dailyCreditBudget: 20,
    });
    let lost = false;
    const assertOwned = () => {
      if (lost) throw new dispatchLock.ProactiveDispatchOwnershipError();
    };
    vi.mocked(dispatchLock.withProactiveDispatchLock).mockImplementationOnce(
      async (_config, _organizationId, _strategyId, run) =>
        run({
          assertOwned,
          verifyOwned: async () => assertOwned(),
        }),
    );
    performance.getPerformanceSnapshot.mockImplementationOnce(async () => {
      lost = true;
      return snapshot;
    });
    await expect(
      service.dispatchProactiveStrategy({ item: row }),
    ).rejects.toBeInstanceOf(dispatchLock.ProactiveDispatchOwnershipError);
    expect(runner.enqueueWorkflow).not.toHaveBeenCalled();
    expect(prisma.agentThread.create).not.toHaveBeenCalled();
    expect(prisma.agentStrategy.update).not.toHaveBeenCalled();
  });

  it('rechecks current manual disable before enqueue after slow preparation', async () => {
    const { service, runner, prisma, row, performance, snapshot } = setup({
      dailyCreditBudget: 20,
    });
    performance.getPerformanceSnapshot.mockImplementationOnce(async () => {
      row.config.requiresManualReactivation = true;
      return snapshot;
    });
    expect(await service.dispatchProactiveStrategy({ item: row })).toEqual({
      status: 'skipped',
    });
    expect(runner.enqueueWorkflow).not.toHaveBeenCalled();
    expect(prisma.agentStrategy.update).not.toHaveBeenCalled();
  });

  it('skips lock contenders before inspecting or enqueueing paid work', async () => {
    const { service, runner, prisma, row, performance } = setup({
      dailyCreditBudget: 20,
    });
    vi.mocked(dispatchLock.withProactiveDispatchLock).mockResolvedValueOnce(
      null,
    );
    expect(await service.dispatchProactiveStrategy({ item: row })).toEqual({
      status: 'skipped',
    });
    expect(prisma.agentStrategy.findFirst).not.toHaveBeenCalled();
    expect(performance.getPerformanceSnapshot).not.toHaveBeenCalled();
    expect(runner.enqueueWorkflow).not.toHaveBeenCalled();
  });
  it.each(['RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED'])(
    'never requeues a durable %s due slot',
    async (status) => {
      const { service, runner, prisma, row, performance } = setup({
        dailyCreditBudget: 20,
      });
      prisma.workflowExecution.findFirst.mockResolvedValue({
        id: 'durable-run',
        status,
      } as never);
      expect(await service.dispatchProactiveStrategy({ item: row })).toEqual({
        executionId: 'durable-run',
        status: 'enqueued',
      });
      expect(runner.enqueueWorkflow).not.toHaveBeenCalled();
      expect(performance.getPerformanceSnapshot).not.toHaveBeenCalled();
    },
  );
  it('recovers pending transport with its frozen request and stable key', async () => {
    const { service, runner, prisma, row, performance } = setup({
      dailyCreditBudget: 20,
      nextRunAt: '2020-01-01T00:00:00Z',
    });
    const inputValues = {
      request: {
        content: 'Frozen brief',
        threadId: 'original-thread',
        expectedContextVersion: 3,
      },
    };
    const metadata = {
      strategyId: row.id,
      performanceSnapshot: { impressions: 4 },
    };
    prisma.agentThread.findFirst.mockResolvedValue({
      id: 'original-thread',
      contextVersion: 4,
    });
    prisma.workflowExecution.findFirst.mockResolvedValue({
      id: 'durable-run',
      idempotencyKey: `proactive:${'b'.repeat(64)}`,
      status: 'PENDING',
      userId: row.userId,
      result: { inputValues, metadata },
    } as never);
    await service.dispatchProactiveStrategy({ item: row });
    expect(runner.enqueueWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        inputValues,
        metadata,
        idempotencyKey: expect.stringMatching(/^proactive:[a-f0-9]{64}$/),
      }),
      expect.anything(),
    );
    expect(performance.getPerformanceSnapshot).not.toHaveBeenCalled();
    expect(prisma.agentThread.create).not.toHaveBeenCalled();
    expect(prisma.agentThread.findFirst).not.toHaveBeenCalled();
  });
  it('recovers accepted pending work after cadence advances without rewriting config or rebuilding its brief', async () => {
    const { service, runner, prisma, row, performance, credits, spend } = setup(
      {
        dailyCreditBudget: 0,
        nextRunAt: '2099-01-01T00:00:00.000Z',
        topics: ['Changed after acceptance'],
      },
    );
    const idempotencyKey = `proactive:${'a'.repeat(64)}`;
    const inputValues = {
      request: {
        content: 'Original accepted brief',
        threadId: 'accepted-thread',
      },
    };
    const metadata = {
      source: 'proactive',
      strategyId: row.id,
      original: 'handoff',
      dispatchId: idempotencyKey,
    };
    prisma.workflowExecution.findFirst.mockResolvedValue({
      id: 'accepted',
      status: 'PENDING',
      idempotencyKey,
      userId: 'original-user',
      result: { inputValues, metadata },
    } as never);
    expect(
      await service.dispatchProactiveStrategy(
        { item: row },
        { workflowExecutionId: 'new-parent' },
      ),
    ).toEqual({ status: 'enqueued', executionId: 'accepted' });
    expect(prisma.workflowExecution.findFirst).toHaveBeenCalledExactlyOnceWith({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      where: {
        organizationId: 'org',
        isDeleted: false,
        status: 'PENDING',
        idempotencyKey: { startsWith: 'proactive:' },
        source: 'proactive',
        strategyId: { in: [row.id] },
      },
    });
    expect(runner.enqueueWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey,
        inputValues,
        metadata,
        userId: 'original-user',
      }),
      expect.anything(),
    );
    expect(prisma.agentStrategy.update).not.toHaveBeenCalled();
    expect(performance.getPerformanceSnapshot).not.toHaveBeenCalled();
    expect(credits.getOrganizationCreditsBalance).not.toHaveBeenCalled();
    expect(spend.readRemainingCredits).not.toHaveBeenCalled();
    expect(prisma.agentThread.findFirst).not.toHaveBeenCalled();
    expect(prisma.agentThread.create).not.toHaveBeenCalled();
  });

  it.each([{ consecutiveFailures: 5 }, { requiresManualReactivation: true }])(
    'preserves the manual/failure opt-out before pending recovery: %j',
    async (gate) => {
      const { service, runner, prisma, row } = setup({
        dailyCreditBudget: 20,
        ...gate,
      });
      expect(await service.dispatchProactiveStrategy({ item: row })).toEqual({
        status: 'skipped',
      });
      expect(prisma.workflowExecution.findFirst).not.toHaveBeenCalled();
      expect(runner.enqueueWorkflow).not.toHaveBeenCalled();
    },
  );

  it('keeps initial-slot identity stable when legacy cadence is missing', async () => {
    const { service, runner, row } = setup({ dailyCreditBudget: 20 });
    await service.dispatchProactiveStrategy({ item: row });
    await service.dispatchProactiveStrategy({ item: row });
    const calls = runner.enqueueWorkflow.mock.calls.map(([input]) => input);
    expect(calls).toHaveLength(2);
    expect(calls[0].idempotencyKey).toMatch(/^proactive:[a-f0-9]{64}$/);
    expect(calls[1].idempotencyKey).toBe(calls[0].idempotencyKey);
    expect(calls[0].metadata.dispatchId).toBe(calls[0].idempotencyKey);
  });

  it.each([
    { config: { dailyCreditBudget: 10 }, remainingCredits: 0 },
    // A scheduled run needs a daily budget, even where nothing limits others.
    { config: { dailyCreditBudget: 0 }, remainingCredits: null },
    { config: {}, remainingCredits: 50 },
  ])(
    'preserves zero and spent credit gates',
    async ({ config, remainingCredits }) => {
      const { service, runner, row, limits } = setup(config);
      limits.remainingCredits = remainingCredits;
      await service.dispatchProactiveStrategy({ item: row });
      expect(runner.enqueueWorkflow).not.toHaveBeenCalled();
    },
  );
  it('gives a run only what the limits leave of its daily budget', async () => {
    const { service, runner, row, limits } = setup({
      dailyCreditBudget: 100,
    });
    limits.remainingCredits = 20;

    await service.dispatchProactiveStrategy({ item: row });

    expect(runner.enqueueWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        inputValues: { request: expect.objectContaining({ creditBudget: 20 }) },
      }),
      expect.anything(),
    );
  });
  it('waits for the next slot, with no failure recorded, when another run takes the rest of the day first', async () => {
    const { service, runner, prisma, row, spend } = setup({
      dailyCreditBudget: 100,
    });
    spend.startWithinLimits.mockRejectedValue(
      new AgentCreditLimitError('strategy', {
        isHeldByActiveRuns: false,
        kind: 'daily',
      }),
    );

    await expect(
      service.dispatchProactiveStrategy({ item: row }),
    ).resolves.toEqual({ status: 'skipped' });

    expect(runner.enqueueWorkflow).not.toHaveBeenCalled();
    expect(prisma.agentStrategy.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          config: expect.objectContaining({ nextRunAt: expect.any(String) }),
        }),
      }),
    );
    for (const [update] of prisma.agentStrategy.update.mock.calls) {
      expect(update.data.config).not.toHaveProperty('consecutiveFailures');
    }
  });
  it('rejects a foreign snapshot and a strategy paused after discovery', async () => {
    const { service, runner, prisma, row } = setup({ dailyCreditBudget: 10 });
    await service.dispatchProactiveStrategy({
      item: row,
      organizationId: 'foreign',
    });
    prisma.agentStrategy.findFirst.mockResolvedValue(null as never);
    await service.dispatchProactiveStrategy({
      item: row,
      organizationId: 'org',
    });
    expect(runner.enqueueWorkflow).not.toHaveBeenCalled();
  });

  it('emits dispatch results the closed output contract accepts, including skips', async () => {
    const { service, prisma, row } = setup({ dailyCreditBudget: 10 });
    const contract = compileOutputContract('agent.autopilot.dispatch-strategy');
    const enqueued = await service.dispatchProactiveStrategy({
      item: row,
      organizationId: 'org',
    });
    const foreign = await service.dispatchProactiveStrategy({
      item: row,
      organizationId: 'foreign',
    });
    prisma.agentStrategy.findFirst.mockResolvedValue(null as never);
    const paused = await service.dispatchProactiveStrategy({
      item: row,
      organizationId: 'org',
    });

    expect(enqueued.status).toBe('enqueued');
    expect(foreign).toEqual({ status: 'skipped' });
    expect(paused).toEqual({ status: 'skipped' });
    for (const result of [enqueued, foreign, paused]) {
      expect(() => contract.validateOutput(result, PROVENANCE)).not.toThrow();
    }
  });
});

describe('AgentAutopilotWorkflowService.discoverProactiveStrategies', () => {
  function buildStrategyRow(id: string, config: Record<string, unknown> = {}) {
    return {
      agentType: null,
      brandId: null,
      config,
      goalId: null,
      id,
      label: null,
      organizationId: 'org-1',
      userId: 'user-1',
    };
  }

  it('paginates past a single page instead of silently dropping strategies beyond it (#5252 review)', async () => {
    // A single unordered `take: 100` would non-deterministically drop
    // whichever strategies Postgres didn't happen to return first. None of
    // page one's 100 rows are due, so satisfying MAX_STRATEGIES_PER_CYCLE
    // requires the loop to actually fetch page two.
    const pageOne = Array.from({ length: 100 }, (_, index) =>
      buildStrategyRow(`strategy-${String(index).padStart(3, '0')}`, {
        requiresManualReactivation: true,
      }),
    );
    const pageTwo = [
      buildStrategyRow('strategy-100'),
      buildStrategyRow('strategy-101'),
      buildStrategyRow('strategy-102'),
    ];
    const findMany = vi
      .fn()
      .mockResolvedValueOnce(pageOne)
      .mockResolvedValueOnce(pageTwo);
    const prisma = {
      agentStrategy: { findMany },
      workflowExecution: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const service = new AgentAutopilotWorkflowService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { get: () => undefined },
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.discoverProactiveStrategies('org-1', {
      state: { acquired: true },
    });

    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany.mock.calls[0][0]).toEqual(
      expect.objectContaining({ orderBy: { id: 'asc' } }),
    );
    expect(findMany.mock.calls[1][0].where).toEqual(
      expect.objectContaining({ id: { gt: 'strategy-099' } }),
    );
    expect(result.items).toHaveLength(3);
    expect(
      (result.items as Array<{ id: string }>).map((item) => item.id),
    ).toEqual(['strategy-100', 'strategy-101', 'strategy-102']);
  });

  it('discovers accepted future-cadence work while retaining strategy opt-outs', async () => {
    const nextRunAt = '2099-01-01T00:00:00.000Z';
    const rows = [
      buildStrategyRow('eligible', { nextRunAt }),
      buildStrategyRow('manual', {
        nextRunAt,
        requiresManualReactivation: true,
      }),
      buildStrategyRow('failed', { nextRunAt, consecutiveFailures: 5 }),
      buildStrategyRow('future-without-pending', { nextRunAt }),
    ];
    const pending = vi
      .fn()
      .mockResolvedValue(
        rows.slice(0, 3).map((row) => ({ strategyId: row.id })),
      );
    const prisma = {
      agentStrategy: { findMany: vi.fn().mockResolvedValue(rows) },
      workflowExecution: { findMany: pending },
    };
    const service = new AgentAutopilotWorkflowService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { get: () => undefined },
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.discoverProactiveStrategies('org-1', {
      state: { acquired: true },
    });

    expect(pending).toHaveBeenCalledExactlyOnceWith({
      select: { strategyId: true },
      where: {
        organizationId: 'org-1',
        isDeleted: false,
        status: 'PENDING',
        idempotencyKey: { startsWith: 'proactive:' },
        source: 'proactive',
        strategyId: { in: rows.map((row) => row.id) },
      },
    });
    expect(
      (result.items as Array<{ id: string }>).map((item) => item.id),
    ).toEqual(['eligible']);
  });

  it('stops paging once MAX_STRATEGIES_PER_CYCLE due strategies are found', async () => {
    const dueRows = Array.from({ length: 25 }, (_, index) =>
      buildStrategyRow(`strategy-${String(index).padStart(3, '0')}`),
    );
    const findMany = vi.fn().mockResolvedValueOnce(dueRows);
    const prisma = {
      agentStrategy: { findMany },
      workflowExecution: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const service = new AgentAutopilotWorkflowService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { get: () => undefined },
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.discoverProactiveStrategies('org-1', {
      state: { acquired: true },
    });

    // 25 due rows came back on the first page, but only 20 (the cycle cap)
    // are used, and no second page is fetched to find more.
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(result.items).toHaveLength(20);
  });
});

function dispatchConnectionFixture() {
  const listeners = new Set<(cause?: unknown) => void>();
  const client = {
    connect: vi.fn(async () => {}),
    acquire: vi.fn(async (_key: string) => ({ acquired: true, pid: 41 })),
    verify: vi.fn(async (_key: string, _pid: number) => true),
    release: vi.fn(async (_key: string) => true),
    end: vi.fn(async () => {}),
    onFailure: (listener: (cause?: unknown) => void) => {
      listeners.add(listener);
    },
    offFailure: (listener: (cause?: unknown) => void) => {
      listeners.delete(listener);
    },
  } satisfies dispatchLock.ProactiveDispatchConnection;
  return {
    client,
    lose: () => {
      for (const listener of listeners) listener(new Error('connection ended'));
    },
    listeners,
  };
}

function dispatchBarrier() {
  let release: () => void = () => {
    throw new Error('Barrier not initialized');
  };
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

describe('proactive dispatch pinned connection lifetime', () => {
  it('holds ownership until the callback settles and verifies the original backend before release', async () => {
    const { client, listeners } = dispatchConnectionFixture();
    const entered = dispatchBarrier();
    const resume = dispatchBarrier();
    const result = dispatchLock.withPinnedProactiveDispatchClient(
      client,
      'owned-key',
      async (ownership) => {
        await ownership.verifyOwned();
        entered.release();
        await resume.promise;
        return 'durable-id';
      },
    );
    await entered.promise;
    expect(client.release).not.toHaveBeenCalled();
    expect(client.end).not.toHaveBeenCalled();
    resume.release();
    await expect(result).resolves.toBe('durable-id');
    expect(client.acquire).toHaveBeenCalledExactlyOnceWith('owned-key');
    expect(client.verify).toHaveBeenCalledWith('owned-key', 41);
    expect(client.release).toHaveBeenCalledExactlyOnceWith('owned-key');
    expect(client.end).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });

  it('closes a contended connection without running or unlocking another owner', async () => {
    const { client } = dispatchConnectionFixture();
    client.acquire.mockResolvedValueOnce({ acquired: false, pid: 41 });
    const run = vi.fn(async () => 'unreachable');
    await expect(
      dispatchLock.withPinnedProactiveDispatchClient(client, 'key', run),
    ).resolves.toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(client.release).not.toHaveBeenCalled();
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it('makes loss irreversible while paused and never unlocks before the callback settles', async () => {
    const { client, lose } = dispatchConnectionFixture();
    const entered = dispatchBarrier();
    const resume = dispatchBarrier();
    const result = dispatchLock.withPinnedProactiveDispatchClient(
      client,
      'key',
      async (ownership) => {
        entered.release();
        await resume.promise;
        ownership.assertOwned();
      },
    );
    const rejection = expect(result).rejects.toBeInstanceOf(
      dispatchLock.ProactiveDispatchOwnershipError,
    );
    await entered.promise;
    lose();
    expect(client.end).not.toHaveBeenCalled();
    resume.release();
    await rejection;
    expect(client.release).not.toHaveBeenCalled();
    expect(client.acquire).toHaveBeenCalledTimes(1);
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it('propagates a missing granted lock rather than reporting callback success', async () => {
    const { client } = dispatchConnectionFixture();
    client.verify.mockResolvedValueOnce(false);
    await expect(
      dispatchLock.withPinnedProactiveDispatchClient(
        client,
        'key',
        async () => 'id',
      ),
    ).rejects.toBeInstanceOf(dispatchLock.ProactiveDispatchOwnershipError);
    expect(client.release).not.toHaveBeenCalled();
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it.each(['connect', 'acquire', 'verify', 'release', 'end'] as const)(
    'propagates %s failure and closes without reconnecting',
    async (phase) => {
      const { client } = dispatchConnectionFixture();
      const failure = new Error(`${phase} failed`);
      client[phase].mockRejectedValueOnce(failure);
      await expect(
        dispatchLock.withPinnedProactiveDispatchClient(
          client,
          'key',
          async () => 'id',
        ),
      ).rejects.toThrow();
      expect(client.connect).toHaveBeenCalledTimes(1);
      expect(client.end).toHaveBeenCalledTimes(1);
    },
  );

  it('preserves both callback and cleanup failure evidence', async () => {
    const { client } = dispatchConnectionFixture();
    const bodyError = new Error('body failed');
    const closeError = new Error('close failed');
    client.end.mockRejectedValueOnce(closeError);
    await expect(
      dispatchLock.withPinnedProactiveDispatchClient(
        client,
        'key',
        async () => {
          throw bodyError;
        },
      ),
    ).rejects.toMatchObject({ errors: [bodyError, closeError] });
    expect(client.release).toHaveBeenCalledExactlyOnceWith('key');
  });

  it('rejects a false unlock result instead of accepting cleanup', async () => {
    const { client } = dispatchConnectionFixture();
    client.release.mockResolvedValueOnce(false);
    await expect(
      dispatchLock.withPinnedProactiveDispatchClient(
        client,
        'key',
        async () => 'id',
      ),
    ).rejects.toBeInstanceOf(dispatchLock.ProactiveDispatchOwnershipError);
    expect(client.end).toHaveBeenCalledTimes(1);
  });
});
