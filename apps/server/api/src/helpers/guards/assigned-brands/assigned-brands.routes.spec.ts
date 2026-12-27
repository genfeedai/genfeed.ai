import { AuthBootstrapController } from '@api/auth/controllers/auth-bootstrap.controller';
import { AgentCampaignsController } from '@api/collections/agent-campaigns/controllers/agent-campaigns.controller';
import { AgentMemoriesController } from '@api/collections/agent-memories/controllers/agent-memories.controller';
import { BrandContentAgentsController } from '@api/collections/agent-strategies/controllers/brand-content-agents.controller';
import { AvatarTwinsController } from '@api/collections/avatar-twins/controllers/avatar-twins.controller';
import { BotsController } from '@api/collections/bots/controllers/bots.controller';
import { BrandedGenerationFeedbackController } from '@api/collections/branded-generation-receipts/controllers/branded-generation-feedback.controller';
import { BrandedGenerationReceiptsController } from '@api/collections/branded-generation-receipts/controllers/branded-generation-receipts.controller';
import { BrandInterviewController } from '@api/collections/brands/brand-interview/controllers/brand-interview.controller';
import { BrandFontAssetsController } from '@api/collections/brands/controllers/brand-font-assets.controller';
import { BrandKitController } from '@api/collections/brands/controllers/brand-kit.controller';
import { BrandKitEditsController } from '@api/collections/brands/controllers/brand-kit-edits.controller';
import { BrandLutController } from '@api/collections/brands/controllers/brand-lut.controller';
import { BrandOsRevisionsController } from '@api/collections/brands/controllers/brand-os-revisions.controller';
import { BrandOsScanController } from '@api/collections/brands/controllers/brand-os-scan.controller';
import { BrandReachController } from '@api/collections/brands/controllers/brand-reach.controller';
import { BrandRelocationsController } from '@api/collections/brands/controllers/brand-relocations.controller';
import { BrandSettingsController } from '@api/collections/brands/controllers/brand-settings.controller';
import { BrandsController } from '@api/collections/brands/controllers/brands.controller';
import { BrandsAgentConfigController } from '@api/collections/brands/controllers/brands-agent-config.controller';
import { BrandsSetupController } from '@api/collections/brands/controllers/brands-setup.controller';
import { ClipperProjectGenerationController } from '@api/collections/clipper-projects/clipper-project-generation.controller';
import { ClipperProjectHandoffsController } from '@api/collections/clipper-projects/clipper-project-handoffs.controller';
import { ClipperProjectHighlightsController } from '@api/collections/clipper-projects/clipper-project-highlights.controller';
import { ClipperProjectIngestionController } from '@api/collections/clipper-projects/clipper-project-ingestion.controller';
import { ClipperProjectPublicToolController } from '@api/collections/clipper-projects/clipper-project-public-tool.controller';
import { ClipperProjectReferenceFramesController } from '@api/collections/clipper-projects/clipper-project-reference-frames.controller';
import { ClipperProjectsController } from '@api/collections/clipper-projects/clipper-projects.controller';
import { ClipperResultsController } from '@api/collections/clipper-results/clipper-results.controller';
import { CreatorsController } from '@api/collections/content-intelligence/controllers/creators.controller';
import { GenerateController } from '@api/collections/content-intelligence/controllers/generate.controller';
import { PatternsController } from '@api/collections/content-intelligence/controllers/patterns.controller';
import { PlaybooksController } from '@api/collections/content-intelligence/controllers/playbooks.controller';
import { BrandRemixGenerationController } from '@api/collections/content-runs/controllers/brand-remix-generation.controller';
import { ContentRunsController } from '@api/collections/content-runs/controllers/content-runs.controller';
import { StoryboardAssetBibleController } from '@api/collections/content-runs/controllers/storyboard-asset-bible.controller';
import { StoryboardReverseController } from '@api/collections/content-runs/controllers/storyboard-reverse.controller';
import { StoryboardRunsController } from '@api/collections/content-runs/controllers/storyboard-runs.controller';
import { StoryboardShotRendersController } from '@api/collections/content-runs/controllers/storyboard-shot-renders.controller';
import { ContextsController } from '@api/collections/contexts/controllers/contexts.controller';
import { KnowledgeSourceGovernanceController } from '@api/collections/contexts/controllers/knowledge-source-governance.controller';
import { KnowledgeSourceUploadsController } from '@api/collections/contexts/controllers/knowledge-source-uploads.controller';
import { KnowledgeSourcesController } from '@api/collections/contexts/controllers/knowledge-sources.controller';
import { KnowledgeSpacesController } from '@api/collections/contexts/controllers/knowledge-spaces.controller';
import { RetryCreditBackController } from '@api/collections/credits/controllers/retry-credit-back.controller';
import { DashboardLayoutsController } from '@api/collections/dashboard-layouts/controllers/dashboard-layouts.controller';
import { EditorProjectsController } from '@api/collections/editor-projects/editor-projects.controller';
import { RemotionCompositionsController } from '@api/collections/editor-projects/remotion-compositions.controller';
import { EngagementRulesController } from '@api/collections/engagement-rules/controllers/engagement-rules.controller';
import { HarnessProfilesController } from '@api/collections/harness-profiles/controllers/harness-profiles.controller';
import { ImportedSourceMediaController } from '@api/collections/imported-sources/controllers/imported-source-media.controller';
import { ImportedSourcesController } from '@api/collections/imported-sources/controllers/imported-sources.controller';
import { LibraryAutoSortController } from '@api/collections/library-auto-sort/controllers/library-auto-sort.controller';
import { LinksController } from '@api/collections/links/controllers/links.controller';
import { ListeningTopicsController } from '@api/collections/listening-topics/controllers/listening-topics.controller';
import { McpApprovalsController } from '@api/collections/mcp-approvals/controllers/mcp-approvals.controller';
import { InvitationsController } from '@api/collections/members/controllers/invitations.controller';
import { MembersController } from '@api/collections/members/controllers/members.controller';
import { MonitoredAccountsController } from '@api/collections/monitored-accounts/controllers/monitored-accounts.controller';
import { MoodBoardsController } from '@api/collections/mood-boards/controllers/mood-boards.controller';
import { NewsDraftsController } from '@api/collections/news-radar/controllers/news-drafts.controller';
import { NewsRadarController } from '@api/collections/news-radar/controllers/news-radar.controller';
import { NewsletterSendsController } from '@api/collections/newsletter-sends/controllers/newsletter-sends.controller';
import { NewsletterSettingsController } from '@api/collections/newsletter-sends/controllers/newsletter-settings.controller';
import { OptimizersController } from '@api/collections/optimizers/controllers/optimizers.controller';
import { OrganizationsController } from '@api/collections/organizations/controllers/organizations.controller';
import { OrganizationsLogoController } from '@api/collections/organizations/controllers/organizations-logo.controller';
import { OrganizationsMembersController } from '@api/collections/organizations/controllers/organizations-members.controller';
import { OrganizationsOperationsController } from '@api/collections/organizations/controllers/organizations-operations.controller';
import { OrganizationsSettingsController } from '@api/collections/organizations/controllers/organizations-settings.controller';
import { BreakoutResponsesController } from '@api/collections/outliers/controllers/breakout-responses.controller';
import { OutreachCampaignTargetsController } from '@api/collections/outreach-campaigns/controllers/outreach-campaign-targets.controller';
import { ProfilesController } from '@api/collections/profiles/controllers/profiles.controller';
import { ProjectsController } from '@api/collections/projects/controllers/projects.controller';
import { PublishApprovalsController } from '@api/collections/publish-approvals/controllers/publish-approvals.controller';
import { PublishingSetupController } from '@api/collections/publishing-setup/controllers/publishing-setup.controller';
import { ReplyBotConfigsController } from '@api/collections/reply-bot-configs/controllers/reply-bot-configs.controller';
import { ReviewInboxController } from '@api/collections/review-inbox/controllers/review-inbox.controller';
import { RssSourcesController } from '@api/collections/rss-sources/controllers/rss-sources.controller';
import { ScheduledConversationsController } from '@api/collections/scheduled-conversations/controllers/scheduled-conversations.controller';
import { SchedulesController } from '@api/collections/schedules/controllers/schedules.controller';
import { SkillLibraryController } from '@api/collections/skills/controllers/skill-library.controller';
import { SkillPackageImportController } from '@api/collections/skills/controllers/skill-package-import.controller';
import { SkillsController } from '@api/collections/skills/controllers/skills.controller';
import { SocialInboxController } from '@api/collections/social-inbox/controllers/social-inbox.controller';
import { SocialInboxSyncController } from '@api/collections/social-inbox/controllers/social-inbox-sync.controller';
import { SocialSourcesController } from '@api/collections/social-sources/controllers/social-sources.controller';
import { SourcePostsController } from '@api/collections/source-posts/controllers/source-posts.controller';
import { SpeechController } from '@api/collections/speech/controllers/speech.controller';
import { StudioGenerateDraftsController } from '@api/collections/studio-generate-drafts/controllers/studio-generate-drafts.controller';
import { StudioLooksController } from '@api/collections/studio-looks/controllers/studio-looks.controller';
import { SubscriptionsController } from '@api/collections/subscriptions/controllers/subscriptions.controller';
import { TaskCommentsController } from '@api/collections/task-comments/controllers/task-comments.controller';
import { IngredientReviewRequestsController } from '@api/collections/tasks/controllers/ingredient-review-requests.controller';
import { TasksController } from '@api/collections/tasks/controllers/tasks.controller';
import { TasksPlanningController } from '@api/collections/tasks/controllers/tasks-planning.controller';
import { WorkspaceInboxReadController } from '@api/collections/tasks/controllers/workspace-inbox-read.controller';
import { TemplatesController } from '@api/collections/templates/controllers/templates.controller';
import { TrendsController } from '@api/collections/trends/controllers/trends.controller';
import { TrendsAnalyticsController } from '@api/collections/trends/controllers/trends-analytics.controller';
import { TrendsDiscoveryController } from '@api/collections/trends/controllers/trends-discovery.controller';
import { TurboProjectsController } from '@api/collections/turbo-projects/controllers/turbo-projects.controller';
import { UsersController } from '@api/collections/users/controllers/users.controller';
import { UsersNotificationInboxController } from '@api/collections/users/controllers/users-notification-inbox.controller';
import { UsersNotificationPreferencesController } from '@api/collections/users/controllers/users-notification-preferences.controller';
import { UsersRelationshipsController } from '@api/collections/users/controllers/users-relationships.controller';
import { VisualProjectsController } from '@api/collections/visual-projects/controllers/visual-projects.controller';
import { VotesController } from '@api/collections/votes/controllers/votes.controller';
import { WorkflowExecutionOutputsController } from '@api/collections/workflow-executions/controllers/workflow-execution-outputs.controller';
import { WorkflowExecutionsController } from '@api/collections/workflow-executions/controllers/workflow-executions.controller';
import { WorkflowBatchController } from '@api/collections/workflows/controllers/workflow-batch.controller';
import { WorkflowBuilderController } from '@api/collections/workflows/controllers/workflow-builder.controller';
import { WorkflowCrudController } from '@api/collections/workflows/controllers/workflow-crud.controller';
import { WorkflowExecutionController } from '@api/collections/workflows/controllers/workflow-execution.controller';
import { WorkflowMarketplaceController } from '@api/collections/workflows/controllers/workflow-marketplace.controller';
import { WorkflowWebhookManagementController } from '@api/collections/workflows/controllers/workflow-webhook-management.controller';
import { AdsResearchController } from '@api/endpoints/ads-research/ads-research.controller';
import { AiActionsController } from '@api/endpoints/ai-actions/ai-actions.controller';
import { OnboardingController } from '@api/endpoints/onboarding/onboarding.controller';
import { ResearchScansController } from '@api/endpoints/research-scans/research-scans.controller';
import { HookRemixController } from '@api/endpoints/v1/hook-remix/hook-remix.controller';
import { MarketplaceInstallController } from '@api/marketplace-integration/marketplace-install.controller';
import { MarketplacePurchaseController } from '@api/marketplace-integration/marketplace-purchase.controller';
import { AdsGatewayWriteController } from '@api/services/ads-gateway/ads-gateway-write.controller';
import { AgentBrandContextController } from '@api/services/agent-orchestrator/agent-brand-context.controller';
import { AgentPublishApprovalController } from '@api/services/agent-orchestrator/agent-publish-approval.controller';
import { AgentStudioHandoffController } from '@api/services/agent-orchestrator/agent-studio-handoff.controller';
import { AgentThreadRuntimeController } from '@api/services/agent-threading/controllers/agent-thread-runtime.controller';
import { BotAccountLinksController } from '@api/services/bot-account-links/bot-account-links.controller';
import { BrandOsExportController } from '@api/services/brand-os-export/brand-os-export.controller';
import { ContentGatewayController } from '@api/services/content-gateway/content-gateway.controller';
import { ExpertPathController } from '@api/services/expert-path/expert-path.controller';
import { GenerationHarnessController } from '@api/services/harness/generation-harness.controller';
import { ArgilController } from '@api/services/integrations/argil/controllers/argil.controller';
import { HedraController } from '@api/services/integrations/hedra/controllers/hedra.controller';
import { HeyGenController } from '@api/services/integrations/heygen/controllers/heygen.controller';
import { OpusProController } from '@api/services/integrations/opuspro/controllers/opuspro.controller';
import { MediaDeliveryController } from '@api/services/media-urls/media-delivery.controller';
import { RouterController } from '@api/services/router/router.controller';
import { SyncController } from '@api/services/sync/sync.controller';
import { TurboContentController } from '@api/services/turbo-content/turbo-content.controller';
import { TurboRunController } from '@api/services/turbo-run/turbo-run.controller';
import { PresignedUploadController } from '@api/services/uploads/presigned-upload.controller';
import { VideoRecipesController } from '@api/services/video-recipes/video-recipes.controller';
import { SkillDownloadController } from '@api/skills-pro/controllers/skill-download.controller';
import { AgentWorkflowsController } from '@api/workflows/agent-workflows.controller';
/**
 * The controllers that hold a member to their assigned brands (#14151). Each
 * case runs the real guard against the real handler's metadata. Report and
 * publish routes refuse a member with no brand assigned.
 */

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { AdWatchedAdvertisersController } from '@api/collections/ad-watched-advertisers/controllers/ad-watched-advertisers.controller';
import { AgentPublishAuditsController } from '@api/collections/agent-publish-audits/controllers/agent-publish-audits.controller';
import { AgentStrategiesController } from '@api/collections/agent-strategies/controllers/agent-strategies.controller';
import { ArticlesController } from '@api/collections/articles/controllers/articles.controller';
import { ArticlesTrafficController } from '@api/collections/articles/controllers/articles-traffic.controller';
import { ArticlesOperationsController } from '@api/collections/articles/controllers/operations/articles-operations.controller';
import { ArticlesTransformationsController } from '@api/collections/articles/controllers/transformations/articles-transformations.controller';
import { AvatarsController } from '@api/collections/avatars/controllers/avatars.controller';
import { BrandMemoryController } from '@api/collections/brand-memory/controllers/brand-memory.controller';
import { CampaignsController } from '@api/collections/campaigns/controllers/campaigns.controller';
import { CaptionsController } from '@api/collections/captions/controllers/captions.controller';
import { ContentLearningController } from '@api/collections/content-learning/controllers/content-learning.controller';
import { CreativePatternsController } from '@api/collections/creative-patterns/controllers/creative-patterns.controller';
import { CredentialSettingsController } from '@api/collections/credentials/controllers/credential-settings.controller';
import { CredentialsController } from '@api/collections/credentials/controllers/credentials.controller';
import { CredentialsPublishingController } from '@api/collections/credentials/controllers/credentials-publishing.controller';
import { CreditsController } from '@api/collections/credits/controllers/credits.controller';
import { DistributionsController } from '@api/collections/distributions/controllers/distributions.controller';
import { EvaluationsController } from '@api/collections/evaluations/controllers/evaluations.controller';
import { FoldersController } from '@api/collections/folders/controllers/folders.controller';
import { GifsController } from '@api/collections/gifs/controllers/gifs.controller';
import { CrunImageQuoteController } from '@api/collections/images/controllers/crun-image-quote.controller';
import { ImagesController } from '@api/collections/images/controllers/images.controller';
import { ImagesOperationsController } from '@api/collections/images/controllers/operations/images-operations.controller';
import { ImagesRelationshipsController } from '@api/collections/images/controllers/relationships/images-relationships.controller';
import { ImagesReframeController } from '@api/collections/images/controllers/transformations/images-reframe.controller';
import { ImagesResizeController } from '@api/collections/images/controllers/transformations/images-resize.controller';
import { ImagesUpscaleController } from '@api/collections/images/controllers/transformations/images-upscale.controller';
import { ImagesUploadsController } from '@api/collections/images/controllers/upload/images-uploads.controller';
import { IngredientExportsController } from '@api/collections/ingredients/controllers/ingredient-exports.controller';
import { IngredientGenerationCostController } from '@api/collections/ingredients/controllers/ingredient-generation-cost.controller';
import { IngredientPerceptionController } from '@api/collections/ingredients/controllers/ingredient-perception.controller';
import { IngredientsController } from '@api/collections/ingredients/controllers/ingredients.controller';
import { IngredientsMovesController } from '@api/collections/ingredients/controllers/ingredients-moves.controller';
import { IngredientsOperationsController } from '@api/collections/ingredients/controllers/ingredients-operations.controller';
import { IngredientsRelationshipsController } from '@api/collections/ingredients/controllers/ingredients-relationships.controller';
import { IngredientsRestoreController } from '@api/collections/ingredients/controllers/ingredients-restore.controller';
import { IngredientsTagsController } from '@api/collections/ingredients/controllers/ingredients-tags.controller';
import { InsightsController } from '@api/collections/insights/controllers/insights.controller';
import { LibraryElementsController } from '@api/collections/library-elements/controllers/library-elements.controller';
import { ArticleDeliveriesController } from '@api/collections/long-form-deliveries/controllers/article-deliveries.controller';
import { NewsletterDeliveriesController } from '@api/collections/long-form-deliveries/controllers/newsletter-deliveries.controller';
import { MusicsController } from '@api/collections/musics/controllers/musics.controller';
import { MusicsOperationsController } from '@api/collections/musics/controllers/musics-operations.controller';
import { MusicsUploadController } from '@api/collections/musics/controllers/musics-upload.controller';
import { NewslettersController } from '@api/collections/newsletters/controllers/newsletters.controller';
import { OutliersController } from '@api/collections/outliers/controllers/outliers.controller';
import { CharacterImageInspectionController } from '@api/collections/personas/controllers/character-image-inspection.controller';
import { PersonaGrantsController } from '@api/collections/personas/controllers/persona-grants.controller';
import { PersonaReferencesController } from '@api/collections/personas/controllers/persona-references.controller';
import { PersonasController } from '@api/collections/personas/controllers/personas.controller';
import { PersonasContentController } from '@api/collections/personas/controllers/personas-content.controller';
import { PostFollowUpsController } from '@api/collections/post-follow-ups/controllers/post-follow-ups.controller';
import { PostGroupsController } from '@api/collections/post-groups/controllers/post-groups.controller';
import { PostingCadencesController } from '@api/collections/posting-cadences/controllers/posting-cadences.controller';
import { PostingSetsController } from '@api/collections/posting-sets/controllers/posting-sets.controller';
import { PostingSignaturesController } from '@api/collections/posting-sets/controllers/posting-signatures.controller';
import { ContentMentionsController } from '@api/collections/posts/controllers/content-mentions.controller';
import { DraftFeedbackController } from '@api/collections/posts/controllers/operations/draft-feedback.controller';
import { PostsAccountGenerationRetryController } from '@api/collections/posts/controllers/operations/posts-account-generation-retry.controller';
import { PostsGenerationController } from '@api/collections/posts/controllers/operations/posts-generation.controller';
import { PostsOperationsController } from '@api/collections/posts/controllers/operations/posts-operations.controller';
import { PostsRemovalController } from '@api/collections/posts/controllers/operations/posts-removal.controller';
import { PostsRetryController } from '@api/collections/posts/controllers/operations/posts-retry.controller';
import { PostsThreadDraftController } from '@api/collections/posts/controllers/operations/posts-thread-draft.controller';
import { PostsTranslationController } from '@api/collections/posts/controllers/operations/posts-translation.controller';
import { PostsController } from '@api/collections/posts/controllers/posts.controller';
import { PresetsController } from '@api/collections/presets/controllers/presets.controller';
import { PromptsController } from '@api/collections/prompts/controllers/prompts.controller';
import { PromptsOperationsController } from '@api/collections/prompts/controllers/prompts-operations.controller';
import { PromptsTransformationsController } from '@api/collections/prompts/controllers/prompts-transformations.controller';
import { SavedAdsController } from '@api/collections/saved-ads/controllers/saved-ads.controller';
import { SocialReplyCampaignController } from '@api/collections/social-inbox/controllers/social-reply-campaign.controller';
import { SocialWarmupEnrollmentsController } from '@api/collections/social-warmup-enrollments/controllers/social-warmup-enrollments.controller';
import { TagsController } from '@api/collections/tags/controllers/tags.controller';
import { TrackedLinksController } from '@api/collections/tracked-links/controllers/tracked-links.controller';
import { TrainingsOperationsController } from '@api/collections/trainings/controllers/operations/trainings-operations.controller';
import { TrainingsController } from '@api/collections/trainings/controllers/trainings.controller';
import { AvatarVideoController } from '@api/collections/videos/controllers/avatar-video.controller';
import { BatchInterpolationController } from '@api/collections/videos/controllers/batch-interpolation.controller';
import { VideosCaptionsController } from '@api/collections/videos/controllers/captions/videos-captions.controller';
import { CrunVideoQuoteController } from '@api/collections/videos/controllers/crun-video-quote.controller';
import { VideosLiveSessionsController } from '@api/collections/videos/controllers/live-sessions/videos-live-sessions.controller';
import { VideosProvenanceController } from '@api/collections/videos/controllers/provenance/videos-provenance.controller';
import { VideosMergeController } from '@api/collections/videos/controllers/relationships/videos-merge.controller';
import { VideosRelationshipsController } from '@api/collections/videos/controllers/relationships/videos-relationships.controller';
import { VideosClipChainController } from '@api/collections/videos/controllers/transformations/clip-chain/videos-clip-chain.controller';
import { VideosEditsController } from '@api/collections/videos/controllers/transformations/edits/videos-edits.controller';
import { VideosEffectsController } from '@api/collections/videos/controllers/transformations/effects/videos-effects.controller';
import { VideosExtendController } from '@api/collections/videos/controllers/transformations/extend/videos-extend.controller';
import { VideosGifController } from '@api/collections/videos/controllers/transformations/gif/videos-gif.controller';
import { VideosLipSyncController } from '@api/collections/videos/controllers/transformations/lip-sync/videos-lip-sync.controller';
import { VideosReframeController } from '@api/collections/videos/controllers/transformations/reframe/videos-reframe.controller';
import { VideosResizeController } from '@api/collections/videos/controllers/transformations/resize/videos-resize.controller';
import { VideosTranslateController } from '@api/collections/videos/controllers/transformations/translate/videos-translate.controller';
import { VideosUpscaleController } from '@api/collections/videos/controllers/transformations/upscale/videos-upscale.controller';
import { VideosUpscaleQuoteController } from '@api/collections/videos/controllers/transformations/upscale/videos-upscale-quote.controller';
import { VideosUploadController } from '@api/collections/videos/controllers/upload/videos-upload.controller';
import { VideosController } from '@api/collections/videos/controllers/videos.controller';
import { VoicesController } from '@api/collections/voices/controllers/voices.controller';
import { VoicesAccountController } from '@api/collections/voices/controllers/voices-account.controller';
import { VoicesCatalogController } from '@api/collections/voices/controllers/voices-catalog.controller';
import { VoicesOperationsController } from '@api/collections/voices/controllers/voices-operations.controller';
import { CostReportingController } from '@api/endpoints/cost-reporting/cost-reporting.controller';
import { AssignedBrandsGuard } from '@api/helpers/guards/assigned-brands/assigned-brands.guard';
import { AdsGatewayController } from '@api/services/ads-gateway/ads-gateway.controller';
import { ContentEngineController } from '@api/services/content-engine/content-engine.controller';
import { ContentOptimizationController } from '@api/services/content-optimization/content-optimization.controller';
import { BlueskyController } from '@api/services/integrations/bluesky/controllers/bluesky.controller';
import { DevtoController } from '@api/services/integrations/devto/controllers/devto.controller';
import { DiscordController } from '@api/services/integrations/discord/controllers/discord.controller';
import { FacebookController } from '@api/services/integrations/facebook/controllers/facebook.controller';
import { FanvueController } from '@api/services/integrations/fanvue/controllers/fanvue.controller';
import { GhostController } from '@api/services/integrations/ghost/controllers/ghost.controller';
import { GoogleAdsController } from '@api/services/integrations/google-ads/controllers/google-ads.controller';
import { GoogleBusinessController } from '@api/services/integrations/google-business/controllers/google-business.controller';
import { GoogleSearchConsoleController } from '@api/services/integrations/google-search-console/controllers/google-search-console.controller';
import { InstagramController } from '@api/services/integrations/instagram/controllers/instagram.controller';
import { LinkedInController } from '@api/services/integrations/linkedin/controllers/linkedin.controller';
import { LinkedInAdsController } from '@api/services/integrations/linkedin-ads/controllers/linkedin-ads.controller';
import { MastodonController } from '@api/services/integrations/mastodon/controllers/mastodon.controller';
import { MediumController } from '@api/services/integrations/medium/controllers/medium.controller';
import { MetaAdsController } from '@api/services/integrations/meta-ads/controllers/meta-ads.controller';
import { PinterestController } from '@api/services/integrations/pinterest/controllers/pinterest.controller';
import { RedditController } from '@api/services/integrations/reddit/controllers/reddit.controller';
import { RestreamController } from '@api/services/integrations/restream/controllers/restream.controller';
import { ShopifyController } from '@api/services/integrations/shopify/controllers/shopify.controller';
import { SlackController } from '@api/services/integrations/slack/controllers/slack.controller';
import { SnapchatController } from '@api/services/integrations/snapchat/controllers/snapchat.controller';
import { TelegramController } from '@api/services/integrations/telegram/controllers/telegram.controller';
import { TelegramGroupConnectController } from '@api/services/integrations/telegram/controllers/telegram-group-connect.controller';
import { ThreadsController } from '@api/services/integrations/threads/controllers/threads.controller';
import { TiktokController } from '@api/services/integrations/tiktok/controllers/tiktok.controller';
import { TikTokAdsController } from '@api/services/integrations/tiktok-ads/controllers/tiktok-ads.controller';
import { TwitterController } from '@api/services/integrations/twitter/controllers/twitter.controller';
import { WordpressController } from '@api/services/integrations/wordpress/controllers/wordpress.controller';
import { XAdsController } from '@api/services/integrations/x-ads/controllers/x-ads.controller';
import { YoutubeController } from '@api/services/integrations/youtube/controllers/youtube.controller';
import { MemberRole } from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { Type } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants';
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
  [ArticlesTrafficController, 'getTraffic'],
  [ArticleDeliveriesController, 'findAll'],
  [ArticleDeliveriesController, 'create'],
  [PostsOperationsController, 'batchUpdate'],
  [PostsRetryController, 'retryPost'],
  [AgentStrategiesController, 'listReports'],
  [AgentStrategiesController, 'reportNow'],
  [BrandMemoryController, 'getMemory'],
  [BrandMemoryController, 'getInsights'],
  [CampaignsController, 'compare'],
  [CreativePatternsController, 'findAll'],
  [IngredientsRelationshipsController, 'findPosts'],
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
  [CredentialsPublishingController, 'findNextPostingSlot'],
  [CredentialsPublishingController, 'getQuotaStatus'],
  [ContextsController, 'create'],
  [ContextsController, 'findAll'],
  [ContextsController, 'findOne'],
  [ContextsController, 'update'],
  [ContextsController, 'remove'],
  [ContextsController, 'addEntry'],
  [ContextsController, 'backfillEmbeddings'],
  [ContextsController, 'removeEntry'],
  [ContextsController, 'autoCreateFromAccount'],
  [ContextsController, 'enhancePrompt'],
  [ContextsController, 'queryContext'],
  [ContextsController, 'getStats'],
  [KnowledgeSpacesController, 'create'],
  [KnowledgeSpacesController, 'inbox'],
  [KnowledgeSpacesController, 'list'],
  [KnowledgeSpacesController, 'find'],
  [KnowledgeSpacesController, 'update'],
  [KnowledgeSpacesController, 'remove'],
  [KnowledgeSpacesController, 'memberships'],
  [KnowledgeSpacesController, 'add'],
  [KnowledgeSpacesController, 'removeMembership'],
  [KnowledgeSourcesController, 'create'],
  [KnowledgeSourcesController, 'backfill'],
  [KnowledgeSourcesController, 'list'],
  [KnowledgeSourcesController, 'eligible'],
  [KnowledgeSourcesController, 'find'],
  [KnowledgeSourcesController, 'update'],
  [KnowledgeSourcesController, 'remove'],
  [KnowledgeSourcesController, 'version'],
  [KnowledgeSourcesController, 'refreshPolicy'],
  [KnowledgeSourcesController, 'refreshNow'],
  [KnowledgeSourcesController, 'retry'],
  [KnowledgeSourcesController, 'versions'],
  [KnowledgeSourcesController, 'receipt'],
  [KnowledgeSourcesController, 'processing'],
  [KnowledgeSourcesController, 'eligibility'],
  [KnowledgeSourcesController, 'verify'],
  [KnowledgeSourceUploadsController, 'upload'],
  [KnowledgeSourceGovernanceController, 'schedule'],
  [KnowledgeSourceGovernanceController, 'purge'],
  [KnowledgeSourceGovernanceController, 'legalHold'],
  [KnowledgeSourceGovernanceController, 'erase'],
  [AgentMemoriesController, 'list'],
  [AgentMemoriesController, 'listPersonal'],
  [AgentMemoriesController, 'listBrand'],
  [AgentMemoriesController, 'archivePersonal'],
  [AgentMemoriesController, 'listOrganization'],
  [AgentMemoriesController, 'create'],
  [AgentMemoriesController, 'correct'],
  [AgentMemoriesController, 'listRevisions'],
  [AgentMemoriesController, 'getRevision'],
  [AgentMemoriesController, 'archive'],
  [AgentMemoriesController, 'promote'],
  [AgentMemoriesController, 'reject'],
  [AgentMemoriesController, 'remove'],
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
  [SkillsController, 'listSkills'],
  [SkillsController, 'getSkill'],
  [SkillsController, 'createSkill'],
  [SkillsController, 'customizeSkill'],
  [SkillsController, 'updateSkill'],
  [SkillLibraryController, 'listVersions'],
  [SkillLibraryController, 'getVersion'],
  [SkillLibraryController, 'createScopedSkill'],
  [SkillLibraryController, 'forkSkill'],
  [SkillLibraryController, 'grantSkill'],
  [SkillLibraryController, 'revokeGrant'],
  [SkillLibraryController, 'publishSkill'],
  [SkillLibraryController, 'archiveSkill'],
  [SkillLibraryController, 'exportSkill'],
  [SkillLibraryController, 'rollbackSkill'],
  [SkillPackageImportController, 'importSkillPackage'],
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
];

