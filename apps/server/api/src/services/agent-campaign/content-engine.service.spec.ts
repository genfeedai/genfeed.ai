import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { AgentCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import { AgentCampaignOrchestratorModule } from '@api/services/agent-campaign/agent-campaign-orchestrator.module';
import { ContentEngineService } from '@api/services/agent-campaign/content-engine.service';
import { getActionDefinition } from '@genfeedai/actions';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { getBrandLimit } from '@libs/prisma/brand-limit.context';
import { ForbiddenException } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';

const campaign = {
  agents: ['strategy-1'],
  brandId: null,
  id: 'campaign-1',
  label: 'Launch',
  organizationId: 'org-1',
  status: 'active',
  userId: 'owner-1',
};
const strategy = {
  agentType: 'social',
  goalId: 'goal-1',
  id: 'strategy-1',
  label: 'Social agent',
  topics: [],
};

/** The owner's assigned brands; `undefined` is every brand. */
let ownerBrandIds: () => Promise<string[] | undefined>;

// Each source answers with what the brand limit around it lets it read.
const scope = () => getBrandLimit()?.join(',') ?? 'every brand';
const service = new ContentEngineService(
  { findOneById: async () => campaign } as never,
  { findOneById: async () => strategy } as never,
  { getGoalSummary: async () => `Goal over ${scope()}` } as never,
  {} as never,
  {
    selectStrategies: ({ strategies }: { strategies: unknown[] }) => ({
      selectedStrategies: strategies,
    }),
  } as never,
  {
    getOverview: async () => ({ totalViews: getBrandLimit() ? 5 : 900 }),
  } as never,
  {} as never,
  createMockLogger(),
  {} as never,
  { distributionBrandIds: () => ownerBrandIds() } as never,
);

const triggered = () =>
  service.planTriggeredDispatches({
    campaignId: 'campaign-1',
    contentMixSummary: null,
    organizationId: 'org-1',
    postingRecommendations: [],
    strategies: [strategy as never],
    triggerContextLines: [],
    triggerMetadata: {},
    triggerSummary: 'Spike',
    triggerType: 'trend_spike',
  });

describe('ContentEngineService campaign briefs', () => {
  it.each([
    [
      'every brand for an owner who sees every brand',
      async () => undefined,
      ['Goal over every brand'],
      900,
    ],
    [
      'only the assigned brands of a limited owner',
      async () => ['brand-1'],
      ['Goal over brand-1'],
      5,
    ],
    ['nothing for an owner with no brand', async () => [], [], undefined],
    [
      'nothing for an owner who left the organization',
      async () => {
        throw new ForbiddenException('Brand access denied');
      },
      [],
      undefined,
    ],
  ])('carry %s', async (_case, brandIds, goalSummaries, totalViews) => {
    ownerBrandIds = brandIds;

    const orchestration = await service.loadOrchestrationContext(
      'campaign-1',
      'org-1',
    );
    const [item] = (await triggered()).items;

    expect(orchestration.goalSummaries).toEqual(goalSummaries);
    expect(orchestration.analyticsOverview.totalViews).toBe(totalViews);
    expect(item.objective).toContain(`${totalViews ?? 0} views`);
    expect(item.objective.includes('Goal over')).toBe(goalSummaries.length > 0);
  });

  it('plans and finalizes a trigger group within the action contracts', async () => {
    ownerBrandIds = async () => undefined;
    const provenance = {
      nodeId: 'node',
      runId: 'run',
      workflowId: 'workflow',
      workflowVersionId: 'v1',
    };
    const contractFor = (actionId: string) => {
      const action = getActionDefinition(actionId);
      if (!action) throw new Error(`Missing action ${actionId}`);
      return compileActionContract(actionId, {
        inputSchema: action.inputSchema as Readonly<Record<string, unknown>>,
        outputSchema: action.outputSchema as Readonly<Record<string, unknown>>,
      });
    };
    const dispatches = await triggered();
    const orchestration = await service.loadOrchestrationContext(
      'campaign-1',
      'org-1',
    );
    const planned = service.planOrchestrationDispatches(orchestration);

    // Neither the strategy nor the campaign sets a budget or a rotation.
    expect(planned.items).toHaveLength(1);
    contractFor('agent-campaign.orchestration.plan').validateOutput(
      planned,
      provenance,
    );
    contractFor('agent-campaign.triggers.plan-dispatches').validateOutput(
      dispatches,
      provenance,
    );
    expect(() =>
      contractFor('agent-campaign.triggers.finalize-group').validateInput(
        { batch: {}, request: dispatches.input, state: dispatches },
        provenance,
      ),
    ).not.toThrow();
  });

  it('is given the brand access service by its module', () => {
    expect(
      Reflect.getMetadata(
        MODULE_METADATA.IMPORTS,
        AgentCampaignOrchestratorModule,
      ),
    ).toContain(BrandAccessModule);
  });
});

describe('ContentEngineService campaign dispatch and the credit limits', () => {
  // The second agent has nothing left of its day.
  const engine = new ContentEngineService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    createMockLogger(),
    {
      startTurn: async (turn: { strategyId: string }) => {
        if (turn.strategyId === 'spent') {
          throw new AgentCreditLimitError(turn.strategyId, {
            isHeldByActiveRuns: false,
            kind: 'weekly',
          });
        }
        return { executionId: 'execution-1', threadId: 'thread-1' };
      },
    } as never,
    {} as never,
  );
  const item = (strategyId: string) => ({
    campaign: campaign as never,
    objective: 'Post',
    organizationId: 'org-1',
    reason: 'Due',
    strategy: { ...strategy, id: strategyId } as never,
    userId: 'owner-1',
  });
  const state = {
    analyticsOverview: {},
    campaign: campaign as never,
    goalSummaries: [],
    organizationId: 'org-1',
    perStrategyBudget: null,
    selectedStrategies: [],
  };

  const expectContract = (actionId: string, output: unknown) => {
    const action = getActionDefinition(actionId);
    const contract = compileActionContract(actionId, {
      inputSchema: (action?.inputSchema ?? {}) as Readonly<
        Record<string, unknown>
      >,
      outputSchema: (action?.outputSchema ?? {}) as Readonly<
        Record<string, unknown>
      >,
    });
    expect(() =>
      contract.validateOutput(output, {
        nodeId: 'node',
        runId: 'run',
        workflowId: 'workflow',
        workflowVersionId: 'v1',
      }),
    ).not.toThrow();
  };

  it('records a refused agent with the reason, without failing the cycle', async () => {
    const plans = [
      await engine.dispatchOrchestrationItem(item('ready')),
      await engine.dispatchOrchestrationItem(item('spent')),
    ];

    for (const plan of plans) {
      expectContract('agent-campaign.orchestration.dispatch-run', plan);
    }
    expect(plans[0]).toMatchObject({ executionId: 'execution-1' });
    expect(plans[1]).toMatchObject({
      skippedReason: expect.stringContaining('resumes next Monday'),
      strategyId: 'spent',
    });

    const summarized = engine.summarizeOrchestration(state, plans);

    expect(summarized.dispatchedRuns).toEqual([plans[0]]);
    expect(summarized.summary).toContain('dispatched 1 specialist run(s)');
    expect(summarized.summary).toContain(
      "Skipped 1 agent(s) with no credits left. spent: The agent's weekly credit limit is used up. It resumes next Monday.",
    );
  });

  it('says a triggered cycle started nothing when every agent is spent', async () => {
    const input = {
      campaignId: 'campaign-1',
      contentMixSummary: null,
      organizationId: 'org-1',
      postingRecommendations: [],
      strategies: [],
      triggerContextLines: [],
      triggerMetadata: {},
      triggerSummary: 'Spike',
      triggerType: 'trend_spike' as const,
    };
    const plan = await engine.dispatchTriggeredItem({
      ...item('spent'),
      input,
    });
    expectContract('agent-campaign.triggers.dispatch-run', {
      dispatch: plan,
      trigger: input,
    });

    const result = engine.finalizeTriggeredDispatches(
      {
        campaign: campaign as never,
        input,
        items: [],
        nextOrchestratedAt: null,
      },
      [plan],
    );

    expect(result).toMatchObject({
      dispatchCount: 0,
      dispatchedRuns: [],
      skippedReason: expect.stringContaining('spent: The agent'),
    });
    expectContract('agent-campaign.triggers.finalize-group', result);
  });
});
