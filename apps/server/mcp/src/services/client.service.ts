import type { ContentCampaignMcpInput } from '@genfeedai/contracts/api-types/contracts/content-campaign.contract';
import { storyboardCharacterReplacementSchema } from '@genfeedai/contracts/api-types/contracts/storyboard-character-replace.contract';
import { storyboardRunCapabilitiesSchema } from '@genfeedai/contracts/api-types/contracts/storyboard-run-capabilities.contract';
import type {
  AgentToolResult,
  AgentUntrustedContentGateResult,
  IArticleDeliveryRequest,
  IPublishingProviderReadiness,
  IReleaseGroup,
  OrganizationOption,
  OrganizationOptionBrand,
} from '@genfeedai/contracts/interfaces';
import type {
  ArticleDraftInput,
  ArticlePreviewLink,
  ArticleUpdateInput,
} from '@genfeedai/contracts/interfaces/content/article-publishing.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { ConfigService } from '@mcp/config/config.service';
import { AdsClient } from '@mcp/services/client/ads.client';
import { AgentClient } from '@mcp/services/client/agent.client';
import { AnalyticsClient } from '@mcp/services/client/analytics.client';
import { BaseApiClient } from '@mcp/services/client/base-api-client';
import { BrandKitClient } from '@mcp/services/client/brand-kit.client';
import { CampaignClient } from '@mcp/services/client/campaign.client';
import type {
  AdsGatewayInsightsParams,
  CreateTurboRunParams,
  ListTurboRunsParams,
  PersonaResponse,
} from '@mcp/services/client/client.types';
import {
  type AnalyzeClipperProjectParams,
  ClipperClient,
  type CreateClipperProjectFromYoutubeParams,
} from '@mcp/services/client/clipper.client';
import { ContentClient } from '@mcp/services/client/content.client';
import { LinkedInClient } from '@mcp/services/client/linkedin.client';
import type { LinkedInConnectionStatus } from '@mcp/services/client/linkedin.client.types';
import { MediaClient } from '@mcp/services/client/media.client';
import { Models3dClient } from '@mcp/services/client/models3d.client';
import { OperatorClient } from '@mcp/services/client/operator.client';
import { OwnerSettingsClient } from '@mcp/services/client/owner-settings.client';
import { PresetsClient } from '@mcp/services/client/presets.client';
import { RemixClient } from '@mcp/services/client/remix.client';
import {
  type SchedulerCapabilityListOptions,
  SchedulerClient,
  type ValidateSchedulerTargetInput,
} from '@mcp/services/client/scheduler.client';
import { SkillsProClient } from '@mcp/services/client/skills-pro.client';
import {
  type SocialActionParams,
  type SocialConversationDetail,
  type SocialConversationListParams,
  type SocialConversationListResult,
  type SocialMessageListParams,
  SocialMessagesClient,
} from '@mcp/services/client/social-messages.client';
import { parseStoryboardRun } from '@mcp/services/client/storyboard.client';
import { WorkflowClient } from '@mcp/services/client/workflow.client';
import { WorkspaceClient } from '@mcp/services/client/workspace.client';
import { WorkspaceAppClient } from '@mcp/services/client/workspace-app.client';
import type {
  Analytics,
  OrganizationAnalytics,
} from '@mcp/shared/interfaces/analytics.interface';
import type {
  McpApprovalDecision,
  McpApprovalResource,
} from '@mcp/shared/interfaces/approval.interface';
import type {
  ArticleResponse,
  ArticleSearchParams,
  ArticleSearchResult,
} from '@mcp/shared/interfaces/article.interface';
import type {
  SaveCharacterParams,
  SavedCharacterResponse,
} from '@mcp/shared/interfaces/character.interface';
import type {
  AssetRemovalResponse,
  PostRemovalResponse,
} from '@mcp/shared/interfaces/content-removal.interface';
import type {
  ImageCreationParams,
  ImageResponse,
} from '@mcp/shared/interfaces/image.interface';
import type {
  MusicCreationParams,
  MusicResponse,
} from '@mcp/shared/interfaces/music.interface';
import type {
  CreditsUsage,
  PostListParams,
  PostResponse,
  PublishContentParams,
  TrendingTopic,
  TrendingTopicsParams,
} from '@mcp/shared/interfaces/post.interface';
import type {
  SkillsProEntitlement,
  SkillsProInstallation,
} from '@mcp/shared/interfaces/skills-pro.interface';
import type {
  VideoCreationParams,
  VideoResponse,
} from '@mcp/shared/interfaces/video.interface';
import type {
  SystemWorkflowCatalogEntry,
  SystemWorkflowCatalogListParams,
  SystemWorkflowInstallParams,
  WorkflowCreateParams,
  WorkflowListParams,
  WorkflowResponse,
  WorkflowReviewDecision,
  WorkflowRunListParams,
  WorkflowRunResponse,
  WorkflowScheduleParams,
  WorkflowScheduleResponse,
  WorkflowTemplate,
} from '@mcp/shared/interfaces/workflow.interface';
import type { McpSharedLookups } from '@mcp/shared/utils/mcp-shared-lookups';
import type { Models3dToolInput } from '@mcp/tools/models3d.schemas';
import type { RemixToolInput } from '@mcp/tools/remix.schemas';
import {
  type StoryboardToolInput,
  storyboardToolSchemas,
} from '@mcp/tools/storyboard.schemas';
import { HttpService } from '@nestjs/axios';
import { Injectable, Optional } from '@nestjs/common';