const CONTENT_ROUTES: ReadonlyArray<[Type, string]> = [
  [ArticlesController, 'findAll'],
  [ArticlesController, 'create'],
  [ArticlesController, 'remove'],
  [ArticlesController, 'findOne'],
  [ArticlesController, 'createPreviewLink'],
  [ArticlesController, 'patch'],
  [ArticlesController, 'getVersions'],
  [ArticlesOperationsController, 'generateArticles'],
  [ArticlesOperationsController, 'reviewArticle'],
  [ArticlesTransformationsController, 'convertToThread'],
  [ArticlesTransformationsController, 'analyzeVirality'],
  [ArticlesTransformationsController, 'scoreSeo'],
  [ArticlesTransformationsController, 'createRemix'],
  [ArticlesTransformationsController, 'generatePrompt'],
  [ArticlesTransformationsController, 'generateImageFromArticle'],
  [ArticlesTransformationsController, 'generateVideoFromArticle'],
  [PostsAccountGenerationRetryController, 'retryAccountGeneration'],
  [PostsAccountGenerationRetryController, 'quoteRecovery'],
  [PostsAccountGenerationRetryController, 'recoverDraft'],
  [PostsGenerationController, 'generateSourceVariations'],
  [PostsGenerationController, 'repurposePost'],
  [PostsGenerationController, 'generateDraftText'],
  [PostsGenerationController, 'generateAccountContent'],
  [PostsGenerationController, 'expandToThread'],
  [PostsGenerationController, 'enhancePost'],
  [PostsGenerationController, 'scoreSeo'],
  [PostsGenerationController, 'generateHookVariations'],
  [PostsOperationsController, 'addThreadReply'],
  [PostsOperationsController, 'createRemixPost'],
  [PostsRemovalController, 'deletePost'],
  [PostsThreadDraftController, 'draftThread'],
  [PostsTranslationController, 'translatePost'],
  [IngredientsMovesController, 'listTargets'],
  [IngredientsMovesController, 'move'],
  [CrunImageQuoteController, 'quote'],
  [ImagesController, 'findAll'],
  [ImagesController, 'findOne'],
  [ImagesController, 'remove'],
  [ImagesOperationsController, 'create'],
  [ImagesOperationsController, 'edit'],
  [ImagesOperationsController, 'splitContactSheet'],
  [ImagesRelationshipsController, 'findChildren'],
  [ImagesReframeController, 'reframeImage'],
  [ImagesResizeController, 'resizeImage'],
  [ImagesUpscaleController, 'upscaleImage'],
  [ImagesUploadsController, 'upload'],
  [ImagesUploadsController, 'uploadNFT'],
  [ImagesUploadsController, 'generatePresignedUrl'],
  [ImagesUploadsController, 'confirmUpload'],
  [IngredientExportsController, 'export'],
  [IngredientGenerationCostController, 'findGenerationCost'],
  [IngredientPerceptionController, 'findPerception'],
  [IngredientPerceptionController, 'findModeration'],
  [IngredientsOperationsController, 'cloneIngredient'],
  [IngredientsOperationsController, 'refreshMetadata'],
  [IngredientsOperationsController, 'updateMetadata'],
  [IngredientsOperationsController, 'deleteIngredient'],
  [IngredientsOperationsController, 'bulkDelete'],
  [IngredientsRelationshipsController, 'findStack'],
  [IngredientsRelationshipsController, 'findChildren'],
  [IngredientsRelationshipsController, 'findMetadata'],
  [IngredientsRelationshipsController, 'findMadeFrom'],
  [IngredientsRelationshipsController, 'findUsedIn'],
  [IngredientsRelationshipsController, 'findVersions'],
  [IngredientsRelationshipsController, 'setActiveVersion'],
  [IngredientsRestoreController, 'bulkRestore'],
  [IngredientsTagsController, 'updateTags'],
  [IngredientsTagsController, 'bulkTag'],
  [IngredientsController, 'findAll'],
  [IngredientsController, 'getSummary'],
  [IngredientsController, 'getBatch'],
  [IngredientsController, 'update'],
  [IngredientsController, 'cancelGeneration'],
  [VoicesController, 'findAll'],
  [VoicesController, 'findClonedVoices'],
  [VoicesController, 'deleteClonedVoice'],
  [VoicesCatalogController, 'findCatalog'],
  [VoicesCatalogController, 'patchCatalogVoice'],
  [VoicesCatalogController, 'importCatalogVoices'],
  [VoicesAccountController, 'findAccountVoices'],
  [VoicesAccountController, 'importAccountVoice'],
  [VoicesAccountController, 'unlinkImportedVoice'],
  [VoicesOperationsController, 'generate'],
  [VoicesOperationsController, 'quoteSpeech'],
  [VoicesOperationsController, 'cloneVoice'],
  [AvatarVideoController, 'quoteAvatarVideo'],
  [AvatarVideoController, 'readAvatarSpeech'],
  [AvatarVideoController, 'createAvatarVideo'],
  [BatchInterpolationController, 'createBatchInterpolation'],
  [VideosCaptionsController, 'getCaptions'],
  [VideosCaptionsController, 'createVideoWithCaptions'],
  [VideosLiveSessionsController, 'openSession'],
  [VideosLiveSessionsController, 'getSession'],
  [VideosLiveSessionsController, 'terminateSession'],
  [VideosProvenanceController, 'getProvenance'],
  [VideosProvenanceController, 'getWatermarkEvaluation'],
  [VideosMergeController, 'mergeVideos'],
  [VideosClipChainController, 'createClipChain'],
  [VideosEditsController, 'trimVideo'],
  [VideosEditsController, 'addTextOverlay'],
  [VideosEffectsController, 'reverseVideo'],
  [VideosEffectsController, 'mirrorVideo'],
  [VideosEffectsController, 'repostVariant'],
  [VideosExtendController, 'extendVideo'],
  [VideosGifController, 'createGif'],
  [VideosLipSyncController, 'createLipSyncVideo'],
  [VideosReframeController, 'reframeVideo'],
  [VideosResizeController, 'resizeVideo'],
  [VideosResizeController, 'resizeToPortrait'],
  [VideosTranslateController, 'translateVideo'],
  [VideosUpscaleQuoteController, 'findUpscaleQuote'],
  [VideosUpscaleController, 'upscaleVideo'],
  [VideosUploadController, 'createUpload'],
  [VideosController, 'findAll'],
  [VideosController, 'findOne'],
  [VideosController, 'getThumbnail'],
  [VideosController, 'remove'],
  [VideosController, 'create'],
  [VideosRelationshipsController, 'findChildren'],
  [CrunVideoQuoteController, 'quote'],
  [AvatarsController, 'getHeygenVoices'],
  [AvatarsController, 'getHedraVoices'],
  [AvatarsController, 'getElevenlabsVoices'],
  [AvatarsController, 'getHedraAvatars'],
  [AvatarsController, 'findAll'],
  [CaptionsController, 'findAll'],
  [CaptionsController, 'findOne'],
  [CaptionsController, 'create'],
  [CaptionsController, 'update'],
  [CaptionsController, 'remove'],
  [GifsController, 'findAll'],
  [GifsController, 'findOne'],
  [GifsController, 'remove'],
  [MusicsController, 'findAll'],
  [MusicsController, 'findOne'],
  [MusicsController, 'patch'],
  [MusicsController, 'remove'],
  [MusicsOperationsController, 'create'],
  [MusicsUploadController, 'createUpload'],
  [PresetsController, 'findAll'],
  [PresetsController, 'create'],
  [PresetsController, 'update'],
  [PresetsController, 'remove'],
  [PromptsController, 'create'],
  [PromptsController, 'findAll'],
  [PromptsController, 'findOne'],
  [PromptsController, 'update'],
  [PromptsController, 'publishToMarketplace'],
  [PromptsOperationsController, 'voiceToSpeech'],
  [PromptsOperationsController, 'generateTweetReply'],
  [PromptsTransformationsController, 'parse'],
  [PromptsTransformationsController, 'createRemix'],
  [PromptsTransformationsController, 'enhanceExisting'],
  [FoldersController, 'findOne'],
  [FoldersController, 'create'],
  [FoldersController, 'update'],
  [FoldersController, 'remove'],
  [TagsController, 'findLibrary'],
  [TagsController, 'create'],
  [TagsController, 'remove'],
  [TrainingsController, 'findOne'],
  [TrainingsController, 'findAll'],
  [TrainingsController, 'create'],
  [TrainingsOperationsController, 'relaunchTraining'],
  [TrainingsOperationsController, 'getTrainingImages'],
  [TrainingsOperationsController, 'getTrainingSources'],
  [StudioLooksController, 'findAll'],
  [StudioLooksController, 'create'],
  [StudioLooksController, 'update'],
  [StudioLooksController, 'remove'],
  [MoodBoardsController, 'findByBrand'],
  [MoodBoardsController, 'update'],
  [HarnessProfilesController, 'findForBrand'],
  [HarnessProfilesController, 'create'],
  [HarnessProfilesController, 'proposeRules'],
  [HarnessProfilesController, 'saveRules'],
  [HarnessProfilesController, 'promoteWinners'],
  [HarnessProfilesController, 'update'],
  [HarnessProfilesController, 'listRevisions'],
  [HarnessProfilesController, 'rollback'],
  [HarnessProfilesController, 'remove'],
  [SourcePostsController, 'findAll'],
  [SourcePostsController, 'findOne'],
  [SourcePostsController, 'createDraft'],
  [SourcePostsController, 'saveAsPost'],
  [AgentPublishApprovalController, 'readPublishApproval'],
  [AgentStudioHandoffController, 'create'],
  [AgentStudioHandoffController, 'consume'],
  [AgentBrandContextController, 'getSnapshot'],
  [WorkflowBatchController, 'startBatchExecution'],
  [WorkflowBuilderController, 'getNodeRegistry'],
  [WorkflowBuilderController, 'getNodeDefinition'],
  [WorkflowBuilderController, 'validateNodeConnection'],
  [WorkflowBuilderController, 'generateWorkflow'],
  [WorkflowBuilderController, 'importWorkflow'],
  [WorkflowBuilderController, 'getWorkflowInterface'],
  [WorkflowBuilderController, 'validateWorkflowReference'],
  [WorkflowBuilderController, 'validateWorkflow'],
  [WorkflowCrudController, 'create'],
  [WorkflowCrudController, 'findAll'],
  [WorkflowCrudController, 'exportComfyUI'],
  [WorkflowCrudController, 'findOne'],
  [WorkflowCrudController, 'update'],
  [WorkflowCrudController, 'remove'],
  [WorkflowExecutionController, 'execute'],
  [WorkflowExecutionController, 'executePartial'],
  [WorkflowExecutionController, 'resumeExecution'],
  [WorkflowExecutionController, 'getCreditsEstimate'],
  [WorkflowExecutionController, 'getCreditsEstimateForInputs'],
  [WorkflowExecutionController, 'getVariationsQuote'],
  [WorkflowExecutionController, 'getRunVariations'],
  [WorkflowExecutionController, 'getExecutionLogs'],
  [WorkflowExecutionController, 'submitApproval'],
  [WorkflowExecutionController, 'patchNodes'],
  [WorkflowMarketplaceController, 'getMostUsed'],
  [WorkflowWebhookManagementController, 'generateWebhook'],
  [WorkflowWebhookManagementController, 'patchWebhook'],
  [WorkflowWebhookManagementController, 'deleteWebhook'],
  [WorkflowWebhookManagementController, 'getWebhookInfo'],
  [WorkflowExecutionsController, 'findAll'],
  [WorkflowExecutionsController, 'findAdminFailures'],
  [WorkflowExecutionsController, 'resolveAdminFailure'],
  [WorkflowExecutionsController, 'getExecutionStats'],
  [WorkflowExecutionsController, 'getBatchResults'],
  [WorkflowExecutionsController, 'findOne'],
  [WorkflowExecutionsController, 'create'],
  [WorkflowExecutionsController, 'update'],
  [WorkflowExecutionOutputsController, 'getOutputs'],
  [AgentWorkflowsController, 'createWorkflow'],
  [AgentWorkflowsController, 'getWorkflow'],
  [AgentWorkflowsController, 'applyEvent'],
  [AgentCampaignsController, 'createFromTemplate'],
  [AgentCampaignsController, 'patch'],
  [AgentCampaignsController, 'getCampaignStatus'],
  [BrandContentAgentsController, 'list'],
  [BrandContentAgentsController, 'updateDailyVideoPlan'],
  [BrandContentAgentsController, 'pause'],
  [BotsController, 'getLivestreamSession'],
  [BotsController, 'patchLivestreamSession'],
  [BotsController, 'updateLivestreamOverride'],
  [BotsController, 'ingestLivestreamTranscript'],
  [BotsController, 'ingestRestreamChat'],
  [BotsController, 'sendLivestreamMessageNow'],
  [BrandedGenerationFeedbackController, 'summary'],
  [BrandedGenerationFeedbackController, 'get'],
  [BrandedGenerationFeedbackController, 'rate'],
  [BrandedGenerationFeedbackController, 'withdraw'],
  [BrandedGenerationReceiptsController, 'list'],
  [BrandedGenerationReceiptsController, 'identityPreview'],
  [BrandedGenerationReceiptsController, 'get'],
  [BrandedGenerationReceiptsController, 'history'],
  [BrandedGenerationReceiptsController, 'getRevision'],
  [BrandedGenerationReceiptsController, 'readPrompt'],
  [BrandInterviewController, 'start'],
  [BrandInterviewController, 'getActiveForBrand'],
  [BrandInterviewController, 'getCompleteness'],
  [BrandInterviewController, 'getById'],
  [BrandInterviewController, 'submitAnswer'],
  [BrandInterviewController, 'skipField'],
  [BrandInterviewController, 'complete'],
  [BrandInterviewController, 'abandon'],
  [BrandFontAssetsController, 'list'],
  [BrandFontAssetsController, 'file'],
  [BrandFontAssetsController, 'upload'],
  [BrandFontAssetsController, 'remove'],
  [BrandKitEditsController, 'visualIdentity'],
  [BrandKitEditsController, 'identity'],
  [BrandKitEditsController, 'approvalDraft'],
  [BrandKitEditsController, 'approve'],
  [BrandKitEditsController, 'rules'],
  [BrandKitEditsController, 'writingVoice'],
  [BrandKitEditsController, 'strategy'],
  [BrandKitController, 'kit'],
  [BrandKitController, 'defaultReferences'],
  [BrandKitController, 'exportKit'],
  [BrandKitController, 'downloadLogo'],
  [BrandKitController, 'importKit'],
  [BrandKitController, 'logoColorCandidates'],
  [BrandKitController, 'fillPlatformImagesFromMaster'],
  [BrandLutController, 'upload'],
  [BrandLutController, 'remove'],
  [BrandOsRevisionsController, 'list'],
  [BrandOsRevisionsController, 'get'],
  [BrandOsRevisionsController, 'create'],
  [BrandOsRevisionsController, 'update'],
  [BrandOsRevisionsController, 'approve'],
  [BrandOsScanController, 'start'],
  [BrandOsScanController, 'get'],
  [BrandReachController, 'findBrandReach'],
  [BrandSettingsController, 'update'],
  [BrandSettingsController, 'remove'],
  [BrandsAgentConfigController, 'updateAgentConfig'],
  [BrandsAgentConfigController, 'crawlBrandKitWebsite'],
  [BrandsAgentConfigController, 'applyBrandKitDraft'],
  [BrandsAgentConfigController, 'createManualBrandKitDraft'],
  [BrandsAgentConfigController, 'claimBrandOsPreview'],
  [BrandsAgentConfigController, 'readClaimedBrandOsPreview'],
  [BrandsAgentConfigController, 'importBrandKitAssets'],
  [BrandsAgentConfigController, 'generateBrandVoice'],
  [BrandsAgentConfigController, 'updateEnabledSkills'],
  [ClipperProjectGenerationController, 'generateClips'],
  [ClipperProjectGenerationController, 'retryFailedClips'],
  [ClipperProjectGenerationController, 'getHookClipApproval'],
  [ClipperProjectGenerationController, 'submitHookClipDecision'],
  [ClipperProjectHandoffsController, 'createEditorHandoff'],
  [ClipperProjectHandoffsController, 'createPublishHandoff'],
  [ClipperProjectHandoffsController, 'retryLibraryLink'],
  [ClipperProjectHighlightsController, 'getHighlights'],
  [ClipperProjectHighlightsController, 'rewriteHighlight'],
  [ClipperProjectIngestionController, 'createDraft'],
  [ClipperProjectIngestionController, 'saveDraft'],
  [ClipperProjectIngestionController, 'createFromIngredient'],
  [ClipperProjectIngestionController, 'createFromYoutube'],
  [ClipperProjectIngestionController, 'prepareUpload'],
  [ClipperProjectIngestionController, 'finalizeUpload'],
  [ClipperProjectIngestionController, 'retrySource'],
  [ClipperProjectIngestionController, 'analyzeYoutube'],
  [ClipperProjectPublicToolController, 'claim'],
  [ClipperProjectReferenceFramesController, 'selectReferenceFrame'],
  [ClipperProjectsController, 'create'],
  [ClipperProjectsController, 'findAll'],
  [ClipperProjectsController, 'findOne'],
  [ClipperProjectsController, 'update'],
  [ClipperResultsController, 'create'],
  [ClipperResultsController, 'findAll'],
  [ClipperResultsController, 'findOne'],
  [ClipperResultsController, 'update'],
  [CreatorsController, 'findAll'],
  [CreatorsController, 'findOne'],
  [CreatorsController, 'create'],
  [CreatorsController, 'importCreators'],
  [CreatorsController, 'analyze'],
  [CreatorsController, 'rescrape'],
  [CreatorsController, 'remove'],
  [GenerateController, 'generate'],
  [PatternsController, 'findAll'],
  [PatternsController, 'findOne'],
  [PatternsController, 'remove'],
  [PlaybooksController, 'findAll'],
  [PlaybooksController, 'findOne'],
  [PlaybooksController, 'create'],
  [PlaybooksController, 'update'],
  [PlaybooksController, 'buildInsights'],
  [PlaybooksController, 'remove'],
  [BrandRemixGenerationController, 'quote'],
  [BrandRemixGenerationController, 'execute'],
  [ContentRunsController, 'attachSceneSource'],
  [ContentRunsController, 'quoteScenes'],
  [ContentRunsController, 'executeScenes'],
  [ContentRunsController, 'cancelScenes'],
  [ContentRunsController, 'resumeScenes'],
  [ContentRunsController, 'listBrandRuns'],
  [ContentRunsController, 'listBrandRemixRuns'],
  [ContentRunsController, 'createBriefRun'],
  [ContentRunsController, 'createBrandRemixRun'],
  [ContentRunsController, 'getRun'],
  [ContentRunsController, 'getBrandRemixRun'],
  [ContentRunsController, 'reviseBrandRemixRun'],
  [ContentRunsController, 'startBrandRemixRun'],
  [ContentRunsController, 'submitBrandRemixRunForReview'],
  [ContentRunsController, 'preparePausedMetaCampaignDraft'],
  [ContentRunsController, 'analyzeRunRecommendations'],
  [ContentRunsController, 'createRemixPack'],
  [StoryboardAssetBibleController, 'quoteAssets'],
  [StoryboardAssetBibleController, 'startAssets'],
  [StoryboardAssetBibleController, 'reconcileAssets'],
  [StoryboardReverseController, 'reversePlan'],
  [StoryboardRunsController, 'create'],
  [StoryboardRunsController, 'list'],
  [StoryboardRunsController, 'get'],
  [StoryboardRunsController, 'replaceCharacter'],
  [StoryboardRunsController, 'characterReplacements'],
  [StoryboardRunsController, 'characterReplacementStatus'],
  [StoryboardRunsController, 'quoteStills'],
  [StoryboardRunsController, 'generateStills'],
  [StoryboardRunsController, 'reconcileStills'],
  [StoryboardRunsController, 'estimateLongForm'],
  [StoryboardRunsController, 'translateLongForm'],
  [StoryboardRunsController, 'createSlideshowPost'],
  [StoryboardRunsController, 'quoteARoll'],
  [StoryboardRunsController, 'renderARoll'],
  [StoryboardRunsController, 'reconcileARoll'],
  [StoryboardRunsController, 'quoteAnimatic'],
  [StoryboardRunsController, 'renderAnimatic'],
  [StoryboardRunsController, 'assembleLongForm'],
  [StoryboardRunsController, 'assembleAnimatic'],
  [StoryboardRunsController, 'getCapabilities'],
  [StoryboardRunsController, 'updatePlan'],
  [StoryboardRunsController, 'resetPlan'],
  [StoryboardRunsController, 'draftPlan'],
  [StoryboardRunsController, 'approvePlan'],
  [StoryboardRunsController, 'updateSource'],
  [StoryboardShotRendersController, 'quoteRenders'],
  [StoryboardShotRendersController, 'startRenders'],
  [StoryboardShotRendersController, 'reconcileRenders'],
  [RetryCreditBackController, 'preview'],
  [DashboardLayoutsController, 'findForPage'],
  [DashboardLayoutsController, 'upsert'],
  [DashboardLayoutsController, 'remove'],
  [EditorProjectsController, 'create'],
  [EditorProjectsController, 'findAll'],
  [EditorProjectsController, 'findOne'],
  [EditorProjectsController, 'update'],
  [EditorProjectsController, 'duplicate'],
  [EditorProjectsController, 'remove'],
  [EditorProjectsController, 'render'],
  [EditorProjectsController, 'cancelRender'],
  [EngagementRulesController, 'findAll'],
  [EngagementRulesController, 'create'],
  [EngagementRulesController, 'findOne'],
  [EngagementRulesController, 'update'],
  [EngagementRulesController, 'remove'],
  [ImportedSourceMediaController, 'start'],
  [ImportedSourceMediaController, 'observe'],
  [ImportedSourceMediaController, 'retry'],
  [ImportedSourcesController, 'save'],
  [ImportedSourcesController, 'list'],
  [ImportedSourcesController, 'get'],
  [ImportedSourcesController, 'recapture'],
  [LibraryAutoSortController, 'suggest'],
  [LibraryAutoSortController, 'apply'],
  [LibraryAutoSortController, 'undo'],
  [LinksController, 'create'],
  [LinksController, 'patch'],
  [LinksController, 'remove'],
  [ListeningTopicsController, 'findAll'],
  [ListeningTopicsController, 'create'],
  [ListeningTopicsController, 'findOne'],
  [ListeningTopicsController, 'collect'],
  [ListeningTopicsController, 'analyze'],
  [ListeningTopicsController, 'reviewTheme'],
  [ListeningTopicsController, 'listThemeOutcomes'],
  [ListeningTopicsController, 'update'],
  [ListeningTopicsController, 'remove'],
  [ListeningTopicsController, 'listEvidence'],
  [ListeningTopicsController, 'listThemes'],
  [ListeningTopicsController, 'listSignals'],
  [AvatarTwinsController, 'start'],
  [BrandsSetupController, 'scrapeBrand'],
  [BrandsSetupController, 'addReferenceImages'],
  [BrandsController, 'patch'],
  [BrandsController, 'previewRelocation'],
  [BrandsController, 'findOneBySlug'],
  [BrandsController, 'findOne'],
  [BrandsController, 'remove'],
  [RemotionCompositionsController, 'render'],
  [RemotionCompositionsController, 'status'],
  [RemotionCompositionsController, 'cancel'],
  [RemotionCompositionsController, 'retry'],
  [McpApprovalsController, 'create'],
  [OrganizationsSettingsController, 'getFleetCapabilities'],
  [OutreachCampaignTargetsController, 'addTargets'],
  [OutreachCampaignTargetsController, 'getTargets'],
  [OutreachCampaignTargetsController, 'discoverTargets'],
  [OutreachCampaignTargetsController, 'previewReply'],
  [SchedulesController, 'validateChannelTargetSettings'],
  [SchedulesController, 'releaseSpacing'],
  [SchedulesController, 'readSpacing'],
  [SchedulesController, 'updateSpacing'],
  [SchedulesController, 'getOptimalTime'],
  [SubscriptionsController, 'getCreditsBreakdown'],
  [OnboardingController, 'scanBrand'],
  [OnboardingController, 'readDrafts'],
  [OnboardingController, 'generateDrafts'],
  [OnboardingController, 'retryDraftMedia'],
  [OnboardingController, 'rewriteDraft'],
  [AgentThreadRuntimeController, 'getWorkObjects'],
  [AgentThreadRuntimeController, 'actOnWorkObject'],
  [AgentThreadRuntimeController, 'respondToUiAction'],
  [BotAccountLinksController, 'connectXAccount'],
  [BrandOsExportController, 'state'],
  [BrandOsExportController, 'download'],
  [BrandOsExportController, 'publish'],
  [BrandOsExportController, 'revoke'],
  [ArgilController, 'getAvatars'],
  [ArgilController, 'getVoices'],
  [HedraController, 'getJobStatus'],
  [HeyGenController, 'getVoices'],
  [HeyGenController, 'getSpeechVoices'],
  [HeyGenController, 'getAvatarPage'],
  [OpusProController, 'getTemplates'],
  [OpusProController, 'generateVideo'],
  [MediaDeliveryController, 'original'],
  [MediaDeliveryController, 'downloadOriginal'],
  [MediaDeliveryController, 'preparePublic'],
  [SkillDownloadController, 'installSkill'],
  [SkillDownloadController, 'rollbackSkill'],
  [SpeechController, 'transcribeAudio'],
  [SpeechController, 'transcribeUrl'],
  [PublishingSetupController, 'getChecklist'],
  [PublishingSetupController, 'getDiagnostics'],
  [OrganizationsLogoController, 'generateLogo'],
  [BrandRelocationsController, 'getRelocation'],
  [ResearchScansController, 'list'],
  [AdsResearchController, 'discover'],
  [AdsResearchController, 'searchAds'],
  [AdsResearchController, 'listWatchlistReadiness'],
  [AdsResearchController, 'pollWatchedAdvertiser'],
  [AdsResearchController, 'listIndustries'],
  [AdsResearchController, 'listAds'],
  [AdsResearchController, 'getAdDetail'],
  [AdsResearchController, 'generateAdPack'],
  [AdsResearchController, 'createRemixWorkflow'],
  [AdsResearchController, 'importPublicAd'],
  [AdsResearchController, 'prepareCampaignForReview'],
  [RouterController, 'selectModel'],
  [RouterController, 'estimateGenerationCredits'],
  [MarketplacePurchaseController, 'payWithCredits'],
  [MonitoredAccountsController, 'findOne'],
  [MonitoredAccountsController, 'validateTwitterUsername'],
  [NewsDraftsController, 'draftPost'],
  [NewsDraftsController, 'draftArticle'],
  [NewsDraftsController, 'draftImage'],
  [NewsRadarController, 'getNewsRadar'],
  [NewsletterSendsController, 'create'],
  [NewsletterSendsController, 'preview'],
  [NewsletterSendsController, 'sendTest'],
  [NewsletterSendsController, 'list'],
  [NewsletterSendsController, 'control'],
  [NewsletterSettingsController, 'get'],
  [NewsletterSettingsController, 'update'],
  [NewsletterSettingsController, 'getUsage'],
  [OptimizersController, 'analyzeContent'],
  [OptimizersController, 'optimizeContent'],
  [OptimizersController, 'suggestHashtags'],
  [OptimizersController, 'generateVariants'],
  [OptimizersController, 'generatePrompts'],
  [OptimizersController, 'getBestPostingTimes'],
  [OptimizersController, 'getOptimizationHistory'],
  [BreakoutResponsesController, 'list'],
  [BreakoutResponsesController, 'detail'],
  [ProfilesController, 'create'],
  [ProfilesController, 'findAll'],
  [ProfilesController, 'findOne'],
  [ProfilesController, 'update'],
  [ProfilesController, 'remove'],
  [ProfilesController, 'applyProfile'],
  [ProfilesController, 'analyzeTone'],
  [ProfilesController, 'generateFromExamples'],
  [PublishApprovalsController, 'create'],
  [ReplyBotConfigsController, 'ensureAuthorResponder'],
  [ReplyBotConfigsController, 'getAuthorReplyInbox'],
  [ReplyBotConfigsController, 'draftAuthorReply'],
  [ReplyBotConfigsController, 'sendAuthorReply'],
  [ReplyBotConfigsController, 'schedulePostWatch'],
  [ReplyBotConfigsController, 'discoverReplyTargets'],
  [ReplyBotConfigsController, 'addReplyTarget'],
  [ReplyBotConfigsController, 'listReplyTargets'],
  [ReplyBotConfigsController, 'removeReplyTarget'],
  [ReplyBotConfigsController, 'testReplyGeneration'],
  [ReplyBotConfigsController, 'triggerPolling'],
  [ReplyBotConfigsController, 'findOne'],
  [ReviewInboxController, 'list'],
  [ReviewInboxController, 'listHistory'],
  [ReviewInboxController, 'getBatch'],
  [ReviewInboxController, 'decide'],
  [ReviewInboxController, 'decideMany'],
  [RssSourcesController, 'findAll'],
  [RssSourcesController, 'create'],
  [RssSourcesController, 'findOne'],
  [RssSourcesController, 'update'],
  [RssSourcesController, 'remove'],
  [RssSourcesController, 'poll'],
  [ScheduledConversationsController, 'findAll'],
  [ScheduledConversationsController, 'findOne'],
  [ScheduledConversationsController, 'create'],
  [ScheduledConversationsController, 'update'],
  [ScheduledConversationsController, 'remove'],
  [ScheduledConversationsController, 'runNow'],
  [SocialInboxSyncController, 'syncYoutubeComments'],
  [SocialInboxSyncController, 'syncFacebookComments'],
  [SocialInboxSyncController, 'syncThreadsReplies'],
  [SocialInboxSyncController, 'syncInstagramComments'],
  [SocialInboxSyncController, 'syncInstagramDms'],
  [SocialInboxSyncController, 'syncXComments'],
  [SocialInboxSyncController, 'syncXDms'],
  [SocialInboxSyncController, 'syncLinkedInComments'],
  [SocialInboxSyncController, 'syncLinkedInDms'],
  [SocialInboxController, 'listConversations'],
  [SocialInboxController, 'countUnreadConversations'],
  [SocialInboxController, 'markAllConversationsRead'],
  [SocialInboxController, 'getConversation'],
  [SocialInboxController, 'listMessages'],
  [SocialInboxController, 'markConversationRead'],
  [SocialInboxController, 'suggestedReply'],
  [SocialInboxController, 'createDraft'],
  [SocialInboxController, 'updateDraft'],
  [SocialInboxController, 'postReply'],
  [SocialInboxController, 'sendDm'],
  [SocialInboxController, 'updateConversation'],
  [SocialSourcesController, 'getFeed'],
  [SocialSourcesController, 'validate'],
  [SocialSourcesController, 'importPost'],
  [SocialSourcesController, 'syncBrand'],
  [SocialSourcesController, 'findAll'],
  [SocialSourcesController, 'create'],
  [SocialSourcesController, 'findOne'],
  [SocialSourcesController, 'update'],
  [SocialSourcesController, 'remove'],
  [SocialSourcesController, 'scheduleHistoryImport'],
  [SocialSourcesController, 'syncOne'],
  [StudioGenerateDraftsController, 'findCurrent'],
  [StudioGenerateDraftsController, 'upsertCurrent'],
  [TaskCommentsController, 'findAll'],
  [TaskCommentsController, 'create'],
  [TaskCommentsController, 'remove'],
  [IngredientReviewRequestsController, 'list'],
  [IngredientReviewRequestsController, 'candidates'],
  [IngredientReviewRequestsController, 'create'],
  [TasksPlanningController, 'openPlanThread'],
  [TasksPlanningController, 'createChildren'],
  [TasksController, 'create'],
  [TasksController, 'findOne'],
  [TasksController, 'patch'],
  [TasksController, 'findByIdentifier'],
  [TasksController, 'findChildren'],
  [TasksController, 'setOutputKept'],
  [TasksController, 'trashOutput'],
  [TasksController, 'checkout'],
  [TasksController, 'release'],
  [WorkspaceInboxReadController, 'list'],
  [WorkspaceInboxReadController, 'read'],
  [WorkspaceInboxReadController, 'readAll'],
  [TemplatesController, 'create'],
  [TemplatesController, 'findAll'],
  [TemplatesController, 'findOne'],
  [TemplatesController, 'update'],
  [TemplatesController, 'remove'],
  [TemplatesController, 'useTemplate'],
  [TemplatesController, 'suggestTemplates'],
  [ProjectsController, 'create'],
  [ProjectsController, 'patch'],
  [TurboProjectsController, 'findAll'],
  [TurboProjectsController, 'create'],
  [TurboProjectsController, 'findOne'],
  [TurboProjectsController, 'update'],
  [TurboProjectsController, 'remove'],
  [TurboProjectsController, 'addItems'],
  [TurboProjectsController, 'updateItem'],
  [TurboProjectsController, 'removeItem'],
  [TurboProjectsController, 'generateIdeas'],
  [TurboProjectsController, 'quote'],
  [TurboProjectsController, 'start'],
  [TurboProjectsController, 'retryItem'],
  [TurboProjectsController, 'review'],
  [TurboProjectsController, 'schedule'],
  [VisualProjectsController, 'catalog'],
  [VisualProjectsController, 'quote'],
  [VisualProjectsController, 'list'],
  [VisualProjectsController, 'create'],
  [VisualProjectsController, 'get'],
  [VisualProjectsController, 'revise'],
  [VisualProjectsController, 'export'],
  [VisualProjectsController, 'cancel'],
  [VisualProjectsController, 'retry'],
  [VisualProjectsController, 'source'],
  [VotesController, 'create'],
  [VotesController, 'remove'],
  [AiActionsController, 'execute'],
  [HookRemixController, 'createHookRemix'],
  [HookRemixController, 'createBatchHookRemix'],
  [HookRemixController, 'getJob'],
  [MarketplaceInstallController, 'install'],
  [AdsGatewayWriteController, 'createCampaign'],
  [AdsGatewayWriteController, 'updateCampaign'],
  [AdsGatewayWriteController, 'createAdSet'],
  [AdsGatewayWriteController, 'createAd'],
  [AdsGatewayWriteController, 'updateAdSet'],
  [AdsGatewayWriteController, 'updateAd'],
  [AdsGatewayWriteController, 'getMetaDraftDefaults'],
  [AdsGatewayWriteController, 'createMetaDraft'],
  [ContentGatewayController, 'routeSignal'],
  [ContentGatewayController, 'executeSkill'],
  [ExpertPathController, 'getStatus'],
  [ExpertPathController, 'regeneratePositioning'],
  [ExpertPathController, 'generateFirstSystem'],
  [ExpertPathController, 'getFirstSystem'],
  [ExpertPathController, 'reviewFirstSystemItem'],
  [GenerationHarnessController, 'get'],
  [GenerationHarnessController, 'set'],
  [SyncController, 'getStatus'],
  [SyncController, 'pushWorkflow'],
  [SyncController, 'pullWorkflow'],
  [TurboContentController, 'createTurboRun'],
  [TurboRunController, 'createTurboRun'],
  [TurboRunController, 'createManualReviewTurboRun'],
  [TurboRunController, 'getTurboRuns'],
  [TurboRunController, 'getTurboRun'],
  [TurboRunController, 'processTurboRun'],
  [TurboRunController, 'createRewriteJob'],
  [TurboRunController, 'getActiveRewriteJob'],
  [TurboRunController, 'getRewriteJob'],
  [TurboRunController, 'cancelRewriteJob'],
  [TurboRunController, 'itemAction'],
  [TurboRunController, 'assignItem'],
  [TurboRunController, 'unassignItem'],
  [TurboRunController, 'patch'],
  [PresignedUploadController, 'generatePresignedUrl'],
  [PresignedUploadController, 'confirmUpload'],
  [VideoRecipesController, 'resolveRouting'],
  [TrendsController, 'getTrends'],
  [TrendsController, 'getTrendIdeas'],
  [TrendsController, 'refreshTrends'],
  [TrendsController, 'getPreferences'],
  [TrendsController, 'savePreferences'],
  [TrendsController, 'analyzeTrends'],
  [TrendsController, 'getTrendSources'],
  [TrendsController, 'getTrendById'],
  [TrendsDiscoveryController, 'getTrendsDiscovery'],
  [TrendsDiscoveryController, 'getTrendContent'],
  [TrendsDiscoveryController, 'getReferenceCorpus'],
  [TrendsDiscoveryController, 'getPromptReferencePacks'],
  [TrendsDiscoveryController, 'getTopReferenceAccounts'],
  [TrendsDiscoveryController, 'getCorpusFreshnessHealth'],
  [TrendsAnalyticsController, 'getViralVideos'],
  [TrendsAnalyticsController, 'getVideoPlayback'],
  [TrendsAnalyticsController, 'getReferencePlayback'],
  [TrendsAnalyticsController, 'getSourcePostPlayback'],
  [TrendsAnalyticsController, 'getVideoCover'],
  [TrendsAnalyticsController, 'getReferenceCover'],
  [TrendsAnalyticsController, 'getSourcePostCover'],
  [TrendsAnalyticsController, 'getViralLeaderboard'],
  [TrendsAnalyticsController, 'getTrendingHashtags'],
  [TrendsAnalyticsController, 'getTrendingSounds'],
  [CredentialsController, 'findAll'],
  [CredentialsController, 'findOne'],
  [CredentialsController, 'refreshCredentialToken'],
  [CredentialsController, 'findAllInstagramPages'],
  [CredentialsController, 'update'],
  [CredentialsController, 'remove'],
  [CredentialsController, 'createCredentialTag'],
  [CredentialSettingsController, 'previewDisconnect'],
  [CredentialSettingsController, 'disconnect'],
  [BlueskyController, 'clientMetadata'],
  [BlueskyController, 'connect'],
  [BlueskyController, 'verify'],
  [DiscordController, 'connect'],
  [DiscordController, 'verify'],
  [FacebookController, 'connect'],
  [FacebookController, 'verify'],
  [FacebookController, 'listPendingPages'],
  [FacebookController, 'selectPages'],
  [FanvueController, 'connect'],
  [FanvueController, 'verify'],
  [GhostController, 'connect'],
  [GhostController, 'createPost'],
  [GoogleBusinessController, 'getConnectReadiness'],
  [GoogleBusinessController, 'connect'],
  [GoogleBusinessController, 'verify'],
  [GoogleBusinessController, 'listLocations'],
  [GoogleBusinessController, 'selectLocations'],
  [GoogleSearchConsoleController, 'getConnectReadiness'],
  [GoogleSearchConsoleController, 'connect'],
  [GoogleSearchConsoleController, 'verify'],
  [GoogleSearchConsoleController, 'listProperties'],
  [GoogleSearchConsoleController, 'selectProperty'],
  [GoogleSearchConsoleController, 'listSites'],
  [GoogleAdsController, 'connect'],
  [GoogleAdsController, 'verify'],
  [GoogleAdsController, 'listAccounts'],
  [GoogleAdsController, 'selectAccount'],
  [GoogleAdsController, 'listCustomers'],
  [GoogleAdsController, 'listCampaigns'],
  [InstagramController, 'connect'],
  [InstagramController, 'verify'],
  [InstagramController, 'selectAccount'],
  [InstagramController, 'refreshAuthorizedSignals'],
  [InstagramController, 'getTrends'],
  [LinkedInController, 'connect'],
  [LinkedInController, 'verify'],
  [LinkedInController, 'refreshAuthorizedSignals'],
  [LinkedInAdsController, 'connect'],
  [LinkedInAdsController, 'verify'],
  [MastodonController, 'connect'],
  [MastodonController, 'verify'],
  [MediumController, 'connect'],
  [MediumController, 'verify'],
  [MetaAdsController, 'getAdAccounts'],
  [MetaAdsController, 'listCampaigns'],
  [MetaAdsController, 'getAdCreatives'],
  [MetaAdsController, 'createCampaign'],
  [MetaAdsController, 'updateCampaign'],
  [MetaAdsController, 'createAdSet'],
  [MetaAdsController, 'updateAdSet'],
  [MetaAdsController, 'createAd'],
  [MetaAdsController, 'pauseAd'],
  [MetaAdsController, 'deleteAd'],
  [MetaAdsController, 'uploadAdImage'],
  [MetaAdsController, 'uploadAdVideo'],
  [PinterestController, 'connect'],
  [PinterestController, 'verify'],
  [RedditController, 'connect'],
  [RedditController, 'verify'],
  [RestreamController, 'connect'],
  [RestreamController, 'verify'],
  [ShopifyController, 'connect'],
  [ShopifyController, 'verify'],
  [ShopifyController, 'createProduct'],
  [SlackController, 'connect'],
  [SlackController, 'verify'],
  [SlackController, 'channels'],
  [SnapchatController, 'connect'],
  [SnapchatController, 'verify'],
  [TelegramController, 'verify'],
  [ThreadsController, 'getConnectReadiness'],
  [ThreadsController, 'connect'],
  [ThreadsController, 'verify'],
  [ThreadsController, 'getTrends'],
  [TiktokController, 'connect'],
  [TiktokController, 'verify'],
  [TiktokController, 'refreshAuthorizedSignals'],
  [TiktokController, 'getTrends'],
  [TikTokAdsController, 'connect'],
  [TikTokAdsController, 'verify'],
  [TwitterController, 'connect'],
  [TwitterController, 'verify'],
  [TwitterController, 'refreshAuthorizedSignals'],
  [TwitterController, 'getTrends'],
  [WordpressController, 'connect'],
  [WordpressController, 'verify'],
  [WordpressController, 'createPost'],
  [XAdsController, 'connect'],
  [XAdsController, 'verify'],
  [YoutubeController, 'connect'],
  [YoutubeController, 'verify'],
  [YoutubeController, 'refreshAuthorizedSignals'],
  [YoutubeController, 'playlists'],
  [YoutubeController, 'getTrends'],
  [YoutubeController, 'getVideoMetadata'],
  [DevtoController, 'connect'],
  [TelegramGroupConnectController, 'connect'],
  [CharacterImageInspectionController, 'inspect'],
  [LibraryElementsController, 'findAll'],
  [LibraryElementsController, 'findOne'],
  [LibraryElementsController, 'create'],
  [LibraryElementsController, 'update'],
  [LibraryElementsController, 'remove'],
  [PersonaGrantsController, 'listGrantableOrganizations'],
  [PersonaGrantsController, 'listGrants'],
  [PersonaGrantsController, 'grant'],
  [PersonaGrantsController, 'revokeGrant'],
  [PersonaReferencesController, 'findReferenceUsage'],
  [PersonaReferencesController, 'list'],
  [PersonaReferencesController, 'add'],
  [PersonaReferencesController, 'reorder'],
  [PersonaReferencesController, 'remove'],
  [PersonasController, 'findAll'],
  [PersonasController, 'getMentions'],
  [PersonasController, 'composeSheetPrompt'],
  [PersonasController, 'createFromSheet'],
  [PersonasController, 'create'],
  [PersonasController, 'updateAvailability'],
  [PersonasController, 'moveOwnership'],
  [PersonasController, 'remove'],
  [PersonasController, 'patch'],
];

