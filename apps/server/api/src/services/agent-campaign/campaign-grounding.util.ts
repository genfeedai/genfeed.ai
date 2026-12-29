import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { runForMemberBrands } from '@api/authorization/brand-access/run-for-member-brands.util';
import type { AgentCampaignDocument } from '@api/collections/agent-campaigns/schemas/agent-campaign.schema';
import type { AgentGoalsService } from '@api/collections/agent-goals/services/agent-goals.service';
import type { AgentStrategyDocument } from '@api/collections/agent-strategies/schemas/agent-strategy.schema';
import type { AnalyticsService } from '@api/endpoints/analytics/analytics.service';
import { requireRelationId } from '@api/shared/utils/relation-id/relation-id.util';
import { traced } from '@libs/tracing/traced';

export interface AnalyticsOverview {
  avgEngagementRate?: number;
  engagementGrowth?: number;
  postsGrowth?: number;
  totalComments?: number;
  totalEngagement?: number;
  totalLikes?: number;
  totalPosts?: number;
  totalSaves?: number;
  totalShares?: number;
  totalViews?: number;
  viewsGrowth?: number;
}

export interface CampaignGrounding {
  analyticsOverview: AnalyticsOverview;
  goalSummaries: string[];
}

interface CampaignGroundingSources {
  agentGoalsService: Pick<AgentGoalsService, 'getGoalSummary'>;
  analyticsService: Pick<AnalyticsService, 'getOverview'>;
  brandAccess: BrandAccessService;
}

async function loadGoalSummaries(
  agentGoalsService: CampaignGroundingSources['agentGoalsService'],
  strategies: AgentStrategyDocument[],
  organizationId: string,
): Promise<string[]> {
  const goalIds = [
    ...new Set(
      strategies
        .map((strategy) => strategy.goalId)
        .filter((goalId): goalId is string => Boolean(goalId))
        .map((goalId) => String(goalId)),
    ),
  ];
  // A goal the run may not read, or that is gone, is left out of the brief.
  const summaries = await Promise.allSettled(
    goalIds.map((goalId) =>
      agentGoalsService.getGoalSummary(goalId, organizationId),
    ),
  );

  return summaries
    .filter(
      (result): result is PromiseFulfilledResult<string> =>
        result.status === 'fulfilled',
    )
    .map((result) => result.value);
}

async function loadAnalyticsOverview(
  analyticsService: CampaignGroundingSources['analyticsService'],
  campaign: AgentCampaignDocument,
): Promise<AnalyticsOverview> {
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);

  const overview = await analyticsService.getOverview(
    sevenDaysAgo.toISOString(),
    now.toISOString(),
    // Scalar IDs keep the overview scoped even when relations are unpopulated.
    campaign.brandId ?? undefined,
    requireRelationId(
      campaign.organizationId,
      'organization',
      `Campaign ${campaign.id}`,
    ),
  );

  return (overview ?? {}) as AnalyticsOverview;
}

/**
 * The goal progress and recent results a campaign dispatch is briefed on. The
 * dispatched run belongs to the campaign owner, so both are held to the
 * owner's brands.
 */
export const loadCampaignGrounding = traced(
  'loadCampaignGrounding',
  (
    sources: CampaignGroundingSources,
    campaign: AgentCampaignDocument,
    strategies: AgentStrategyDocument[],
    organizationId: string,
  ): Promise<CampaignGrounding> =>
    runForMemberBrands(
      sources.brandAccess,
      { organizationId, userId: campaign.userId ?? '' },
      campaign.brandId,
      async () => {
        const [goalSummaries, analyticsOverview] = await Promise.all([
          loadGoalSummaries(
            sources.agentGoalsService,
            strategies,
            organizationId,
          ),
          loadAnalyticsOverview(sources.analyticsService, campaign),
        ]);
        return { analyticsOverview, goalSummaries };
      },
      async () => ({ analyticsOverview: {}, goalSummaries: [] }),
    ),
);