/**
 * Composition root for the MCP → Genfeed API client. Per-domain clients share
 * one {@link BaseApiClient}, so {@link setBearerToken} reaches all of them.
 */
@Injectable()
export class ClientService {
  private readonly base: BaseApiClient;
  private readonly agent: AgentClient;
  private readonly media: MediaClient;
  private readonly analytics: AnalyticsClient;
  readonly content: ContentClient;
  private readonly clipper: ClipperClient;
  readonly workspaceApp: WorkspaceAppClient;
  readonly brandKit: BrandKitClient;
  readonly operator: OperatorClient;
  readonly ownerSettings: OwnerSettingsClient;
  /** The scheduler proxy; release batches (#10134) call it directly. */
  readonly scheduler: SchedulerClient;
  private readonly campaigns: CampaignClient;
  private readonly presets: PresetsClient;
  private readonly models3d: Models3dClient;
  /** The remix proxy; the ad import (#13240) calls it directly. */
  readonly remix: RemixClient;
  private readonly workflows: WorkflowClient;
  private readonly workspace: WorkspaceClient;
  readonly ads: AdsClient;
  private readonly socialMessages: SocialMessagesClient;
  private readonly skillsPro: SkillsProClient;
  // False positive below: the 14-char type name "LinkedInClient" next to the
  // `linkedin` identifier matches the default gitleaks linkedin-client-id rule.
  private readonly linkedin: LinkedInClient; // gitleaks:allow

  constructor(
    logger: LoggerService,
    httpService: HttpService,
    configService: ConfigService,
    @Optional() sharedLookups?: McpSharedLookups,
  ) {
    this.base = new BaseApiClient(logger, httpService, configService);
    this.agent = new AgentClient(this.base);
    this.media = new MediaClient(this.base);
    this.analytics = new AnalyticsClient(this.base);
    this.content = new ContentClient(this.base);
    this.clipper = new ClipperClient(this.base);
    this.workspaceApp = new WorkspaceAppClient(this.base);
    this.brandKit = new BrandKitClient(this.base);
    this.operator = new OperatorClient(this.base);
    this.ownerSettings = new OwnerSettingsClient(this.base);
    this.scheduler = new SchedulerClient(this.base);
    this.campaigns = new CampaignClient(this.base);
    this.presets = new PresetsClient(this.base);
    this.models3d = new Models3dClient(this.base);
    this.remix = new RemixClient(this.base);
    this.workflows = new WorkflowClient(this.base);
    this.workspace = new WorkspaceClient(
      this.base,
      sharedLookups?.organizationLists,
    );
    this.ads = new AdsClient(this.base);
    this.socialMessages = new SocialMessagesClient(this.base);
    this.skillsPro = new SkillsProClient(this.base);
    this.linkedin = new LinkedInClient(this.base);
  }