describe('content routes', () => {
  const enter = async (
    controller: Type,
    method: string,
    brands: { id: string }[],
  ) => {
    vi.mocked(prisma.member.findFirst).mockResolvedValueOnce({
      brands,
      role: { key: MemberRole.USER },
    } as never);
    const handler = controller.prototype[method];
    expect(handler).toBeTypeOf('function');
    const request: { params: object; user: Record<string, unknown> } = {
      params: {},
      user: { brandId: 'b-2', organizationId: 'org-1', userId: 'user-1' },
    };
    await guard.canActivate(
      new ExecutionContextHost([request, {}], controller, handler),
    );
    return request.user;
  };

  it.each(
    CONTENT_ROUTES.map(
      ([controller, method]) => [controller.name, method, controller] as const,
    ),
  )('%s.%s is held to assigned brands', async (_name, method, controller) => {
    const limited = await enter(controller, method, [{ id: 'b-1' }]);
    expect(limited).toMatchObject({ allowedBrandIds: ['b-1'], brandId: 'b-1' });

    await expect(enter(controller, method, [])).rejects.toThrow(
      'No brand is assigned to you',
    );
  });
});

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

describe('account and setup routes', () => {
  it.each(
    (
      [
        [AuthBootstrapController],
        [UsersController],
        [UsersRelationshipsController],
        [UsersNotificationInboxController],
        [UsersNotificationPreferencesController],
        [MembersController],
        [InvitationsController],
        [OrganizationsController],
        [OrganizationsMembersController],
        [OrganizationsOperationsController],
        [OrganizationsSettingsController],
        [BrandsController],
        [BrandsSetupController],
        [OnboardingController],
      ] satisfies [Type][]
    ).map(([controller]) => [controller.name, controller] as const),
  )(
    '%s stays open to a member with no brand outside the content routes',
    async (_name, controller) => {
      const handlers = Object.getOwnPropertyNames(controller.prototype)
        .filter(
          (method) =>
            !CONTENT_ROUTES.some(
              ([limited, name]) => limited === controller && name === method,
            ),
        )
        .map((method) => Reflect.get(controller.prototype, method))
        .filter((handler) => Reflect.hasMetadata(METHOD_METADATA, handler));
      expect(handlers).not.toHaveLength(0);
      for (const handler of handlers) {
        const user = { organizationId: 'org-1', userId: 'user-1' };
        await expect(
          guard.canActivate(
            new ExecutionContextHost(
              [{ params: {}, user }, {}],
              controller,
              handler,
            ),
          ),
        ).resolves.toBe(true);
      }
    },
  );
});
