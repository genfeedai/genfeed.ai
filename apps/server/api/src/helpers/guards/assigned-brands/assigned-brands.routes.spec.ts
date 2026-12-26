/**
 * The controllers whose report and publish routes hold a member to their
 * assigned brands (#14151). Each case runs the real guard against the real
 * handler's metadata, for a member with no brand assigned.
 */

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { AgentStrategiesController } from '@api/collections/agent-strategies/controllers/agent-strategies.controller';
import { BrandMemoryController } from '@api/collections/brand-memory/controllers/brand-memory.controller';
import { CampaignsController } from '@api/collections/campaigns/controllers/campaigns.controller';
import { CreativePatternsController } from '@api/collections/creative-patterns/controllers/creative-patterns.controller';
import { InsightsController } from '@api/collections/insights/controllers/insights.controller';
import { OutliersController } from '@api/collections/outliers/controllers/outliers.controller';
import { PersonasContentController } from '@api/collections/personas/controllers/personas-content.controller';
import { PostFollowUpsController } from '@api/collections/post-follow-ups/controllers/post-follow-ups.controller';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { AdsGatewayController } from '@api/services/ads-gateway/ads-gateway.controller';
import { ContentOptimizationController } from '@api/services/content-optimization/content-optimization.controller';
import { GoogleAdsController } from '@api/services/integrations/google-ads/controllers/google-ads.controller';
import { GoogleSearchConsoleController } from '@api/services/integrations/google-search-console/controllers/google-search-console.controller';
import { MetaAdsController } from '@api/services/integrations/meta-ads/controllers/meta-ads.controller';
import { MemberRole } from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { Type } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));

const prisma = asPrismaService({
  member: {
    findFirst: vi.fn().mockResolvedValue({
      brands: [],
      role: { key: MemberRole.USER },
    }),
  },
});

const guard = new AssignedBrandsGuard(
  new Reflector(),
  new BrandAccessService(prisma),
  prisma,
);

const ROUTES: ReadonlyArray<[Type, string]> = [
  [AgentStrategiesController, 'listReports'],
  [AgentStrategiesController, 'reportNow'],
  [BrandMemoryController, 'getMemory'],
  [BrandMemoryController, 'getInsights'],
  [CampaignsController, 'compare'],
  [CreativePatternsController, 'findAll'],
  [InsightsController, 'getForecast'],
  [InsightsController, 'updateInsight'],
  [OutliersController, 'list'],
  [OutliersController, 'rankedPosts'],
  [PersonasContentController, 'publish'],
  [PostFollowUpsController, 'create'],
  [PostFollowUpsController, 'approve'],
  [AdsGatewayController, 'comparePlatforms'],
  [AdsGatewayController, 'listEntityResults'],
  [AdsGatewayController, 'listDailyResults'],
  [AdsGatewayController, 'getTopPerformers'],
  [ContentOptimizationController, 'getAnalysis'],
  [GoogleAdsController, 'getCampaignMetrics'],
  [GoogleAdsController, 'getKeywordPerformance'],
  [GoogleAdsController, 'getSearchTerms'],
  [GoogleSearchConsoleController, 'report'],
  [MetaAdsController, 'compareCampaigns'],
  [MetaAdsController, 'getTopPerformers'],
];

describe('report and publish routes', () => {
  it.each(
    ROUTES.map(
      ([controller, method]) => [controller.name, method, controller] as const,
    ),
  )(
    '%s.%s refuses a member with no brand',
    async (_name, method, controller) => {
      const handler = controller.prototype[method];
      expect(handler).toBeTypeOf('function');

      const context = new ExecutionContextHost(
        [
          { params: {}, user: { organizationId: 'org-1', userId: 'user-1' } },
          {},
        ],
        controller,
        handler,
      );

      await expect(guard.canActivate(context)).rejects.toThrow(
        'No brand is assigned to you',
      );
    },
  );
});