  manageCampaign(input: ContentCampaignMcpInput) {
    return this.campaigns.manage(input);
  }

  setBearerToken(token: string): void {
    this.base.setBearerToken(token);
  }

  /**
   * Run `work` with every API call in it acting in `organizationId`, without
   * moving the connection. The API allows it only for a connection the user
   * authorized for all of their organizations.
   */
  runInOrganization<T>(
    organizationId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    return this.base.runInOrganization(organizationId, work);
  }

  /** Run `work` as a YouTube call the member answered Approve on. */
  runYoutubeApproved<T>(
    approvalId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    return this.base.runYoutubeApproved(approvalId, work);
  }

  /** Run `work` as a publish the person confirmed in the conversation. */
  runConfirmed<T>(work: () => Promise<T>): Promise<T> {
    return this.base.runConfirmed(work);
  }

  // ── Skills Pro entitlements ──

  verifySkillsProEntitlement(receiptId: string): Promise<SkillsProEntitlement> {
    return this.skillsPro.verifyEntitlement(receiptId);
  }

  installSkillsProSkill(
    receiptId: string,
    skillSlug: string,
  ): Promise<SkillsProInstallation> {
    return this.skillsPro.installSkill(receiptId, skillSlug);
  }

  createScopedSkill(body: Record<string, unknown>) {
    return this.skillsPro.createScopedSkill(body);
  }

  forkSkill(skillId: string) {
    return this.skillsPro.forkSkill(skillId);
  }

  exportSkill(skillId: string) {
    return this.skillsPro.exportSkill(skillId);
  }

  publishSkill(skillId: string, audience: 'organization' | 'public') {
    return this.skillsPro.publishSkill(skillId, audience);
  }

  archiveSkill(skillId: string) {
    return this.skillsPro.archiveSkill(skillId);
  }

  rollbackSkill(skillId: string, versionId: string) {
    return this.skillsPro.rollbackSkill(skillId, versionId);
  }

  postAttributes<TResponse>(
    endpoint: string,
    payload: Record<string, unknown>,
  ): Promise<TResponse> {
    return this.base.postAttributes<TResponse>(endpoint, payload);
  }

  // ── Agent tools & approvals ──

  evaluateMcpToolResult(
    name: string,
    content: string,
    isPartial = false,
  ): Promise<AgentUntrustedContentGateResult> {
    return this.agent.evaluateMcpToolResult(name, content, isPartial);
  }

