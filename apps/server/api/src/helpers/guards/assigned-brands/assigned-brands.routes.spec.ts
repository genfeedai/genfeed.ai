/**
 * The controllers whose report and publish routes hold a member to their
 * assigned brands (#14151). Each case runs the real guard against the real
 * handler's metadata, for a member with no brand assigned.
 */

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { AdWatchedAdvertisersController } from '@api/collections/ad-watched-advertisers/controllers/ad-watched-advertisers.controller';
import { AgentPublishAuditsController } from '@api/collections/agent-publish-audits/controllers/agent-publish-audits.controller';
import { AgentStrategiesController } from '@api/collections/agent-strategies/controllers/agent-strategies.controller';
import { BrandMemoryController } from '@api/collections/brand-memory/controllers/brand-memory.controller';
import { CampaignsController } from '@api/collections/campaigns/controllers/campaigns.controller';
import { ContentLearningController } from '@api/collections/content-learning/controllers/content-learning.controller';
import { CreativePatternsController } from '@api/collections/creative-patterns/controllers/creative-patterns.controller';
import { CredentialsPublishingController } from '@api/collections/credentials/controllers/credentials-publishing.controller';
import { CreditsController } from '@api/collections/credits/controllers/credits.controller';
import { DistributionsController } from '@api/collections/distributions/controllers/distributions.controller';
import { EvaluationsController } from '@api/collections/evaluations/controllers/evaluations.controller';
import { InsightsController } from '@api/collections/insights/controllers/insights.controller';
import { NewsletterDeliveriesController } from '@api/collections/long-form-deliveries/controllers/newsletter-deliveries.controller';
import { NewslettersController } from '@api/collections/newsletters/controllers/newsletters.controller';
import { OutliersController } from '@api/collections/outliers/controllers/outliers.controller';
import { PersonasContentController } from '@api/collections/personas/controllers/personas-content.controller';
import { PostFollowUpsController } from '@api/collections/post-follow-ups/controllers/post-follow-ups.controller';
import { PostGroupsController } from '@api/collections/post-groups/controllers/post-groups.controller';
import { PostingCadencesController } from '@api/collections/posting-cadences/controllers/posting-cadences.controller';
import { PostingSetsController } from '@api/collections/posting-sets/controllers/posting-sets.controller';
import { PostingSignaturesController } from '@api/collections/posting-sets/controllers/posting-signatures.controller';
import { ContentMentionsController } from '@api/collections/posts/controllers/content-mentions.controller';
import { DraftFeedbackController } from '@api/collections/posts/controllers/operations/draft-feedback.controller';
import { PostsController } from '@api/collections/posts/controllers/posts.controller';
import { SavedAdsController } from '@api/collections/saved-ads/controllers/saved-ads.controller';
import { SocialReplyCampaignController } from '@api/collections/social-inbox/controllers/social-reply-campaign.controller';
import { SocialWarmupEnrollmentsController } from '@api/collections/social-warmup-enrollments/controllers/social-warmup-enrollments.controller';
import { TrackedLinksController } from '@api/collections/tracked-links/controllers/tracked-links.controller';
import { VideosRelationshipsController } from '@api/collections/videos/controllers/relationships/videos-relationships.controller';
import { CostReportingController } from '@api/endpoints/cost-reporting/cost-reporting.controller';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { AdsGatewayController } from '@api/services/ads-gateway/ads-gateway.controller';
import { ContentEngineController } from '@api/services/content-engine/content-engine.controller';
import { ContentOptimizationController } from '@api/services/content-optimization/content-optimization.controller';
import { GoogleAdsController } from '@api/services/integrations/google-ads/controllers/google-ads.controller';
import { GoogleSearchConsoleController } from '@api/services/integrations/google-search-console/controllers/google-search-console.controller';
import { MetaAdsController } from '@api/services/integrations/meta-ads/controllers/meta-ads.controller';
import { MetaAdsBulkController } from '@api/services/integrations/meta-ads/controllers/meta-ads-bulk.controller';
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
  [AdWatchedAdvertisersController, 'findAll'],
  [AgentPublishAuditsController, 'findAll'],
  [CampaignsController, 'list'],
  [CampaignsController, 'getOne'],
  [ContentLearningController, 'evidence'],
  [ContentLearningController, 'decision'],
  [ContentLearningController, 'policy'],
  [ContentLearningController, 'experiments'],
  [CredentialsPublishingController, 'listPostingTimes'],
  [CredentialsPublishingController, 'getVideoConversionSetting'],
  [CredentialsPublishingController, 'findNextPostingSlot'],
  [CredentialsPublishingController, 'getQuotaStatus'],
  [CreditsController, 'listTransactions'],
  [DistributionsController, 'list'],
  [DistributionsController, 'findOne'],
  [EvaluationsController, 'findAll'],
  [EvaluationsController, 'getTrends'],
  [NewsletterDeliveriesController, 'findAll'],
  [NewslettersController, 'findAll'],
  [NewslettersController, 'findOne'],
  [NewslettersController, 'context'],
  [PersonasContentController, 'getPersonaPosts'],
  [PostGroupsController, 'findAll'],
  [PostGroupsController, 'getOne'],
  [PostingCadencesController, 'list'],
  [PostingCadencesController, 'listSlots'],
  [PostingSetsController, 'findAll'],
  [PostingSetsController, 'findOne'],
  [PostingSignaturesController, 'findAll'],
  [PostingSignaturesController, 'findOne'],
  [ContentMentionsController, 'getMentions'],
  [DraftFeedbackController, 'history'],
  [PostsController, 'findAll'],
  [PostsController, 'findOne'],
  [SavedAdsController, 'list'],
  [SocialReplyCampaignController, 'list'],
  [SocialReplyCampaignController, 'get'],
  [SocialWarmupEnrollmentsController, 'findAll'],
  [SocialWarmupEnrollmentsController, 'findOne'],
  [TrackedLinksController, 'getLink'],
  [TrackedLinksController, 'getLinks'],
  [TrackedLinksController, 'getResults'],
  [TrackedLinksController, 'getContentCTAStats'],
  [VideosRelationshipsController, 'findAllPosts'],
  [CostReportingController, 'getWorkflows'],
  [CostReportingController, 'exportWorkflows'],
  [CostReportingController, 'getSummary'],
  [CostReportingController, 'getEntries'],
  [CostReportingController, 'exportCsv'],
  [CostReportingController, 'exportUsageCsv'],
  [ContentEngineController, 'getPlanSeeds'],
  [ContentEngineController, 'listPlans'],
  [ContentEngineController, 'getPlan'],
  [MetaAdsBulkController, 'listJobs'],
  [MetaAdsBulkController, 'getJobStatus'],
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
