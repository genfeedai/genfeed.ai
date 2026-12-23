import { BrandAccessModule } from '@api/authorization/brand-access/brand-access.module';
import { AgentCampaignOrchestratorModule } from '@api/services/agent-campaign/agent-campaign-orchestrator.module';
import { ContentEngineService } from '@api/services/agent-campaign/content-engine.service';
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

  it('is given the brand access service by its module', () => {
    expect(
      Reflect.getMetadata(
        MODULE_METADATA.IMPORTS,
        AgentCampaignOrchestratorModule,
      ),
    ).toContain(BrandAccessModule);
  });
});