  executeAgentTool(
    name: string,
    parameters: Record<string, unknown>,
    context?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<AgentToolResult> {
    return this.agent.executeAgentTool(name, parameters, context, timeoutMs);
  }

  createApproval(
    ...args: Parameters<AgentClient['createApproval']>
  ): Promise<McpApprovalResource> {
    return this.agent.createApproval(...args);
  }

  isApprovalRequired(): Promise<boolean> {
    return this.agent.isApprovalRequired();
  }

  getApproval(approvalId: string): Promise<McpApprovalResource | null> {
    return this.agent.getApproval(approvalId);
  }

  resolveApproval(
    approvalId: string,
    decision: McpApprovalDecision,
    result?: Record<string, unknown>,
  ): Promise<McpApprovalResource> {
    return this.agent.resolveApproval(approvalId, decision, result);
  }

  confirmApproval(...args: Parameters<AgentClient['confirmApproval']>) {
    return this.agent.confirmApproval(...args);
  }

  claimApprovalExecution(approvalId: string): Promise<boolean> {
    return this.agent.claimApprovalExecution(approvalId);
  }

  attachApprovalResult(
    approvalId: string,
    result: Record<string, unknown>,
  ): Promise<McpApprovalResource> {
    return this.agent.attachApprovalResult(approvalId, result);
  }

  // ── Media (video / image / avatar / music) ──

  createVideo(params: VideoCreationParams): Promise<VideoResponse> {
    return this.media.createVideo(params);
  }

  createImage(params: ImageCreationParams): Promise<ImageResponse> {
    return this.media.createImage(params);
  }

  createMusic(params: MusicCreationParams): Promise<MusicResponse> {
    return this.media.createMusic(params);
  }

  // ── Analytics ──

  getVideoAnalytics(
    videoId?: string,
    timeRange: string = '7d',
  ): Promise<Analytics> {
    return this.analytics.getVideoAnalytics(videoId, timeRange);
  }

  getOrganizationAnalytics(): Promise<OrganizationAnalytics> {
    return this.analytics.getOrganizationAnalytics();
  }

  // ── Content (articles / posts / trends) ──

  createArticleDraft(params: ArticleDraftInput): Promise<ArticleResponse> {
    return this.content.createArticleDraft(params);
  }

  updateArticle(params: ArticleUpdateInput): Promise<ArticleResponse> {
    return this.content.updateArticle(params);
  }

  getArticlePreview(
    articleId: string,
    brandId?: string,
  ): Promise<ArticlePreviewLink> {
    return this.content.getArticlePreview(articleId, brandId);
  }

  publishArticle(
    articleId: string,
    brandId?: string,
  ): Promise<ArticleResponse> {
    return this.content.publishArticle(articleId, brandId);
  }

  deliverArticle(
    articleId: string,
    payload: IArticleDeliveryRequest,
  ): Promise<IReleaseGroup> {
    return this.content.deliverArticle(articleId, payload);
  }

  deletePost(params: {
    brandId?: string;
    deleteMedia?: boolean;
    postId: string;
  }): Promise<PostRemovalResponse> {
    return this.content.deletePost(params);
  }

  deleteAsset(assetId: string): Promise<AssetRemovalResponse> {
    return this.content.deleteAsset(assetId);
  }

  saveCharacter(params: SaveCharacterParams): Promise<SavedCharacterResponse> {
    return this.content.saveCharacter(params);
  }

  searchArticles(params: ArticleSearchParams): Promise<ArticleSearchResult[]> {
    return this.content.searchArticles(params);
  }

  getArticle(articleId: string, brandId?: string): Promise<ArticleResponse> {
    return this.content.getArticle(articleId, brandId);
  }

  publishContent(params: PublishContentParams): Promise<PostResponse[]> {
    return this.content.publishContent(params);
  }

  listPosts(params: PostListParams = {}): Promise<PostResponse[]> {
    return this.content.listPosts(params);
  }

  getTrendingTopics(
    params: TrendingTopicsParams = {},
  ): Promise<TrendingTopic[]> {
    return this.content.getTrendingTopics(params);
  }

  // ── Clip projects (analyze / factory / highlights / generate / read) ──

  analyzeClipperProject(
    params: AnalyzeClipperProjectParams,
  ): Promise<Record<string, unknown>> {
    return this.clipper.analyzeClipperProject(params);
  }

  createClipperProjectFromYoutube(
    params: CreateClipperProjectFromYoutubeParams,
  ): Promise<Record<string, unknown>> {
    return this.clipper.createClipperProjectFromYoutube(params);
  }

  getClipperHighlights(projectId: string): Promise<Record<string, unknown>> {
    return this.clipper.getClipperHighlights(projectId);
  }

  getClipperProject(projectId: string): Promise<Record<string, unknown>> {
    return this.clipper.getClipperProject(projectId);
  }

  listPresets() {
    return this.presets.listPresets();
  }

  importSourcePost(input: RemixToolInput<'import_source_post'>) {
    return this.remix.importSourcePost(input);
  }
  createRemixConcept(input: RemixToolInput<'create_remix_concept'>) {
    return this.remix.createRemixConcept(input);
  }
  createStoryboardRemix(input: StoryboardToolInput<'create_storyboard_remix'>) {
    const { assetId, brandId, clientRequestId } =
      storyboardToolSchemas.create_storyboard_remix.parse(input);
    return this.base.request(
      'creating a storyboard remix',
      async (http) => {
        const response = await http.post(
          `/brands/${encodeURIComponent(brandId)}/storyboard-runs`,
          {
            clientRequestId,
            source: { kind: 'uploaded_video', assetId },
          },
        );
        return parseStoryboardRun(this.base, response);
      },
      this.base.failWithDetail('Failed to create a storyboard remix'),
    );
  }

  replaceStoryboardCharacter(
    input: StoryboardToolInput<'replace_storyboard_character'>,
  ) {
    const { brandId, imageAssetIds, prompt, runId, shotId } =
      storyboardToolSchemas.replace_storyboard_character.parse(input);
    return this.base.request(
      'replacing a storyboard character',
      async (http) => {
        const response = await http.post(
          `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/shots/${encodeURIComponent(shotId)}/character-replacement`,
          {
            imageAssetIds,
            ...(prompt === undefined ? {} : { prompt }),
          },
        );
        return storyboardCharacterReplacementSchema.parse(response.data);
      },
      this.base.failWithDetail('Failed to replace the storyboard character'),
    );
  }

  getStoryboardRunCapabilities(
    input: StoryboardToolInput<'storyboard_run_capabilities'>,
  ) {
    const { brandId, runId } =
      storyboardToolSchemas.storyboard_run_capabilities.parse(input);
    return this.base.request(
      'reading storyboard model capabilities',
      async (http) => {
        const response = await http.get(
          `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/capabilities`,
        );
        return storyboardRunCapabilitiesSchema.parse(response.data);
      },
      this.base.failWithDetail('Failed to read storyboard model capabilities'),
    );
  }

  render3d(input: Models3dToolInput<'render_3d'>) {
    return this.models3d.render3d(input);
  }
  getModel3d(input: Models3dToolInput<'get_model3d'>) {
    return this.models3d.getModel3d(input);
  }
  getRemixRun(input: RemixToolInput<'get_remix_run'>) {
    return this.remix.getRemixRun(input);
  }
  updateRemixConcept(input: RemixToolInput<'update_remix_concept'>) {
    return this.remix.updateRemixConcept(input);
  }
  attachRemixAnalysisSource(
    input: RemixToolInput<'attach_remix_analysis_source'>,
  ) {
    return this.remix.attachRemixAnalysisSource(input);
  }
  quoteRemixGeneration(input: RemixToolInput<'quote_remix_generation'>) {
    return this.remix.quoteRemixGeneration(input);
  }
  startRemixGeneration(input: RemixToolInput<'start_remix_generation'>) {
    return this.remix.startRemixGeneration(input);
  }
  controlRemixGeneration(input: RemixToolInput<'control_remix_generation'>) {
    return this.remix.controlRemixGeneration(input);
  }

  // ── Scheduler releases ──

  createScheduledRelease(
    release: Record<string, unknown>,
    idempotencyKey?: string,
  ): Promise<IReleaseGroup> {
    return this.scheduler.createScheduledRelease(release, idempotencyKey);
  }

  getScheduledRelease(releaseId: string): Promise<IReleaseGroup> {
    return this.scheduler.getScheduledRelease(releaseId);
  }

  updateScheduledRelease(
    releaseId: string,
    changes: Record<string, unknown>,
    targetId?: string,
  ): Promise<IReleaseGroup> {
    return this.scheduler.updateScheduledRelease(releaseId, changes, targetId);
  }

  controlScheduledRelease(
    ...args: Parameters<SchedulerClient['controlScheduledRelease']>
  ): Promise<IReleaseGroup> {
    return this.scheduler.controlScheduledRelease(...args);
  }

  listSchedulerCapabilities(
    options: SchedulerCapabilityListOptions = {},
  ): Promise<Array<Record<string, unknown>>> {
    return this.scheduler.listSchedulerCapabilities(options);
  }

  searchInstagramMusic(
    credentialId: string,
    query?: string,
    audioType?: string,
  ) {
    return this.scheduler.searchInstagramMusic(credentialId, query, audioType);
  }

  listBrandPublishingReadiness(
    brandId: string,
  ): Promise<IPublishingProviderReadiness[]> {
    return this.scheduler.listBrandPublishingReadiness(brandId);
  }

  getSchedulerCapability(platform: string): Promise<Record<string, unknown>> {
    return this.scheduler.getSchedulerCapability(platform);
  }

  validateSchedulerTarget(
    input: ValidateSchedulerTargetInput,
  ): Promise<Record<string, unknown>> {
    return this.scheduler.validateSchedulerTarget(input);
  }

  // ── Workspace (credits / usage / brands / personas / batches / account / chat) ──

  getCredits(): Promise<CreditsUsage> {
    return this.workspace.getCredits();
  }

  listOrganizations(): Promise<OrganizationOption[]> {
    return this.workspace.listOrganizations();
  }

  canSwitchOrganizations(): Promise<boolean> {
    return this.workspace.canSwitchOrganizations();
  }

  listBrands(): Promise<OrganizationOptionBrand[]> {
    return this.workspace.listBrands();
  }

  listPersonas(
    params: { status?: string; limit?: number; offset?: number } = {},
  ): Promise<PersonaResponse[]> {
    return this.workspace.listPersonas(params);
  }

  createTurboRun(
    params: CreateTurboRunParams,
  ): Promise<Record<string, unknown>> {
    return this.workspace.createTurboRun(params);
  }

  listTurboRuns(
    params: ListTurboRunsParams = {},
  ): Promise<Array<Record<string, unknown>>> {
    return this.workspace.listTurboRuns(params);
  }

  getJobStatus(jobId: string): Promise<Record<string, unknown>> {
    return this.workspace.getJobStatus(jobId);
  }

  createChat(): Promise<Record<string, unknown>> {
    return this.workspace.createChat();
  }

  sendChatMessage(threadId: string, message: string) {
    return this.workspace.sendChatMessage(threadId, message);
  }

  // ── Workflows ──

  createWorkflow(params: WorkflowCreateParams): Promise<WorkflowResponse> {
    return this.workflows.createWorkflow(params);
  }

  getWorkflowStatus(workflowId: string): Promise<WorkflowResponse> {
    return this.workflows.getWorkflowStatus(workflowId);
  }

  inspectWorkflow(workflowId: string): Promise<WorkflowResponse> {
    return this.workflows.inspectWorkflow(workflowId);
  }

  inspectWorkflowTemplate(templateKey: string): Promise<WorkflowTemplate> {
    return this.workflows.inspectWorkflowTemplate(templateKey);
  }

  duplicateWorkflow(workflowId: string): Promise<WorkflowResponse> {
    return this.workflows.duplicateWorkflow(workflowId);
  }

  setWorkflowSchedule(
    workflowId: string,
    params: WorkflowScheduleParams,
  ): Promise<WorkflowScheduleResponse> {
    return this.workflows.setWorkflowSchedule(workflowId, params);
  }

  listWorkflows(params: WorkflowListParams = {}): Promise<WorkflowResponse[]> {
    return this.workflows.listWorkflows(params);
  }

  listWorkflowRuns(
    params: WorkflowRunListParams = {},
  ): Promise<WorkflowRunResponse[]> {
    return this.workflows.listWorkflowRuns(params);
  }

  submitWorkflowReview(
    workflowId: string,
    runId: string,
    decision: WorkflowReviewDecision,
  ) {
    return this.workflows.submitWorkflowReview(workflowId, runId, decision);
  }

  getWorkflowRun(runId: string): Promise<WorkflowRunResponse> {
    return this.workflows.getWorkflowRun(runId);
  }

  listWorkflowTemplates(query?: string): Promise<WorkflowTemplate[]> {
    return this.workflows.listWorkflowTemplates(query);
  }

  listSystemWorkflowCatalog(
    params: SystemWorkflowCatalogListParams = {},
  ): Promise<SystemWorkflowCatalogEntry[]> {
    return this.workflows.listSystemWorkflowCatalog(params);
  }

  installSystemWorkflow(
    params: SystemWorkflowInstallParams,
  ): Promise<WorkflowResponse> {
    return this.workflows.installSystemWorkflow(params);
  }

  // ── Social Messages ──

  listSocialConversations(
    params: SocialConversationListParams = {},
  ): Promise<SocialConversationListResult> {
    return this.socialMessages.listConversations(params);
  }

  getSocialConversation(
    conversationId: string,
    options: { includeMessages?: boolean; limit?: number } = {},
  ): Promise<SocialConversationDetail> {
    return this.socialMessages.getConversationDetail(conversationId, options);
  }

  listSocialMessages(
    conversationId: string,
    params: SocialMessageListParams = {},
  ): Promise<Record<string, unknown>[]> {
    return this.socialMessages.listMessages(conversationId, params);
  }

  createSocialReplyDraft(conversationId: string, params: SocialActionParams) {
    return this.socialMessages.createDraft(conversationId, params);
  }

  approveSocialDraft(conversationId: string, messageId: string) {
    return this.socialMessages.approveDraft(conversationId, messageId);
  }

  rejectSocialDraft(
    conversationId: string,
    messageId: string,
    reason?: string,
  ): Promise<Record<string, unknown>> {
    return this.socialMessages.rejectDraft(conversationId, messageId, reason);
  }

  postSocialReply(conversationId: string, params: SocialActionParams) {
    return this.socialMessages.postReply(conversationId, params);
  }

  sendSocialDm(conversationId: string, params: SocialActionParams) {
    return this.socialMessages.sendDm(conversationId, params);
  }

  updateSocialTags(conversationId: string, tags: string[]) {
    return this.socialMessages.updateTags(conversationId, tags);
  }

  assignSocialConversation(
    conversationId: string,
    assignedOwnerId?: string | null,
  ): Promise<Record<string, unknown>> {
    return this.socialMessages.assignConversation(
      conversationId,
      assignedOwnerId,
    );
  }

  markSocialConversationResolved(
    conversationId: string,
  ): Promise<Record<string, unknown>> {
    return this.socialMessages.markResolved(conversationId);
  }

  // ── Meta Ads ──

  listMetaAdAccounts(): Promise<unknown[]> {
    return this.ads.listMetaAdAccounts();
  }

  listMetaCampaigns(
    adAccountId: string,
    status?: string,
    limit?: number,
  ): Promise<unknown[]> {
    return this.ads.listMetaCampaigns(adAccountId, status, limit);
  }

  getMetaCampaignInsights(
    campaignId: string,
    datePreset?: string,
    since?: string,
    until?: string,
  ): Promise<unknown> {
    return this.ads.getMetaCampaignInsights(
      campaignId,
      datePreset,
      since,
      until,
    );
  }

  getMetaAdSetInsights(adSetId: string, datePreset?: string): Promise<unknown> {
    return this.ads.getMetaAdSetInsights(adSetId, datePreset);
  }

  getMetaAdInsights(adId: string, datePreset?: string): Promise<unknown> {
    return this.ads.getMetaAdInsights(adId, datePreset);
  }

  listMetaAdCreatives(adAccountId: string, limit?: number): Promise<unknown[]> {
    return this.ads.listMetaAdCreatives(adAccountId, limit);
  }

  compareMetaCampaigns(
    campaignIds: string[],
    datePreset?: string,
  ): Promise<unknown> {
    return this.ads.compareMetaCampaigns(campaignIds, datePreset);
  }

  getMetaTopPerformers(
    adAccountId: string,
    metric: string,
    limit?: number,
  ): Promise<unknown[]> {
    return this.ads.getMetaTopPerformers(adAccountId, metric, limit);
  }

  // ── Google Ads ──

  listGoogleAdsCustomers(): Promise<unknown[]> {
    return this.ads.listGoogleAdsCustomers();
  }

  listGoogleAdsCampaigns(
    customerId: string,
    status?: string,
    limit?: number,
    loginCustomerId?: string,
  ): Promise<unknown[]> {
    return this.ads.listGoogleAdsCampaigns(
      customerId,
      status,
      limit,
      loginCustomerId,
    );
  }

  getGoogleAdsCampaignMetrics(
    customerId: string,
    campaignId: string,
    startDate?: string,
    endDate?: string,
    segmentByDate?: boolean,
    loginCustomerId?: string,
  ): Promise<unknown> {
    return this.ads.getGoogleAdsCampaignMetrics(
      customerId,
      campaignId,
      startDate,
      endDate,
      segmentByDate,
      loginCustomerId,
    );
  }

  getGoogleAdsAdGroupInsights(
    customerId: string,
    adGroupId: string,
    startDate?: string,
    endDate?: string,
    loginCustomerId?: string,
  ): Promise<unknown> {
    return this.ads.getGoogleAdsAdGroupInsights(
      customerId,
      adGroupId,
      startDate,
      endDate,
      loginCustomerId,
    );
  }

  getGoogleAdsKeywordPerformance(
    customerId: string,
    startDate?: string,
    endDate?: string,
    limit?: number,
    loginCustomerId?: string,
  ): Promise<unknown[]> {
    return this.ads.getGoogleAdsKeywordPerformance(
      customerId,
      startDate,
      endDate,
      limit,
      loginCustomerId,
    );
  }

  getGoogleAdsSearchTerms(
    customerId: string,
    campaignId: string,
    startDate?: string,
    endDate?: string,
    limit?: number,
    loginCustomerId?: string,
  ): Promise<unknown[]> {
    return this.ads.getGoogleAdsSearchTerms(
      customerId,
      campaignId,
      startDate,
      endDate,
      limit,
      loginCustomerId,
    );
  }

  // ── TikTok Ads ──

  listTikTokAdAccounts(credentialId: string): Promise<unknown[]> {
    return this.ads.listTikTokAdAccounts(credentialId);
  }

  listTikTokCampaigns(
    credentialId: string,
    adAccountId: string,
  ): Promise<unknown[]> {
    return this.ads.listTikTokCampaigns(credentialId, adAccountId);
  }

  getTikTokCampaignInsights(
    credentialId: string,
    adAccountId: string,
    campaignId: string,
    datePreset?: string,
    since?: string,
    until?: string,
  ): Promise<unknown> {
    return this.ads.getTikTokCampaignInsights(
      credentialId,
      adAccountId,
      campaignId,
      datePreset,
      since,
      until,
    );
  }

  getTikTokTopPerformers(
    credentialId: string,
    adAccountId: string,
    metric?: string,
    limit?: number,
    datePreset?: string,
  ): Promise<unknown[]> {
    return this.ads.getTikTokTopPerformers(
      credentialId,
      adAccountId,
      metric,
      limit,
      datePreset,
    );
  }

  listTikTokAdGroups(
    credentialId: string,
    adAccountId: string,
    campaignId: string,
  ): Promise<unknown[]> {
    return this.ads.listTikTokAdGroups(credentialId, adAccountId, campaignId);
  }

  listTikTokAds(
    credentialId: string,
    adAccountId: string,
    adGroupId?: string,
  ): Promise<unknown[]> {
    return this.ads.listTikTokAds(credentialId, adAccountId, adGroupId);
  }

  // ── Ads gateway (platform-generic) ──

  getAdsAdSetInsights(params: AdsGatewayInsightsParams): Promise<unknown> {
    return this.ads.getAdsAdSetInsights(params);
  }

  getAdsAdInsights(params: AdsGatewayInsightsParams): Promise<unknown> {
    return this.ads.getAdsAdInsights(params);
  }

  // ── LinkedIn ──

  getLinkedInConnectionStatus(): Promise<LinkedInConnectionStatus> {
    return this.linkedin.getLinkedInConnectionStatus();
  }

  getLinkedInAnalytics(
    contentId: string,
    timeRange: string = '7d',
  ): Promise<Record<string, unknown>> {
    return this.linkedin.getLinkedInAnalytics(contentId, timeRange);
  }
}
