import { getActionOriginContext } from '@api/action-origin/action-origin.context';
import { testMcpApprovalPricing } from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.fixture';
import { approvalGenerationConstraint } from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.schema';
import {
  PUBLISHED_AND_LIVE_WHERE,
  postRollupExecutionStateFilter,
} from '@api/collections/posts/services/post-provider-draft.filter';
import {
  agentPostPreviewInclude,
  agentPostPreviewPopulate,
} from '@api/services/agent-orchestrator/tools/agent-post-preview.util';
import { agentToolCreditEstimate } from '@api/services/agent-orchestrator/tools/agent-tool-credit-estimate.util';
import { testConversationModelChoice } from '@api/services/router/conversation-model-choice.fixture';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import { requireUiAction } from '@api-test/helpers/agent-ui-action';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import {
  type CuratedActionName,
  getActionDefinition,
} from '@genfeedai/actions';
import { buildLogicalWriteKey } from '@genfeedai/actions/server';
import { MemberRole } from '@genfeedai/contracts';
import {
  GenerationEntryAttribution,
  GenerationEntryChannel,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import {
  type ActionContractJsonSchema,
  compileActionContract,
} from '@genfeedai/workflows/engine';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.mock(
  '@api/collections/outreach-campaigns/services/outreach-campaigns.service',
  () => ({
    OutreachCampaignsService: class OutreachCampaignsService {},
  }),
);

import 'reflect-metadata';
import type { SystemWorkflowActionExecutor } from '@api/collections/workflows/system-workflow-runner.service';
import { AgentAdsResearchToolHandler } from '@api/services/agent-orchestrator/tools/agent-ads-research-tool-handler.service';
import { AgentAnalyticsToolHandler } from '@api/services/agent-orchestrator/tools/agent-analytics-tool-handler.service';
import { AgentBrandContentToolHandler } from '@api/services/agent-orchestrator/tools/agent-brand-content-tool-handler.service';
import { AgentBrandInterviewToolHandler } from '@api/services/agent-orchestrator/tools/agent-brand-interview-tool-handler.service';
import { AgentCampaignToolHandler } from '@api/services/agent-orchestrator/tools/agent-campaign-tool-handler.service';
import { AgentConnectionToolHandler } from '@api/services/agent-orchestrator/tools/agent-connection-tool-handler.service';
import { AgentDashboardToolHandler } from '@api/services/agent-orchestrator/tools/agent-dashboard-tool-handler.service';
import { AgentInstagramInspirationToolHandler } from '@api/services/agent-orchestrator/tools/agent-instagram-inspiration-tool-handler.service';
import { AgentLivestreamToolHandler } from '@api/services/agent-orchestrator/tools/agent-livestream-tool-handler.service';
import { AgentMediaAssetGenerationService } from '@api/services/agent-orchestrator/tools/agent-media-asset-generation.service';
import { AgentMediaGenerationToolHandler } from '@api/services/agent-orchestrator/tools/agent-media-generation-tool-handler.service';
import { AgentMediaTextGenerationService } from '@api/services/agent-orchestrator/tools/agent-media-text-generation.service';
import { AgentMediaTransformService } from '@api/services/agent-orchestrator/tools/agent-media-transform.service';
import { AgentMediaTurboRunService } from '@api/services/agent-orchestrator/tools/agent-media-turbo-run.service';
import { AgentMemoryGoalsToolHandler } from '@api/services/agent-orchestrator/tools/agent-memory-goals-tool-handler.service';
import { AgentOnboardingToolHandler } from '@api/services/agent-orchestrator/tools/agent-onboarding-tool-handler.service';
import { AgentPrepareToolHandler } from '@api/services/agent-orchestrator/tools/agent-prepare-tool-handler.service';
import { AgentProactiveToolHandler } from '@api/services/agent-orchestrator/tools/agent-proactive-tool-handler.service';
import { AgentPublishToolHandler } from '@api/services/agent-orchestrator/tools/agent-publish-tool-handler.service';
import { AgentQualityToolHandler } from '@api/services/agent-orchestrator/tools/agent-quality-tool-handler.service';
import { AgentRepurposeToolHandler } from '@api/services/agent-orchestrator/tools/agent-repurpose-tool-handler.service';
import { AgentReviewToolHandler } from '@api/services/agent-orchestrator/tools/agent-review-tool-handler.service';
import { AgentRouteRewriteService } from '@api/services/agent-orchestrator/tools/agent-route-rewrite.service';
import { AgentSpawnToolHandler } from '@api/services/agent-orchestrator/tools/agent-spawn-tool-handler.service';
import { AgentToolCatalogHandler } from '@api/services/agent-orchestrator/tools/agent-tool-catalog-handler.service';
import {
  AgentToolExecutorService,
  type ToolExecutionContext,
} from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentToolMutationAuthorizationService } from '@api/services/agent-orchestrator/tools/agent-tool-mutation-authorization.service';
import { AgentTrendsToolHandler } from '@api/services/agent-orchestrator/tools/agent-trends-tool-handler.service';
import { AgentWorkflowToolCreateService } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-create.service';
import { AgentWorkflowToolExecuteService } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-execute.service';
import { AgentWorkflowToolHandler } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-handler.service';
import { AgentWorkflowToolInstallService } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-install.service';
import { AgentWorkflowToolOfficialResolverService } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-official-resolver.service';
import { AgentWorkspaceToolHandler } from '@api/services/agent-orchestrator/tools/agent-workspace-tool-handler.service';
import { AgentWritingModelService } from '@api/services/agent-orchestrator/tools/agent-writing-model.service';
import { AgentXActionsToolHandler } from '@api/services/agent-orchestrator/tools/agent-x-actions-tool-handler.service';
import {
  ActivitySource,
  AgentGenerationMode,
  AiActionType,
  ApiKeyScope,
  IngredientCategory,
  ReleaseStatus,
  TargetExecutionState,
  TurboRunItemStatus,
  TurboRunStatus,
} from '@genfeedai/contracts';
import type { CreateReleaseGroupInput } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';

import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import {
  type BrandLimit,
  getFullBrandLimit,
} from '@libs/prisma/brand-limit.context';
import {
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';

// Plain functions so suite-level mock resets cannot turn admission off.
const textGenerationCredits = {
  checkOrganizationCreditsAvailable: async () => true,
  deductCreditsFromOrganization: async () => undefined,
};

// A turn with a live principal keeps it; strategy-actor resolution has its own spec.
const passThroughScheduleAuthority = {
  withScheduleAuthority: async (ctx: ToolExecutionContext) => ctx,
};

/** The brand a tool asked for; the hosted product adds the caller's brands. */
const askedBrand = (findOne: ReturnType<typeof vi.fn>): unknown => {
  const [where] = findOne.mock.calls[0];
  return where.AND?.[0] ?? where;
};

describe('AgentToolExecutorService', () => {
  const createWorkflowRunner = () => {
    const executors = new Map<string, SystemWorkflowActionExecutor>();
    const workflows = new Set<string>();
    return {
      registerAction: vi.fn(
        (actionId: string, executor: SystemWorkflowActionExecutor) => {
          executors.set(actionId, executor);
        },
      ),
      registerWorkflow: vi.fn((definition: { canonicalId: string }) => {
        workflows.add(definition.canonicalId);
      }),
      runWorkflow: vi.fn(
        async (request: {
          actionType: string;
          canonicalId: string;
          inputValues?: Record<string, unknown>;
          organizationId: string;
          runtimeContext?: unknown;
          userId?: string;
        }) => {
          if (!workflows.has(request.canonicalId)) {
            throw new Error(`Missing test workflow ${request.canonicalId}`);
          }
          const executor = executors.get(request.actionType);
          if (!executor) {
            throw new Error(`Missing test action ${request.actionType}`);
          }
          const provenance = {
            executionId: 'execution-1',
            workflowId: 'workflow-1',
            workflowLabel: request.canonicalId,
          };
          const result = await executor({
            context: {
              organizationId: request.organizationId,
              runId: 'run-1',
              userId: request.userId ?? testId('user'),
              workflowId: 'workflow-1',
              workflowVersionId: 'workflow-version-1',
            },
            input:
              request.inputValues?.parameters &&
              typeof request.inputValues.parameters === 'object' &&
              !Array.isArray(request.inputValues.parameters)
                ? (request.inputValues.parameters as Record<string, unknown>)
                : {},
            provenance,
            runtimeContext: request.runtimeContext,
          });
          return { provenance, result };
        },
      ),
    };
  };

  const scopedContext = (brandId: string): ToolExecutionContext => ({
    brandId,
    organizationId: testId('org'),
    threadId: testId('thread'),
    userId: testId('user'),
    validatedScope: {
      brandId,
      contextVersion: 3,
      isLegacyFallback: false,
      isVersionExplicit: true,
      organizationId: testId('org'),
      source: 'explicit',
      threadId: testId('thread'),
      userId: testId('user'),
    },
  });

  const createService = (threadMode: 'manual' | 'auto' = 'manual') => {
    const recurringWorkflowId = 'test-object-id';
    const loggerService = createMockLogger();

    const configService = {
      ingredientsEndpoint: 'https://cdn.example.test/ingredients',
      get: vi.fn().mockReturnValue('http://localhost:3010'),
    };

    const postsService = {
      create: vi.fn(),
      findAll: vi.fn(),
      findOne: vi.fn(),
      findOneSelect: delegateFindOneSelect(),
      handleYoutubePost: vi.fn(),
      patch: vi.fn(),
    };
    const presignedUploadService = {
      confirmPublicImageUpload: vi.fn(),
      confirmUpload: vi.fn(),
      getPresignedUploadUrl: vi.fn(),
    };
    const postGroupsService = {
      create: vi
        .fn()
        .mockImplementation(
          (
            organizationId: string,
            _userId: string,
            input: CreateReleaseGroupInput,
            _headerIdempotencyKey?: string,
            _provenance?: Record<string, unknown>,
          ) =>
            Promise.resolve({
              id: 'release-1',
              organizationId,
              status: input.status,
              targets: input.targets.map((target, index) => ({
                executionState:
                  input.status === ReleaseStatus.SCHEDULED
                    ? 'scheduled'
                    : 'draft',
                id: `target-${index + 1}`,
                platform: target.platform,
              })),
            }),
        ),
      countByIdempotencyKeyPrefix: vi.fn().mockResolvedValue(0),
      listByIdempotencyKeyPrefix: vi.fn().mockResolvedValue([]),
      publishNow: vi.fn().mockResolvedValue({
        id: 'release-1',
        organizationId: testId('org'),
        status: ReleaseStatus.SCHEDULED,
        targets: [
          {
            executionState: 'scheduled',
            id: 'target-1',
            platform: 'linkedin',
          },
          {
            executionState: 'scheduled',
            id: 'target-2',
            platform: 'youtube',
          },
        ],
      }),
      scheduleTarget: vi.fn().mockResolvedValue({
        id: 'release-1',
        organizationId: testId('org'),
        status: ReleaseStatus.SCHEDULED,
        targets: [
          {
            executionState: 'scheduled',
            id: 'target-1',
            platform: 'linkedin',
            scheduledAt: '2099-07-18T09:00:00.000Z',
          },
        ],
      }),
    };
    // #5219: resolveGenerationBrand's per-member fallback. Individual tests
    // still drive the resolved brand entirely through brandsService.findOne
    // (mockResolvedValue/mockResolvedValueOnce) — this only has to satisfy the
    // "acting member's currentBrandId" lookup that now precedes it.
    const membersService = {
      findOne: vi.fn().mockResolvedValue({ currentBrandId: 'brand-1' }),
      findOneSelect: delegateFindOneSelect(),
    };
    const brandsService = {
      create: vi.fn().mockResolvedValue({ id: 'brand-1' }),
      findCreateByIdentityConfirmationSource: vi.fn().mockResolvedValue(null),
      findAll: vi.fn().mockResolvedValue({ docs: [] }),
      findOne: vi.fn(),
      findOneSelect: delegateFindOneSelect(),
      patch: vi.fn().mockResolvedValue({ id: 'brand-1' }),
      updateIdentityForOrganization: vi
        .fn()
        .mockResolvedValue({ id: 'brand-1' }),
      generateBrandVoice: vi.fn().mockResolvedValue({
        audience: ['founders', 'marketers'],
        corpus: {
          dateRange: { from: '2026-06-01', to: '2026-09-20' },
          isSufficient: true,
          label:
            'own posts: 42 samples (30 replies, 12 original) from twitter, 2026-06-01 to 2026-09-20',
          minimumSampleCount: 10,
          originalCount: 12,
          originCounts: { 'own-account': 42, pasted: 0, 'published-post': 0 },
          platforms: ['twitter'],
          replyCount: 30,
          sampleCount: 42,
        },
        doNotSoundLike: ['corporate jargon', 'broetry'],
        exemplarTexts: ['nah, ship the boring version first'],
        hashtags: ['#genfeed'],
        messagingPillars: ['clarity', 'speed', 'proof'],
        prompting: {
          conversationStarters: [
            {
              id: 'brand-create-clarity',
              intent: 'create',
              label: 'Create clarity',
              prompt: 'Create three posts about clarity.',
              topic: 'clarity',
            },
          ],
          seeds: [
            {
              angle: 'Practical guide',
              audience: 'founders',
              preferredFormats: ['post'],
              topic: 'clarity',
            },
          ],
        },
        sampleOutput: 'Clear systems beat noisy hustle.',
        strategy: {
          goals: ['Increase qualified leads'],
          topics: ['clarity', 'speed', 'proof'],
        },
        style: 'direct',
        taglines: ['Ship with signal'],
        tone: 'confident',
        values: ['clarity', 'speed'],
        writingRules: ['Never use em dashes'],
      }),
      updateAgentConfig: vi.fn().mockResolvedValue({ id: 'brand-1' }),
    };
    const livestreamBotId = testId('livestreambot');
    const botsService = {
      create: vi
        .fn()
        .mockImplementation(async (dto: Record<string, unknown>) => ({
          id: livestreamBotId,
          brandId: dto.brandId,
          category: dto.category,
          label: dto.label,
          livestreamSettings: dto.livestreamSettings,
          organizationId: dto.organizationId,
          platforms: dto.platforms,
          targets: dto.targets,
          userId: dto.userId,
        })),
      findOne: vi.fn().mockResolvedValue({
        id: livestreamBotId,
        brandId: testId('currentbrand'),
        category: 'livestream_chat',
        label: 'Launch Live Bot',
        livestreamSettings: { automaticPosting: true },
        organizationId: testId('org'),
        platforms: ['youtube'],
        targets: [
          {
            channelId: 'UC-live-1',
            isEnabled: true,
            platform: 'youtube',
          },
        ],
        userId: testId('user'),
      }),
      findOneSelect: delegateFindOneSelect(),
    };
    const botsLivestreamService = {
      getOrCreateSession: vi.fn().mockResolvedValue({
        context: { source: 'none' },
        deliveryHistory: [],
        platformStates: [],
        status: 'stopped',
      }),
      pauseSession: vi.fn().mockResolvedValue({
        context: { source: 'none' },
        deliveryHistory: [],
        platformStates: [],
        status: 'paused',
      }),
      resumeSession: vi.fn().mockResolvedValue({
        context: { source: 'none' },
        deliveryHistory: [],
        platformStates: [],
        status: 'active',
      }),
      sendNow: vi.fn().mockResolvedValue({
        context: { source: 'none' },
        deliveryHistory: [{ id: 'delivery-1', message: 'Ship it' }],
        platformStates: [],
        status: 'stopped',
      }),
      setManualOverride: vi.fn().mockResolvedValue({
        context: {
          manualOverride: {
            promotionAngle: 'Urgency',
            topic: 'Launch day',
          },
          source: 'manual_override',
        },
        deliveryHistory: [],
        platformStates: [],
        status: 'stopped',
      }),
      startSession: vi.fn().mockResolvedValue({
        context: { source: 'none' },
        deliveryHistory: [],
        platformStates: [],
        status: 'active',
      }),
      stopSession: vi.fn().mockResolvedValue({
        context: { source: 'none' },
        deliveryHistory: [],
        platformStates: [],
        status: 'stopped',
      }),
    };
    const workflowSchedulerService = {
      updateSchedule: vi.fn(),
    };
    const workflowsService = {
      createWorkflow: vi.fn().mockResolvedValue({
        id: recurringWorkflowId,
        schedule: '0 17 * * *',
      }),
      cloneWorkflow: vi.fn().mockResolvedValue({
        id: 'workflow-copy-1',
        isScheduleEnabled: false,
        label: 'System Workflow (Copy)',
        status: 'draft',
      }),
      findAll: vi.fn().mockResolvedValue({ docs: [] }),
      findOne: vi.fn(),
      findOneSelect: delegateFindOneSelect(),
      getWorkflowTemplates: vi.fn().mockResolvedValue([]),
      patch: vi.fn().mockResolvedValue({}),
    };
    const systemWorkflowCatalogService = {
      install: vi.fn().mockResolvedValue({ id: 'installed-system-workflow' }),
      listCatalogForOrganization: vi.fn().mockResolvedValue([]),
    };
    const workflowGenerationService = {
      generateWorkflowFromDescription: vi.fn().mockResolvedValue({
        tokensUsed: 321,
        workflow: {
          description: 'Generated workflow description',
          edges: [{ id: 'edge-1', source: 'node-1', target: 'node-2' }],
          name: 'Generated Workflow',
          nodes: [
            {
              data: {
                config: { actionId: 'postGen', parameters: {} },
                label: 'Start',
              },
              id: 'node-1',
              position: { x: 0, y: 0 },
              type: 'genfeedAction',
            },
            {
              data: {
                config: { actionId: 'postGen', parameters: {} },
                label: 'Finish',
              },
              id: 'node-2',
              position: { x: 240, y: 0 },
              type: 'genfeedAction',
            },
          ],
        },
      }),
    };
    const marketplaceApiClient = {
      getListing: vi.fn(),
      searchListings: vi.fn().mockResolvedValue({ listings: [] }),
    };
    const workflowExecutorService = {
      executeManualWorkflow: vi.fn().mockResolvedValue({
        executionId: 'exec-1',
        status: 'queued',
      }),
    };
    const workflowExecutionsService = {
      findCustomerPage: vi.fn().mockResolvedValue({ docs: [] }),
      findOne: vi.fn().mockResolvedValue(null),
      withCharges: vi.fn(
        async (_organizationId: string, runs: unknown[]) => runs,
      ),
      findOneSelect: delegateFindOneSelect(),
    };
    const trendsService = {
      getTrends: vi.fn().mockResolvedValue([]),
    };
    const aiActionsService = {
      execute: vi.fn().mockResolvedValue({
        result: 'ok',
        tokensUsed: 42,
      }),
    };
    const analyticsService = {
      getOverview: vi.fn().mockResolvedValue({
        avgEngagementRate: 4.3,
        growth: {
          engagement: 12.5,
          posts: 8.1,
          views: 14.2,
        },
        totalEngagement: 345,
        totalPosts: 12,
        totalViews: 4200,
      }),
    };
    const postAnalyticsService = {
      getPostAnalyticsSummary: vi.fn().mockResolvedValue({
        avgEngagementRate: 6.4,
        platforms: {
          INSTAGRAM: {
            engagementRate: 6.4,
            totalComments: 18,
            totalImpressions: null,
            totalLikes: 92,
            totalSaves: 0,
            totalShares: 7,
            totalViews: 1200,
          },
        },
        totalComments: 18,
        totalLikes: 92,
        totalSaves: 0,
        totalShares: 7,
        totalViews: 1200,
      }),
    };
    const contentGeneratorService = {} as never;
    const newslettersService = {
      generateDraft: vi.fn(),
    };
    const videosService = {
      findOne: vi.fn().mockResolvedValue(null),
      findOneSelect: delegateFindOneSelect(),
    };
    const creditsUtilsService = {
      addOrganizationCreditsWithExpiration: vi
        .fn()
        .mockResolvedValue(undefined),
      // Batch generation checks the balance and charges the estimate up
      // front (#2528); keep the balance high and the deduction inert so
      // pricing never blocks the tool-routing behavior under test.
      deductCreditsFromOrganization: vi.fn().mockResolvedValue(undefined),
      getOrganizationCreditsBalance: vi.fn().mockResolvedValue(1_000_000),
      getOrganizationCreditsWithExpiration: vi.fn().mockResolvedValue({
        credits: [],
        totalBalance: 0,
      }),
      releaseReservation: vi.fn().mockResolvedValue(undefined),
      reserveCredits: vi.fn().mockResolvedValue({ id: 'reservation-1' }),
    };
    const turboRunService = {
      approveItems: vi.fn(),
      createTurboRun: vi.fn().mockResolvedValue({
        id: testId('turboRun'),
        status: 'pending',
        totalCount: 10,
      }),
      getTurboRun: vi.fn(),
      getReviewInboxSummary: vi.fn(),
      processTurboRun: vi.fn().mockResolvedValue(undefined),
    };
    const turboRunWorkflowService = {
      queueTurboRun: vi.fn().mockResolvedValue('job-1'),
    };
    const turboRunCreditsService = {
      recordUpfrontCharge: vi.fn().mockResolvedValue(true),
      settleTurboRunCredits: vi.fn().mockResolvedValue({ settledCredits: 0 }),
    };
    const streamPublisher = {
      publishDone: vi.fn().mockResolvedValue(undefined),
      publishError: vi.fn().mockResolvedValue(undefined),
      publishInputRequest: vi.fn().mockResolvedValue(undefined),
      publishReasoning: vi.fn().mockResolvedValue(undefined),
      publishStreamStart: vi.fn().mockResolvedValue(undefined),
      publishToken: vi.fn().mockResolvedValue(undefined),
      publishToolComplete: vi.fn().mockResolvedValue(undefined),
      publishToolProgress: vi.fn().mockResolvedValue(undefined),
      publishToolStart: vi.fn().mockResolvedValue(undefined),
      publishUIBlocks: vi.fn().mockResolvedValue(undefined),
      publishWorkEvent: vi.fn().mockResolvedValue(undefined),
    };
    const credentialsService = {
      find: vi.fn().mockResolvedValue([]),
      findOne: vi.fn(),
      findOneSelect: delegateFindOneSelect(),
      resolveBrandAccount: vi.fn((options: Record<string, unknown>) =>
        credentialsService.findOne(options),
      ),
    };
    const organizationsService = {
      findOne: vi.fn().mockResolvedValue({ onboardingCompleted: false }),
      findOneSelect: delegateFindOneSelect(),
      patch: vi.fn().mockResolvedValue({}),
    };
    const routeRewriteService = new AgentRouteRewriteService(
      loggerService,
      brandsService as never,
      membersService as never,
      organizationsService as never,
    );
    const organizationSettingsService = {
      findOne: vi.fn().mockResolvedValue({
        id: 'settings-1',
        onboardingJourneyMissions: [],
      }),
      findOneSelect: delegateFindOneSelect(),
      getNextRecommendedJourneyMission: vi
        .fn()
        .mockReturnValue('complete_company_info'),
      normalizeJourneyState: vi.fn().mockImplementation(() => [
        {
          completedAt: null,
          id: 'complete_company_info',
          isCompleted: false,
          rewardClaimed: false,
          rewardCredits: 25,
        },
        {
          completedAt: null,
          id: 'connect_social_account',
          isCompleted: false,
          rewardClaimed: false,
          rewardCredits: 10,
        },
        {
          completedAt: null,
          id: 'generate_first_image',
          isCompleted: false,
          rewardClaimed: false,
          rewardCredits: 15,
        },
        {
          completedAt: null,
          id: 'generate_first_video',
          isCompleted: false,
          rewardClaimed: false,
          rewardCredits: 20,
        },
        {
          completedAt: null,
          id: 'publish_first_post',
          isCompleted: false,
          rewardClaimed: false,
          rewardCredits: 30,
        },
      ]),
      patch: vi.fn().mockResolvedValue({}),
    };
    const agentMemoryCaptureService = {
      capture: vi.fn().mockResolvedValue({
        memory: {
          id: 'memory-1',
          content: 'Write concise newsletters with a strong hook.',
          contentType: 'newsletter',
          kind: 'preference',
          scope: 'personal',
          summary: 'Concise newsletter hook preference',
        },
        wroteBrandInsight: false,
        wroteContextMemory: true,
      }),
    };
    const usersService = {
      findOne: vi.fn().mockResolvedValue({ id: 'user-db-1' }),
      findOneSelect: delegateFindOneSelect(),
      patch: vi.fn().mockResolvedValue({}),
      patchAll: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const authProviderService = {
      getUser: vi.fn().mockResolvedValue({
        brandId: testId('brandfallback'),
      }),
      updateUserPublicMetadata: vi.fn().mockResolvedValue({}),
    };
    const agentGoalsService = {
      create: vi.fn().mockResolvedValue({
        currentValue: 250,
        id: 'goal-1',
        label: 'Grow views',
        metric: 'views',
        progressPercent: 25,
        targetValue: 1000,
      }),
      refreshProgress: vi.fn().mockResolvedValue({
        currentValue: 250,
        id: 'goal-1',
        label: 'Grow views',
        metric: 'views',
        progressPercent: 25,
        targetValue: 1000,
      }),
      update: vi.fn().mockResolvedValue({
        currentValue: 400,
        id: 'goal-1',
        label: 'Grow views',
        metric: 'views',
        progressPercent: 40,
        targetValue: 1000,
      }),
    };

    const campaignsService = {
      complete: vi.fn(),
      createScoped: vi.fn(),
      getAnalytics: vi.fn(),
      pause: vi.fn(),
      start: vi.fn(),
    };
    const campaignHandler = new AgentCampaignToolHandler(
      campaignsService as never,
    );
    const livestreamHandler = new AgentLivestreamToolHandler(
      brandsService as never,
      membersService as never,
      botsService as never,
      botsLivestreamService as never,
    );

    const imagesService = {
      findAllByOrganization: vi.fn().mockResolvedValue([]),
      findOne: vi.fn().mockResolvedValue(null),
      findOneSelect: delegateFindOneSelect(),
    };
    const voicesService = {
      findAll: vi.fn().mockResolvedValue({ docs: [] }),
    };
    const contentQualityScorerService = {
      scoreAndTag: vi.fn().mockResolvedValue({
        feedback: ['Solid composition'],
        score: 7,
        status: 'good',
      }),
      scoreContent: vi.fn().mockResolvedValue({
        category: 'good',
        contentType: 'image',
        feedback: ['Solid composition'],
        score: 7,
        suggestions: ['Increase contrast for better readability'],
      }),
    };
    const ingredientsService = {
      findOne: vi.fn().mockResolvedValue(null),
      findOneSelect: delegateFindOneSelect(),
    };
    const articlesService = {
      findOne: vi.fn().mockResolvedValue(null),
      findOneSelect: delegateFindOneSelect(),
    };
    const articleAnalyticsService = {
      getArticleAnalyticsSummary: vi.fn().mockResolvedValue(null),
    };
    const adsResearchService = {
      createRemixWorkflow: vi.fn().mockResolvedValue({
        adPack: {
          assetCreativeBrief: 'Adapt the winning hook for the brand.',
          campaignRecipe: {
            budgetStrategy: 'Paused budget for review.',
            channel: 'youtube',
            objective: 'Conversions',
            placements: ['YouTube Shorts'],
            platform: 'google',
            reviewStatus: 'review_required',
          },
          cta: 'Learn more',
          headlines: ['Brand: Winning YouTube angle'],
          primaryText: 'Lead with proof and clear intent.',
          targetingNotes: 'Target buyers already searching for the problem.',
        },
        reviewRequired: true,
        workflowDescription: 'Review the ad pack before any launch action.',
        workflowId: 'wf-ads-1',
        workflowName: 'Brand Google Ad Remix',
      }),
      generateAdPack: vi.fn().mockResolvedValue({
        assetCreativeBrief: 'Adapt the winning hook for the brand.',
        campaignRecipe: {
          budgetStrategy: 'Paused budget for review.',
          channel: 'youtube',
          objective: 'Conversions',
          placements: ['YouTube Shorts'],
          platform: 'google',
          reviewStatus: 'review_required',
        },
        cta: 'Learn more',
        headlines: ['Brand: Winning YouTube angle'],
        primaryText: 'Lead with proof and clear intent.',
        targetingNotes: 'Target buyers already searching for the problem.',
      }),
      getAdDetail: vi.fn().mockResolvedValue({
        body: 'Lead with immediate proof.',
        campaignName: 'Evergreen search winner',
        channel: 'youtube',
        creative: {
          body: 'Lead with immediate proof.',
          cta: 'Learn more',
          headline: 'Winning YouTube angle',
        },
        explanation: 'The promise is narrow and the proof lands quickly.',
        headline: 'Winning YouTube angle',
        id: 'public-ad-1',
        metrics: {
          ctr: 3.4,
          performanceScore: 91,
          roas: 2.8,
        },
        platform: 'google',
        source: 'public',
        sourceId: 'public-ad-1',
        title: 'Winning YouTube angle',
      }),
      listAds: vi.fn().mockResolvedValue({
        connectedAds: [
          {
            channel: 'youtube',
            explanation: 'Strong intent and clear proof.',
            id: 'connected:google:ad-2',
            metrics: {},
            platform: 'google',
            source: 'my_accounts',
            sourceId: 'ad-2',
            title: 'Connected YouTube ad',
          },
        ],
        filters: {
          industry: 'fitness',
          platform: 'google',
          source: 'all',
        },
        publicAds: [
          {
            channel: 'all',
            explanation: 'Strong problem-solution fit.',
            id: 'public-ad-1',
            metrics: {},
            platform: 'meta',
            source: 'public',
            sourceId: 'public-ad-1',
            title: 'Public niche winner',
          },
        ],
        summary: {
          connectedCount: 1,
          publicCount: 1,
          reviewPolicy: 'All remixes and launch prep remain paused for review.',
          selectedPlatform: 'google',
          selectedSource: 'all',
        },
      }),
      prepareCampaignForReview: vi.fn().mockResolvedValue({
        ad: {
          body: 'Lead with immediate proof.',
          callToAction: 'Learn more',
          headline: 'Winning YouTube angle',
          name: 'Brand Google Ad',
        },
        adPack: {
          assetCreativeBrief: 'Adapt the winning hook for the brand.',
          campaignRecipe: {
            budgetStrategy: 'Paused budget for review.',
            channel: 'youtube',
            objective: 'Conversions',
            placements: ['YouTube Shorts'],
            platform: 'google',
            reviewStatus: 'review_required',
          },
          cta: 'Learn more',
          headlines: ['Brand: Winning YouTube angle'],
          primaryText: 'Lead with proof and clear intent.',
          targetingNotes: 'Target buyers already searching for the problem.',
        },
        adSet: {
          name: 'Brand Audience',
          optimizationGoal: 'Conversions',
          targeting: {},
        },
        campaign: {
          name: 'Brand YouTube Campaign',
          objective: 'Conversions',
          status: 'PAUSED',
        },
        channel: 'youtube',
        notes: ['Human review required before launch.'],
        platform: 'google',
        publishMode: 'paused',
        reviewRequired: true,
        status: 'review_required',
        workflowId: 'wf-ads-1',
        workflowName: 'Brand Google Ad Remix',
      }),
    };
    const instagramInspirationService = {
      createInstagramRemixWorkflow: vi.fn().mockResolvedValue({
        reviewRequired: true,
        source: {
          ownerUsername: 'peer',
          permalink: 'https://www.instagram.com/reel/ABC123/',
          shortcode: 'ABC123',
        },
        status: 'draft',
        workflowDescription: 'Review the remix before generation.',
        workflowId: 'wf-instagram-1',
        workflowName: 'Genfeed Instagram Remix',
      }),
      getInstagramInspirationDetail: vi.fn().mockResolvedValue({
        degraded: false,
        posts: [],
        signals: { formats: [], hooks: [], pacing: [], styles: [] },
        source: 'live',
        username: 'peer',
      }),
      listInstagramInspiration: vi.fn().mockResolvedValue({
        accounts: [],
        degraded: false,
        seeds: ['creatorops'],
        source: 'live',
      }),
    };

    const brandInterviewService = {
      getCompleteness: vi.fn().mockResolvedValue({
        incompleteFieldKeys: ['audience', 'tone'],
        interviewableGapCount: 2,
        overallScore: 40,
      }),
      skipField: vi.fn().mockResolvedValue({
        completenessScore: 45,
        interviewId: 'interview-1',
        isComplete: false,
        nextQuestion: {
          fieldKey: 'tone',
          questionText: "What is your brand's tone?",
        },
        progress: { answeredCount: 1, skippedCount: 1, totalCount: 10 },
        status: 'in_progress',
      }),
      start: vi.fn().mockResolvedValue({
        brandId: testId('org'),
        completenessScore: 40,
        creditsCharged: 10,
        currentQuestion: {
          fieldKey: 'audience',
          questionText: 'Who is your target audience?',
        },
        interviewId: 'interview-1',
        progress: { answeredCount: 0, skippedCount: 0, totalCount: 10 },
        status: 'in_progress',
      }),
      submitAnswer: vi.fn().mockResolvedValue({
        completenessScore: 50,
        interviewId: 'interview-1',
        isComplete: false,
        nextQuestion: {
          fieldKey: 'tone',
          questionText: "What is your brand's tone?",
        },
        progress: { answeredCount: 1, skippedCount: 0, totalCount: 10 },
        status: 'in_progress',
      }),
    };

    const memoryGoalsHandler = new AgentMemoryGoalsToolHandler(
      agentMemoryCaptureService as never,
      agentGoalsService as never,
    );
    const dashboardHandler = new AgentDashboardToolHandler(
      undefined,
      streamPublisher as never,
    );
    const agentScopeContextService = {
      assertConsequentialBoundary: vi.fn().mockResolvedValue(undefined),
      assertResourceBrand: vi.fn(),
    };
    const postRepurposeService = { repurpose: vi.fn() };
    const agentPublishAuditsService = {
      createAudit: vi.fn().mockResolvedValue({ id: 'audit-1' }),
    };
    const publishCacheService = {
      acquireLock: vi.fn(),
      get: vi.fn().mockResolvedValue(null),
      releaseLock: vi.fn(),
      set: vi.fn().mockResolvedValue(true),
    };
    const publishHandler = new AgentPublishToolHandler(
      postGroupsService as never,
      postsService as never,
      loggerService,
      ingredientsService as never,
      credentialsService as never,
      agentScopeContextService as never,
      new AgentRepurposeToolHandler(
        postsService as never,
        loggerService,
        agentScopeContextService as never,
        postRepurposeService as never,
        creditsUtilsService as never,
      ),
      agentPublishAuditsService as never,
      publishCacheService as never,
    );
    const instagramInspirationHandler =
      new AgentInstagramInspirationToolHandler(
        adsResearchService as never,
        brandsService as never,
        membersService as never,
        credentialsService as never,
        instagramInspirationService as never,
      );
    const brandInterviewHandler = new AgentBrandInterviewToolHandler(
      brandInterviewService as never,
    );
    const workspaceHandler = new AgentWorkspaceToolHandler(
      creditsUtilsService as never,
      brandsService as never,
      membersService as never,
      postsService as never,
      { listCharacterMentions: vi.fn().mockResolvedValue([]) } as never,
      presignedUploadService as never,
      { getUsageMetrics: vi.fn() } as never,
      { listLibraryAssets: vi.fn().mockResolvedValue([]) } as never,
    );
    Object.assign(workspaceHandler, {
      brandAccessService: brandAccessFixture(),
    });
    const reviewHandler = new AgentReviewToolHandler(turboRunService as never);
    const adsResearchHandler = new AgentAdsResearchToolHandler(
      adsResearchService as never,
      brandsService as never,
      membersService as never,
    );
    const connectionHandler = new AgentConnectionToolHandler(
      credentialsService as never,
    );
    const trendsHandler = new AgentTrendsToolHandler(
      trendsService as never,
      { listChoices: vi.fn().mockResolvedValue([]) } as never,
      {
        listOutlierPage: vi.fn().mockResolvedValue({
          captionOpenings: null,
          docs: [],
          formats: { analysedCount: 0, groups: [] },
          limit: 10,
          page: 1,
          totalDocs: 0,
        }),
      } as never,
    );
    const generationGateway = {
      generateArticle: vi.fn(),
      generateAvatarVideo: vi.fn(),
      generateImage: vi.fn(),
      generateMusic: vi.fn(),
      generateVideo: vi.fn(),
      generateVoice: vi.fn(),
      mergeVideos: vi.fn(),
      reframeImage: vi.fn(),
      upscaleImage: vi.fn(),
    };
    const twitterService = {
      getTweetById: vi.fn(),
      getUserTimelineByUsername: vi.fn(),
      repostTweet: vi.fn(),
      resolveBrandUserAccessToken: vi.fn(),
      searchRecentTweets: vi.fn(),
    };
    const proactiveHandler = new AgentProactiveToolHandler(
      loggerService,
      postsService as never,
      twitterService as never,
      turboRunService as never,
      undefined,
      undefined,
      undefined,
      brandAccessFixture(),
    );
    const xActionsHandler = new AgentXActionsToolHandler(
      loggerService,
      twitterService as never,
      credentialsService as never,
      turboRunService as never,
    );
    const onboardingCreditGrantsService = {
      captureOnboardingCompletedBestEffort: vi.fn(),
      completeMissions: vi
        .fn()
        .mockImplementation(async (_organizationId: string, ids: string[]) =>
          organizationSettingsService
            .normalizeJourneyState()
            .map((mission: { id: string; isCompleted: boolean }) => ({
              ...mission,
              isCompleted: mission.isCompleted || ids.includes(mission.id),
              rewardClaimed: false,
              rewardCredits: 0,
            })),
        ),
    };
    const onboardingHandler = new AgentOnboardingToolHandler(
      brandsService as never,
      postsService as never,
      onboardingCreditGrantsService as never,
      credentialsService as never,
      imagesService as never,
      organizationsService as never,
      organizationSettingsService as never,
      usersService as never,
      videosService as never,
    );
    const analyticsHandler = new AgentAnalyticsToolHandler(
      postsService as never,
      analyticsService as never,
      postAnalyticsService as never,
      publishHandler,
      ingredientsService as never,
      agentScopeContextService as never,
      articlesService as never,
      articleAnalyticsService as never,
    );
    const workflowCreateService = new AgentWorkflowToolCreateService(
      workflowsService as never,
      brandsService as never,
      membersService as never,
      workflowGenerationService as never,
    );
    const workflowInstallCacheService = {
      acquireLock: vi.fn(),
      get: vi.fn().mockResolvedValue(null),
      releaseLock: vi.fn(),
      set: vi.fn().mockResolvedValue(true),
    };
    const workflowHandler = new AgentWorkflowToolHandler(
      new AgentWorkflowToolInstallService(
        configService as never,
        workflowsService as never,
        brandsService as never,
        membersService as never,
        systemWorkflowCatalogService as never,
        workflowCreateService,
        new AgentWorkflowToolOfficialResolverService(
          systemWorkflowCatalogService as never,
          workflowsService as never,
          marketplaceApiClient as never,
        ),
        workflowSchedulerService as never,
        marketplaceApiClient as never,
        workflowInstallCacheService as never,
      ),
      workflowCreateService,
      new AgentWorkflowToolExecuteService(
        workflowsService as never,
        workflowExecutorService as never,
        workflowSchedulerService as never,
        workflowExecutionsService as never,
        { getWorkflow: vi.fn(), runWorkflow: vi.fn() } as never,
        { readBatchResults: vi.fn().mockResolvedValue(null) } as never,
        { get: vi.fn().mockResolvedValue(undefined) } as never,
        { read: vi.fn().mockResolvedValue(null) } as never,
      ),
      passThroughScheduleAuthority as never,
    );
    const assetGenerationService = new AgentMediaAssetGenerationService(
      loggerService,
      configService as never,
      generationGateway as never,
      onboardingHandler,
      brandsService as never,
      testMediaTaskModel(),
      contentQualityScorerService as never,
    );
    const mediaGenerationHandler = new AgentMediaGenerationToolHandler(
      new AgentMediaTextGenerationService(
        aiActionsService as never,
        contentGeneratorService as never,
        newslettersService as never,
        generationGateway as never,
        brandsService as never,
        membersService as never,
        textGenerationCredits as never,
        {} as never,
        { getSocialGenerationContext: vi.fn().mockResolvedValue([]) } as never,
        {
          resolveBrandedSourceIds: vi
            .fn()
            .mockImplementation(
              async (
                _org: string,
                _brand: string,
                selection: { sourceIds?: string[] } | undefined,
              ) => selection?.sourceIds,
            ),
        } as never,
        { generate: vi.fn() } as never,
        {
          build: vi.fn().mockResolvedValue({
            model: null,
            reasonCode: 'no_brand_rules',
            status: 'none',
          }),
        } as never,
        new AgentWritingModelService(
          testConversationModelChoice(),
          testTextTaskModel(),
        ),
      ),
      assetGenerationService,
      new AgentMediaTurboRunService(
        loggerService,
        brandsService as never,
        membersService as never,
        turboRunWorkflowService as never,
        turboRunService as never,
        credentialsService as never,
        creditsUtilsService as never,
        turboRunCreditsService as never,
      ),
      new AgentMediaTransformService(
        assetGenerationService,
        generationGateway as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      ),
      {
        refusal: vi.fn().mockResolvedValue(null),
        record: vi.fn().mockResolvedValue(undefined),
      } as never,
      { refusal: async () => null } as never,
      { isAvailable: async () => true } as never,
    );
    const qualityHandler = new AgentQualityToolHandler(
      loggerService,
      contentQualityScorerService as never,
      undefined,
      ingredientsService as never,
      {} as never,
      imagesService as never,
    );
    const catalogHandler = new AgentToolCatalogHandler();
    const brandContentHandler = new AgentBrandContentToolHandler(
      loggerService,
      brandsService as never,
      {} as never,
      {} as never,
      {} as never,
      turboRunService as never,
    );
    vi.spyOn(brandContentHandler, 'createBrandFromUrl').mockResolvedValue({
      success: true,
      creditsUsed: 0,
      isBillingDelegated: true,
      data: { brandId: 'brand-1', scanStatus: 'running' },
    });
    vi.spyOn(brandContentHandler, 'getBrandScanStatus').mockResolvedValue({
      success: true,
      creditsUsed: 0,
      isBillingDelegated: true,
      data: { brandId: 'brand-1', scanStatus: 'running' },
    });
    const prepareHandler = new AgentPrepareToolHandler(
      brandsService as never,
      membersService as never,
      workflowsService as never,
      { isAvailable: async () => true } as never,
      { refusal: async () => null } as never,
      organizationSettingsService as never,
      voicesService as never,
    );
    const spawnHandler = new AgentSpawnToolHandler(
      loggerService,
      new AgentToolMutationAuthorizationService(loggerService),
    );

    const systemWorkflowRunner = createWorkflowRunner();
    const approvals = {
      findOwned: vi.fn(),
      findActiveByIdempotencyKey: vi.fn().mockResolvedValue(null),
      claimExecution: vi.fn().mockResolvedValue(true),
      attachResult: vi.fn(),
      // #4672: schedule_post (outbound) is now gated, so a
      // confirmationOrigin: 'thread-ui-action' call claims an approval
      // on the fly the same way an already-gated tool's confirmed click does.
      createPending: vi.fn().mockResolvedValue({
        id: 'schedule-post-approval-1',
        status: 'PENDING',
        toolName: 'schedule_post',
      }),
      resolve: vi.fn().mockResolvedValue(undefined),
    };
    const mutationAuthorizationService =
      new AgentToolMutationAuthorizationService(
        loggerService,
        approvals as never,
        {
          findOne: vi.fn().mockResolvedValue({ mode: threadMode }),
          findOneSelect: delegateFindOneSelect(),
        } as never,
        undefined,
        undefined,
        undefined,
        // Nothing here publishes; the publishing approval specs own that.
        {
          gate: vi.fn(async (_name: string, parameters: unknown) => ({
            approvalParameters: parameters,
            isApprovalRequired: false,
            isChanged: false,
          })),
        } as never,
      );
    const service = new AgentToolExecutorService(
      loggerService,
      routeRewriteService,
      memoryGoalsHandler,
      dashboardHandler,
      publishHandler,
      campaignHandler,
      livestreamHandler,
      instagramInspirationHandler,
      xActionsHandler,
      brandInterviewHandler,
      workspaceHandler,
      connectionHandler,
      trendsHandler,
      proactiveHandler,
      qualityHandler,
      reviewHandler,
      adsResearchHandler,
      onboardingHandler,
      analyticsHandler,
      workflowHandler,
      mediaGenerationHandler,
      catalogHandler,
      brandContentHandler,
      prepareHandler,
      spawnHandler,
      {} as never,
      mutationAuthorizationService,
      agentScopeContextService as never,
      undefined,
      systemWorkflowRunner as never,
    );
    Object.assign(service, {
      brandAccessService: brandAccessFixture(),
      workObjects: { assertReady: vi.fn().mockResolvedValue(undefined) },
      generationSettingsHandler: { handles: vi.fn().mockReturnValue(false) },
      voiceHandler: { handlesList: vi.fn().mockReturnValue(false) },
      avatarTwinHandler: { handlesList: vi.fn().mockReturnValue(false) },
      threadHandler: { handles: vi.fn().mockReturnValue(false) },
    });
    service.onModuleInit();

    const executeApprovedTool = (
      toolName: CuratedActionName,
      parameters: Record<string, unknown>,
      context: ToolExecutionContext,
    ) => {
      approvals.findOwned.mockResolvedValue({
        id: 'approved-test-intent',
        idempotencyKey: buildLogicalWriteKey({
          arguments: parameters,
          organizationId: context.organizationId,
          userId: context.userId,
          threadId: context.threadId,
          scope: context.validatedScope,
          toolName,
        }),
        arguments: parameters,
        isDeleted: false,
        status: 'APPROVED',
        userId: context.userId,
        toolName,
      });
      return service.executeTool(toolName, parameters, {
        ...context,
        approvedApprovalId: 'approved-test-intent',
      });
    };

    return {
      approvals,
      mutationAuthorizationService,
      executeApprovedTool,
      adsResearchService,
      agentScopeContextService,
      agentGoalsService,
      agentMemoryCaptureService,
      aiActionsService,
      brandInterviewService,
      analyticsService,
      turboRunService,
      turboRunWorkflowService,
      botsLivestreamService,
      botsService,
      brandsService,
      membersService,
      authProviderService,
      contentQualityScorerService,
      articleAnalyticsService,
      articlesService,
      credentialsService,
      creditsUtilsService,
      generationGateway,
      systemWorkflowRunner,
      imagesService,
      ingredientsService,
      workflowSchedulerService,
      instagramInspirationHandler,
      instagramInspirationService,
      marketplaceApiClient,
      livestreamBotId: livestreamBotId.toString(),
      loggerService,
      organizationSettingsService,
      organizationsService,
      postAnalyticsService,
      postGroupsService,
      postRepurposeService,
      postsService,
      presignedUploadService,
      publishCacheService,
      recurringWorkflowId,
      service,
      streamPublisher,
      trendsService,
      twitterService,
      usersService,
      videosService,
      voicesService,
      workflowExecutionsService,
      workflowExecutorService,
      workflowGenerationService,
      workflowInstallCacheService,
      workflowsService,
      xActionsHandler,
    };
  };

  it('strips caller quote authority and carries only the matched authorization quote', async () => {
    const { service, mutationAuthorizationService, generationGateway } =
      createService();
    const trusted = approvalGenerationConstraint(testMcpApprovalPricing());
    if (!trusted) throw new Error('test quote unavailable');
    const authorize = vi
      .spyOn(mutationAuthorizationService, 'authorize')
      .mockImplementation(async (_name, _args, context) => {
        expect(context.approvedGenerationQuote).toBeUndefined();
        return {
          kind: 'execute',
          approvalId: 'matched',
          approvedGenerationQuote: trusted,
        };
      });
    generationGateway.generateImage.mockResolvedValue({
      id: 'image',
      url: 'https://example.com/image.png',
    });
    await service.executeTool(
      'generate',
      {
        type: 'image',
        prompt: 'A scene',
        model: 'selected-model',
        harness: false,
      },
      {
        organizationId: 'org-1',
        userId: 'user-1',
        approvedGenerationQuote: { ...trusted, unitCredits: 999 },
        brandId: testId('brand'),
      },
    );
    expect(authorize).toHaveBeenCalled();
    expect(generationGateway.generateImage).toHaveBeenCalledWith(
      expect.objectContaining({ approvedGenerationQuote: trusted }),
    );
  });
  it('records a failed outcome for claimed visual consent without valid pricing', async () => {
    const {
      service,
      mutationAuthorizationService,
      generationGateway,
      approvals,
    } = createService();
    vi.spyOn(mutationAuthorizationService, 'authorize').mockResolvedValue({
      kind: 'execute',
      approvalId: 'legacy',
      approvedGenerationQuote: null,
    });
    const result = await service.executeTool(
      'generate',
      { type: 'image', prompt: 'A scene' },
      { organizationId: 'org-1', userId: 'user-1' },
    );
    expect(result.success).toBe(false);
    expect(generationGateway.generateImage).not.toHaveBeenCalled();
    expect(approvals.attachResult).toHaveBeenCalledWith(
      'legacy',
      'org-1',
      expect.objectContaining({ success: false }),
    );
  });

  it('executes the media/tool gateway under the invocation entry context', async () => {
    const { service, systemWorkflowRunner } = createService();
    const generationEntry = {
      channel: GenerationEntryChannel.API,
      attribution: GenerationEntryAttribution.SERVER_VERIFIED,
    };
    const original = systemWorkflowRunner.runWorkflow.getMockImplementation();
    if (!original) throw new Error('Workflow fixture is missing');
    systemWorkflowRunner.runWorkflow.mockImplementationOnce((request) => {
      expect(getActionOriginContext().generationEntry).toEqual(generationEntry);
      return original(request);
    });
    await service.executeTool(
      'get_review_queue',
      {},
      { organizationId: 'org-1', userId: 'user-1', generationEntry },
    );
    expect(systemWorkflowRunner.runWorkflow).toHaveBeenCalled();
  });

  it('asks for the copy a media kind needs, and has the runner check arguments before storing a run', async () => {
    const { service, systemWorkflowRunner } = createService();

    await service.executeTool(
      'get_brand_context',
      { contentType: 'video' },
      { organizationId: testId('org'), userId: testId('user') },
    );

    expect(systemWorkflowRunner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: 'get_brand_context',
        areParametersCheckedFirst: true,
        inputValues: expect.objectContaining({
          parameters: expect.objectContaining({ contentType: 'video-script' }),
        }),
      }),
    );
  });

  it('enforces an explicit generation mode over the model tool arguments', async () => {
    const { service } = createService();

    const result = await service.executeTool(
      'prepare_generation',
      { generationType: 'video', prompt: 'Launch-day portrait' },
      {
        generationMode: AgentGenerationMode.IMAGE,
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      generationType: 'image',
      prompt: 'Launch-day portrait',
    });
    expect(result.nextActions?.[0]).toEqual(
      expect.objectContaining({ generationType: 'image' }),
    );
  });

  it('should list the live Genfeed tool catalog for operator questions', async () => {
    const { service } = createService();

    const result = await service.executeTool(
      'get_genfeed_tools',
      {
        category: 'workflow',
        includeParameters: true,
        limit: 5,
        query: 'workflow',
        surface: 'mcp',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.creditsUsed).toBe(0);

    const data = result.data as {
      counts: {
        bySurface: Record<string, number>;
        total: number;
      };
      returned: number;
      surface: string;
      tools: Array<{
        category: string;
        name: string;
        parameters?: Record<string, unknown>;
        surfaces: Record<string, boolean>;
      }>;
      truncated: boolean;
    };

    expect(data.surface).toBe('mcp');
    expect(data.returned).toBeLessThanOrEqual(5);
    expect(data.tools.length).toBeGreaterThan(0);
    expect(data.tools.every((tool) => tool.category === 'workflow')).toBe(true);
    expect(data.tools.every((tool) => tool.surfaces.mcp)).toBe(true);
    expect(data.tools.every((tool) => Boolean(tool.parameters))).toBe(true);
    expect(data.counts.bySurface.mcp).toBeGreaterThan(0);
    expect(data.counts.total).toBeGreaterThanOrEqual(data.returned);
    expect(typeof data.truncated).toBe('boolean');
  });

  it('preserves a naive wall time in the publish confirmation preview', async () => {
    const { credentialsService, ingredientsService, service } = createService();

    ingredientsService.findOne.mockResolvedValue({
      id: testId('ingredient'),
      brandId: testId('brand'),
      category: 'image',
    });
    credentialsService.find.mockResolvedValue([
      {
        id: testId('credentiallinkedin1'),
        platform: 'linkedin',
      },
      {
        id: testId('credentialtwitter'),
        platform: 'twitter',
      },
    ]);

    const result = await service.executeTool(
      'create_post',
      {
        caption: 'Ship this now',
        contentId: testId('ingredient'),
        scheduledAt: '2026-07-18T09:00',
      },
      scopedContext(testId('brand')),
    );

    expect(result.success).toBe(true);
    expect(result.creditsUsed).toBe(0);
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        contentId: testId('ingredient'),
        platforms: ['linkedin', 'twitter'],
        scheduledAt: '2026-07-18T09:00',
        textContent: 'Ship this now',
        type: 'publish_post_card',
      }),
    ]);
  });

  it('schedules a canonical release target through the approval-backed scheduler', async () => {
    const { postGroupsService, postsService, service } = createService();
    postsService.findOne.mockResolvedValue({
      brandId: testId('brand'),
      groupId: 'release-1',
      id: 'target-1',
    });

    const result = await service.executeTool(
      'schedule_post',
      {
        postId: 'target-1',
        scheduledAt: '2099-07-18T09:00:00.000Z',
      },
      // #4672: schedule_post is outbound, so it's gated in every mode —
      // confirmationOrigin simulates the confirmed "Generate"-style click
      // that authorizes this exact call, the same way the UI does.
      {
        ...scopedContext(testId('brand')),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        creditsUsed: 1,
        data: expect.objectContaining({
          id: 'target-1',
          releaseId: 'release-1',
          scheduledAt: '2099-07-18T09:00:00.000Z',
        }),
        success: true,
      }),
    );
    expect(postGroupsService.scheduleTarget).toHaveBeenCalledWith(
      testId('org'),
      testId('user'),
      'release-1',
      'target-1',
      '2099-07-18T09:00:00.000Z',
      expect.objectContaining({
        agentContextSource: 'explicit',
        agentContextVersion: 3,
        agentThreadId: testId('thread'),
      }),
    );
    expect(postsService.patch).not.toHaveBeenCalled();
  });

  it('fails closed with a remediation action for a legacy standalone draft', async () => {
    const { postGroupsService, postsService, service } = createService();
    postsService.findOne.mockResolvedValue({
      brandId: testId('brand'),
      id: 'legacy-post-1',
    });

    const result = await service.executeTool(
      'schedule_post',
      {
        postId: 'legacy-post-1',
        scheduledAt: '2099-07-18T09:00:00.000Z',
      },
      {
        ...scopedContext(testId('brand')),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        data: expect.objectContaining({
          requiredAction: 'create_canonical_release',
        }),
        error: expect.stringContaining('legacy standalone draft'),
        nextActions: [
          expect.objectContaining({
            ctas: [{ href: '/publishing/posts', label: 'Open posts' }],
            type: 'schedule_post_card',
          }),
        ],
        success: false,
      }),
    );
    expect(postGroupsService.scheduleTarget).not.toHaveBeenCalled();
    expect(postsService.patch).not.toHaveBeenCalled();
  });

  it('returns an actionable fail-closed result when canonical scheduling validation rejects', async () => {
    const { postGroupsService, postsService, service } = createService();
    postsService.findOne.mockResolvedValue({
      brandId: testId('brand'),
      groupId: 'release-1',
      id: 'target-1',
    });
    postGroupsService.scheduleTarget.mockRejectedValue(
      new BadRequestException('Credential cred-1 is not connected.'),
    );

    const result = await service.executeTool(
      'schedule_post',
      {
        postId: 'target-1',
        scheduledAt: '2099-07-18T09:00:00.000Z',
      },
      {
        ...scopedContext(testId('brand')),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        creditsUsed: 0,
        error: 'Credential cred-1 is not connected.',
        nextActions: [
          expect.objectContaining({
            ctas: [{ href: '/publishing/posts', label: 'Review post setup' }],
            type: 'schedule_post_card',
          }),
        ],
        success: false,
      }),
    );
    expect(postsService.patch).not.toHaveBeenCalled();
  });

  it('repurposes a post deterministically at no credit cost', async () => {
    const { creditsUtilsService, postRepurposeService, postsService, service } =
      createService();
    postsService.findOne.mockResolvedValue({
      brandId: testId('brand'),
      id: 'source-post-1',
    });
    postRepurposeService.repurpose.mockResolvedValue({
      adjustments: [
        {
          code: 'channel_repurpose.caption_truncated',
          message: 'Caption shortened to fit the X (Twitter) limit of 280.',
        },
      ],
      draft: { id: 'repurposed-draft-1' },
    });

    const result = await service.executeTool(
      'repurpose_post',
      {
        mode: 'deterministic',
        platform: 'twitter',
        postId: 'source-post-1',
      },
      scopedContext(testId('brand')),
    );

    expect(result).toEqual(
      expect.objectContaining({
        creditsUsed: 0,
        data: expect.objectContaining({
          id: 'repurposed-draft-1',
          mode: 'deterministic',
          platform: 'twitter',
          status: 'draft',
        }),
        isBillingDelegated: true,
        success: true,
      }),
    );
    expect(postRepurposeService.repurpose).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'deterministic',
        organizationId: testId('org'),
        platform: 'twitter',
        postId: 'source-post-1',
        userId: testId('user'),
      }),
    );
    expect(
      creditsUtilsService.deductCreditsFromOrganization,
    ).not.toHaveBeenCalled();
  });

  it('bills the agent-mode repurpose rewrite and returns the review reference', async () => {
    const { creditsUtilsService, postRepurposeService, postsService, service } =
      createService();
    postsService.findOne.mockResolvedValue({
      brandId: testId('brand'),
      id: 'source-post-1',
    });
    postRepurposeService.repurpose.mockResolvedValue({
      adjustments: [],
      draft: { id: 'repurposed-draft-2' },
      reviewTurboRunId: 'batch-1',
      reviewItemId: 'item-1',
    });

    const result = await service.executeTool(
      'repurpose_post',
      {
        mode: 'agent',
        platform: 'linkedin',
        postId: 'source-post-1',
      },
      scopedContext(testId('brand')),
    );

    expect(result).toEqual(
      expect.objectContaining({
        creditsUsed: 1,
        data: expect.objectContaining({
          id: 'repurposed-draft-2',
          mode: 'agent',
          reviewTurboRunId: 'batch-1',
          reviewItemId: 'item-1',
        }),
        isBillingDelegated: true,
        success: true,
      }),
    );
    expect(
      creditsUtilsService.deductCreditsFromOrganization,
    ).toHaveBeenCalledWith(
      testId('org'),
      testId('user'),
      1,
      expect.stringContaining('source-post-1'),
      ActivitySource.SCRIPT,
      { brandId: testId('brand') },
    );
  });

  it('returns the actionable validation detail when repurposing rejects', async () => {
    const { postRepurposeService, postsService, service } = createService();
    postsService.findOne.mockResolvedValue({
      brandId: testId('brand'),
      id: 'source-post-1',
    });
    postRepurposeService.repurpose.mockRejectedValue(
      new BadRequestException({
        detail: 'X (Twitter) does not support carousel media.',
        title: 'Post cannot be repurposed to this channel',
      }),
    );

    const result = await service.executeTool(
      'repurpose_post',
      {
        mode: 'deterministic',
        platform: 'twitter',
        postId: 'source-post-1',
      },
      scopedContext(testId('brand')),
    );

    expect(result).toEqual(
      expect.objectContaining({
        creditsUsed: 0,
        error: 'X (Twitter) does not support carousel media.',
        success: false,
      }),
    );
  });

  it('withholds internal repurpose failures from model-visible output', async () => {
    const { loggerService, postRepurposeService, postsService, service } =
      createService();
    postsService.findOne.mockResolvedValue({
      brandId: testId('brand'),
      id: 'source-post-1',
    });
    postRepurposeService.repurpose.mockRejectedValue(
      new Error('Prisma connection detail with internal host'),
    );

    const result = await service.executeTool(
      'repurpose_post',
      {
        mode: 'agent',
        platform: 'twitter',
        postId: 'source-post-1',
      },
      scopedContext(testId('brand')),
    );

    expect(result.success).toBe(false);
    expect(result.error).not.toContain('Prisma');
    expect(loggerService.error).toHaveBeenCalledWith(
      expect.stringContaining('Prisma connection detail'),
      'AgentRepurposeToolHandler',
    );
  });

  it('requires postId, platform, and mode before repurposing', async () => {
    const { postRepurposeService, service } = createService();

    const result = await service.executeTool(
      'repurpose_post',
      { platform: 'twitter', postId: 'source-post-1' },
      scopedContext(testId('brand')),
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('mode');
    expect(postRepurposeService.repurpose).not.toHaveBeenCalled();
  });

  it('logs unexpected canonical scheduling failures without exposing internal details', async () => {
    const { loggerService, postGroupsService, postsService, service } =
      createService();
    postsService.findOne.mockResolvedValue({
      brandId: testId('brand'),
      groupId: 'release-1',
      id: 'target-1',
    });
    postGroupsService.scheduleTarget.mockRejectedValue(
      new Error('Prisma connection detail with internal host'),
    );

    const result = await service.executeTool(
      'schedule_post',
      {
        postId: 'target-1',
        scheduledAt: '2099-07-18T09:00:00.000Z',
      },
      {
        ...scopedContext(testId('brand')),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        error: 'The canonical release target could not be scheduled safely.',
        success: false,
      }),
    );
    expect(result.error).not.toContain('Prisma');
    expect(loggerService.error).toHaveBeenCalledWith(
      expect.stringContaining('Prisma connection detail'),
      'AgentPublishToolHandler',
    );
  });

  it('does not expose 5xx HTTP exception details from canonical scheduling', async () => {
    const { loggerService, postGroupsService, postsService, service } =
      createService();
    postsService.findOne.mockResolvedValue({
      brandId: testId('brand'),
      groupId: 'release-1',
      id: 'target-1',
    });
    postGroupsService.scheduleTarget.mockRejectedValue(
      new InternalServerErrorException('Database host is db.internal'),
    );

    const result = await service.executeTool(
      'schedule_post',
      {
        postId: 'target-1',
        scheduledAt: '2099-07-18T09:00:00.000Z',
      },
      {
        ...scopedContext(testId('brand')),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        error: 'The canonical release target could not be scheduled safely.',
        success: false,
      }),
    );
    expect(result.error).not.toContain('db.internal');
    expect(loggerService.error).toHaveBeenCalled();
  });

  it('fails closed when the canonical scheduler omits the scheduled target', async () => {
    const { postGroupsService, postsService, service } = createService();
    postsService.findOne.mockResolvedValue({
      brandId: testId('brand'),
      groupId: 'release-1',
      id: 'target-1',
    });
    postGroupsService.scheduleTarget.mockResolvedValue({
      id: 'release-1',
      organizationId: testId('org'),
      status: ReleaseStatus.SCHEDULED,
      targets: [],
    });

    const result = await service.executeTool(
      'schedule_post',
      {
        postId: 'target-1',
        scheduledAt: '2099-07-18T09:00:00.000Z',
      },
      {
        ...scopedContext(testId('brand')),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        error:
          'Canonical scheduler did not return the scheduled release target.',
        success: false,
      }),
    );
  });

  it('fails closed when the canonical scheduler returns an unscheduled target', async () => {
    const { postGroupsService, postsService, service } = createService();
    postsService.findOne.mockResolvedValue({
      brandId: testId('brand'),
      groupId: 'release-1',
      id: 'target-1',
    });
    postGroupsService.scheduleTarget.mockResolvedValue({
      id: 'release-1',
      organizationId: testId('org'),
      status: ReleaseStatus.DRAFT,
      targets: [
        {
          executionState: 'draft',
          id: 'target-1',
          platform: 'linkedin',
        },
      ],
    });

    const result = await service.executeTool(
      'schedule_post',
      {
        postId: 'target-1',
        scheduledAt: '2099-07-18T09:00:00.000Z',
      },
      {
        ...scopedContext(testId('brand')),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        error:
          'Canonical scheduler did not return the scheduled release target.',
        success: false,
      }),
    );
  });

  it('sanitizes unexpected post lookup failures before canonical scheduling', async () => {
    const { loggerService, postsService, service } = createService();
    postsService.findOne.mockRejectedValue(
      new Error('Post query failed against db.internal'),
    );

    const result = await service.executeTool(
      'schedule_post',
      {
        postId: 'target-1',
        scheduledAt: '2099-07-18T09:00:00.000Z',
      },
      {
        ...scopedContext(testId('brand')),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        error: 'The canonical release target could not be scheduled safely.',
        success: false,
      }),
    );
    expect(result.error).not.toContain('db.internal');
    expect(loggerService.error).toHaveBeenCalled();
  });

  it('rejects invalid schedule timestamps before loading a post', async () => {
    const { postsService, service } = createService();

    const result = await service.executeTool(
      'schedule_post',
      { postId: 'target-1', scheduledAt: 'not-a-date' },
      {
        ...scopedContext(testId('brand')),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        error:
          'scheduledAt must be a valid ISO 8601 date and time with an explicit UTC offset.',
        success: false,
      }),
    );
    expect(postsService.findOne).not.toHaveBeenCalled();
  });

  it('rejects schedule timestamps without an explicit UTC offset', async () => {
    const { postsService, service } = createService();

    const result = await service.executeTool(
      'schedule_post',
      { postId: 'target-1', scheduledAt: '2099-07-18T09:00:00' },
      {
        ...scopedContext(testId('brand')),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        error: expect.stringContaining('explicit UTC offset'),
        success: false,
      }),
    );
    expect(postsService.findOne).not.toHaveBeenCalled();
  });

  it('returns a generic integrations card when connection status has no platform', async () => {
    const { credentialsService, service } = createService();

    const result = await service.executeTool(
      'get_connection_status',
      {},
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(credentialsService.findOne).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect(result.data).toEqual(
      expect.objectContaining({
        connected: false,
        credentialId: null,
        platform: null,
      }),
    );
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        ctas: [
          expect.objectContaining({
            href: '/agent?connect-account=1',
            label: 'Open integrations',
          }),
        ],
        title: 'Choose an integration',
        type: 'oauth_connect_card',
      }),
    ]);
  });

  it('returns a generic integrations card when initiating oauth without a platform', async () => {
    const { service } = createService();

    const result = await service.executeTool(
      'initiate_oauth_connect',
      {},
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.data).toEqual(
      expect.objectContaining({
        platform: null,
        returnTo: '/agent',
      }),
    );
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        ctas: [
          expect.objectContaining({
            href: '/agent?connect-account=1',
            label: 'Open integrations',
          }),
        ],
        title: 'Choose an integration',
        type: 'oauth_connect_card',
      }),
    ]);
  });

  it('scopes organization-level tool hrefs with the active organization slug', async () => {
    const { organizationsService, service } = createService();

    organizationsService.findOne.mockResolvedValueOnce({
      id: testId('org'),
      slug: 'genfeed-ai',
    });

    const result = await service.executeTool(
      'initiate_oauth_connect',
      {},
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.nextActions?.[0].ctas).toEqual([
      expect.objectContaining({
        href: '/genfeed-ai/~/agent?connect-account=1',
        label: 'Open integrations',
      }),
    ]);
  });

  it('scopes brand-level tool hrefs with organization and brand slugs', async () => {
    const { analyticsService, brandsService, organizationsService, service } =
      createService();

    organizationsService.findOne.mockResolvedValueOnce({
      id: testId('org'),
      slug: 'genfeed-ai',
    });
    brandsService.findOne.mockResolvedValueOnce({
      id: testId('goal'),
      slug: 'my-brand',
    });

    const result = await service.executeTool(
      'get_analytics',
      { period: '30d' },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(analyticsService.getOverview).toHaveBeenCalled();
    expect(result.nextActions?.[0].ctas).toEqual([
      expect.objectContaining({
        href: '/genfeed-ai/my-brand/analytics/overview',
        label: 'Open analytics',
      }),
    ]);
  });

  it('lists ads research results and returns an ads card', async () => {
    const { adsResearchService, service } = createService();

    const result = await service.executeTool(
      'get_ads_research',
      {
        industry: 'fitness',
        platform: 'google',
        source: 'all',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(adsResearchService.listAds).toHaveBeenCalled();
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        items: expect.arrayContaining([
          expect.objectContaining({ title: 'Public niche winner' }),
          expect.objectContaining({ title: 'Connected YouTube ad' }),
        ]),
        type: 'ads_search_results_card',
      }),
    ]);
  });

  it('lists posts with the canonical organizationId filter', async () => {
    const { postsService, service } = createService();
    postsService.findAll.mockResolvedValue({ docs: [] });

    const result = await service.executeTool(
      'get_posts',
      { executionState: TargetExecutionState.DRAFT },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(postsService.findAll).toHaveBeenCalledWith(
      {
        include: agentPostPreviewInclude(testId('org')),
        orderBy: { createdAt: -1 },
        where: expect.objectContaining({
          AND: [postRollupExecutionStateFilter(TargetExecutionState.DRAFT)],
          isDeleted: false,
          organizationId: testId('org'),
          parentId: null,
        }),
      },
      { limit: 10 },
    );
  });

  it('returns one post in the list item shape', async () => {
    const { postsService, service } = createService();
    const createdAt = new Date('2026-09-01T00:00:00.000Z');
    const scheduledDate = new Date('2026-09-02T00:00:00.000Z');
    postsService.findOne.mockResolvedValue({
      createdAt,
      credentialId: 'cred-1',
      description: 'Launch note',
      id: 'post-1',
      ingredients: [{ category: 'IMAGE', id: 'asset-1' }],
      label: 'Launch',
      platform: 'instagram',
      publishedAt: null,
      scheduledDate,
      status: 'draft',
      targetExecutionState: TargetExecutionState.SCHEDULED,
      targetValidationState: 'valid',
      updatedAt: createdAt,
    });

    const result = await service.executeTool(
      'get_posts',
      { postId: 'post-1' },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(postsService.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'post-1',
        isDeleted: false,
        organizationId: testId('org'),
      }),
      agentPostPreviewPopulate(testId('org')),
    );
    expect(result.data).toEqual({
      post: {
        brandId: null,
        createdAt: createdAt.toISOString(),
        description: 'Launch note',
        id: 'post-1',
        label: 'Launch',
        media: [
          {
            assetId: 'asset-1',
            ingredientId: 'asset-1',
            kind: 'image',
            order: 0,
            url: null,
          },
        ],
        platform: 'instagram',
        publishedAt: null,
        publishedUrl: null,
        releaseId: null,
        scheduledDate: scheduledDate.toISOString(),
        state: TargetExecutionState.SCHEDULED,
        status: 'draft',
        targets: [
          {
            credentialId: 'cred-1',
            platform: 'instagram',
            scheduledDate: scheduledDate.toISOString(),
            state: TargetExecutionState.SCHEDULED,
            validationState: 'valid',
          },
        ],
        timezone: null,
        updatedAt: createdAt.toISOString(),
      },
    });
  });

  it('rejects get_posts postId combined with list or calendar fields', async () => {
    const { postsService, service } = createService();
    const ctx = { organizationId: testId('org'), userId: testId('user') };

    const withLimit = await service.executeTool(
      'get_posts',
      { limit: 5, postId: 'post-1' },
      ctx,
    );
    const withDays = await service.executeTool(
      'get_posts',
      { days: 7, postId: 'post-1' },
      ctx,
    );
    const calendarWithState = await service.executeTool(
      'get_posts',
      { days: 7, executionState: TargetExecutionState.DRAFT },
      ctx,
    );

    expect(withLimit.success).toBe(false);
    expect(withLimit.error).toContain('postId cannot be combined');
    expect(withDays.success).toBe(false);
    expect(calendarWithState.success).toBe(false);
    expect(postsService.findOne).not.toHaveBeenCalled();
    expect(postsService.findAll).not.toHaveBeenCalled();
  });

  // The API adds `brandId` to a brand-limited key's call that names none.
  it('opens one post for a get_posts call that carries a brand', async () => {
    const { postsService, service } = createService();
    postsService.findOne.mockResolvedValue(null);
    const brandId = testId('brand');

    const result = await service.executeTool(
      'get_posts',
      { brandId, postId: 'post-1' },
      { organizationId: testId('org'), userId: testId('user') },
    );

    expect(result.error).toBe('Post post-1 was not found.');
    expect(postsService.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ brandId, id: 'post-1' }),
      expect.anything(),
    );
  });

  it('rejects an empty get_posts postId instead of listing posts', async () => {
    const { postsService, service } = createService();
    const result = await service.executeTool(
      'get_posts',
      { postId: '' },
      { organizationId: testId('org'), userId: testId('user') },
    );

    expect(result.success).toBe(false);
    expect(postsService.findAll).not.toHaveBeenCalled();
  });

  it('routes get_posts days to the content calendar, which pages with limit and page', async () => {
    const { postsService, service } = createService();
    postsService.findAll.mockResolvedValue({
      docs: [],
      hasNextPage: false,
      totalDocs: 0,
    });
    const ctx = { organizationId: testId('org'), userId: testId('user') };

    const calendar = await service.executeTool(
      'get_posts',
      { days: 3, limit: 5, page: 2, timezone: 'Europe/Malta' },
      ctx,
    );

    // The calendar's own query and counts are covered in
    // agent-proactive-tool-handler.calendar.spec.ts; here the call has to
    // reach it and come back as a calendar, not an error or a plain list.
    expect(calendar.error).toBeUndefined();
    expect(calendar.success).toBe(true);
    expect(calendar.data).toMatchObject({
      days: 3,
      limit: 5,
      page: 2,
      timezone: 'Europe/Malta',
      totalCount: 0,
    });
  });

  it('rejects calendar-only fields in list mode instead of ignoring them', async () => {
    const { postsService, service } = createService();

    const result = await service.executeTool(
      'get_posts',
      { page: 2 },
      { organizationId: testId('org'), userId: testId('user') },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('only apply with days');
    expect(postsService.findAll).not.toHaveBeenCalled();
  });

  it.each(['thread', 'headless MCP'])(
    'reserves a presigned media upload without publishing from %s',
    async (surface) => {
      const { brandsService, presignedUploadService, service } =
        createService();
      brandsService.findOne.mockResolvedValue({ id: testId('brand') });
      presignedUploadService.getPresignedUploadUrl.mockResolvedValue({
        expiresIn: 3600,
        id: 'asset-1',
        publicUrl: 'https://cdn.example.test/images/asset-1',
        s3Key: 'ingredients/images/asset-1',
        uploadMethod: 'PUT',
        uploadUrl: 'https://s3.example.test/upload',
      });

      const result = await service.executeTool(
        'request_media_upload',
        {
          category: 'image',
          contentType: 'image/png',
          filename: 'launch.png',
        },
        surface === 'thread'
          ? scopedContext(testId('brand'))
          : { organizationId: testId('org'), userId: testId('user') },
      );

      expect(result.success).toBe(true);
      expect(presignedUploadService.getPresignedUploadUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId: testId('brand'),
          organizationId: testId('org'),
          userId: testId('user'),
        }),
        expect.objectContaining({
          category: IngredientCategory.IMAGE,
          contentType: 'image/png',
          filename: 'launch.png',
        }),
      );
      expect(result.data).toEqual(
        expect.objectContaining({
          assetId: 'asset-1',
          constraints: expect.objectContaining({
            contentType: 'image/png',
            maxBytes: 10 * 1024 * 1024,
            method: 'PUT',
          }),
          headers: { 'Content-Type': 'image/png' },
          method: 'PUT',
          publicUrl: 'https://cdn.example.test/images/asset-1',
          uploadUrl: 'https://s3.example.test/upload',
        }),
      );
    },
  );

  it('reserves a media upload in the brand the caller names', async () => {
    const { brandsService, presignedUploadService, service } = createService();
    brandsService.findOne.mockImplementation(
      async (query: { AND?: { id?: string }[]; id?: string }) => ({
        id:
          [query, ...(query.AND ?? [])].find(({ id }) => id)?.id ??
          testId('default-brand'),
      }),
    );
    presignedUploadService.getPresignedUploadUrl.mockResolvedValue({
      expiresIn: 3600,
      id: 'asset-1',
      publicUrl: 'https://cdn.example.test/images/asset-1',
      s3Key: 'ingredients/images/asset-1',
      uploadMethod: 'PUT',
      uploadUrl: 'https://s3.example.test/upload',
    });

    const result = await service.executeTool(
      'request_media_upload',
      {
        brandId: testId('named-brand'),
        category: 'image',
        contentType: 'image/png',
        filename: 'launch.png',
      },
      { organizationId: testId('org'), userId: testId('user') },
    );

    expect(result.success).toBe(true);
    expect(presignedUploadService.getPresignedUploadUrl).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: testId('named-brand') }),
      expect.objectContaining({ filename: 'launch.png' }),
    );
  });

  it('finalizes an upload as an asset id scheduled releases accept', async () => {
    const { presignedUploadService, service } = createService();
    presignedUploadService.confirmUpload.mockResolvedValue({
      category: IngredientCategory.IMAGE,
      cdnUrl: 'https://cdn.example.test/images/asset-1',
      id: 'asset-1',
      status: 'UPLOADED',
    });

    const result = await service.executeTool(
      'complete_media_upload',
      { assetId: 'asset-1' },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(presignedUploadService.confirmUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: testId('org'),
        userId: testId('user'),
      }),
      'asset-1',
    );
    expect(result.data).toEqual({
      assetId: 'asset-1',
      contentId: 'asset-1',
      ingredientId: 'asset-1',
      media: [{ assetId: 'asset-1', kind: 'image', order: 0 }],
      status: 'UPLOADED',
      url: 'https://cdn.example.test/images/asset-1',
    });
  });

  it('returns a permanent public URL only when the upload asks for a public image', async () => {
    const { presignedUploadService, service } = createService();
    const confirmed = {
      category: IngredientCategory.IMAGE,
      id: 'asset-2',
      status: 'UPLOADED',
    };
    presignedUploadService.confirmUpload.mockResolvedValue(confirmed);
    presignedUploadService.confirmPublicImageUpload.mockResolvedValue({
      ingredient: confirmed,
      publicUrl: 'https://cdn.genfeed.ai/assets/articles/org/asset-2.png',
    });
    const ctx = { organizationId: testId('org'), userId: testId('user') };

    const privateUpload = await service.executeTool(
      'complete_media_upload',
      { assetId: 'asset-2' },
      ctx,
    );
    const publicUpload = await service.executeTool(
      'complete_media_upload',
      { assetId: 'asset-2', publicImage: true },
      ctx,
    );
    const stringFlag = await service.executeTool(
      'complete_media_upload',
      { assetId: 'asset-2', publicImage: 'true' },
      ctx,
    );

    expect(privateUpload.data).not.toHaveProperty('publicUrl');
    expect(stringFlag.data).not.toHaveProperty('publicUrl');
    expect(publicUpload.data).toMatchObject({
      assetId: 'asset-2',
      publicUrl: 'https://cdn.genfeed.ai/assets/articles/org/asset-2.png',
    });
  });

  it('lists Instagram inspiration for the selected organization brand', async () => {
    const {
      brandsService,
      credentialsService,
      instagramInspirationService,
      service,
    } = createService();
    brandsService.findOne.mockResolvedValueOnce({
      agentConfig: {
        strategy: { topics: ['creator systems'] },
        voice: { audience: ['founders'], hashtags: ['creatorops'] },
      },
      id: testId('goal'),
      label: 'Genfeed',
    });
    credentialsService.findOne.mockResolvedValueOnce({
      externalHandle: 'genfeed',
    });

    const result = await service.executeTool(
      'fetch_instagram_inspiration',
      { sort: 'latest' },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    // #5219: no isSelected filter — resolved via the acting member's
    // currentBrandId (membersService.findOne, mocked to 'brand-1' by default).
    expect(brandsService.findOne).toHaveBeenCalledWith({
      id: 'brand-1',
      organizationId: testId('org'),
    });
    expect(
      instagramInspirationService.listInstagramInspiration,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        brand: expect.objectContaining({
          id: testId('goal'),
          organizationId: testId('org'),
          ownUsername: 'genfeed',
        }),
        sort: 'latest',
      }),
    );
  });

  it('rejects Instagram remix creation when no brand is selected', async () => {
    const { instagramInspirationService, executeApprovedTool } =
      createService();

    const result = await executeApprovedTool(
      'create_instagram_remix_workflow',
      { shortcode: 'ABC123', username: 'peer' },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('No brand is currently selected');
    expect(
      instagramInspirationService.createInstagramRemixWorkflow,
    ).not.toHaveBeenCalled();
  });

  it('rejects an explicit Instagram inspiration brand outside the organization', async () => {
    const { brandsService, instagramInspirationService, service } =
      createService();

    const result = await service.executeTool(
      'fetch_instagram_inspiration',
      { brandId: testId('thread') },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(brandsService.findOne).toHaveBeenCalledWith({
      id: testId('thread'),
      organizationId: testId('org'),
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain(
      'requested brand was not found in this organization',
    );
    expect(
      instagramInspirationService.listInstagramInspiration,
    ).not.toHaveBeenCalled();
  });

  it('creates a review-only Instagram remix workflow for an explicit organization brand', async () => {
    const { brandsService, instagramInspirationService, executeApprovedTool } =
      createService();
    brandsService.findOne.mockResolvedValueOnce({
      id: testId('goal'),
      label: 'Genfeed',
    });

    const result = await executeApprovedTool(
      'create_instagram_remix_workflow',
      {
        brandId: testId('goal'),
        mode: 'remix_concept',
        shortcode: 'ABC123',
        username: 'peer',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(brandsService.findOne).toHaveBeenCalledWith({
      id: testId('goal'),
      organizationId: testId('org'),
    });
    expect(
      instagramInspirationService.createInstagramRemixWorkflow,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'remix_concept',
        shortcode: 'ABC123',
        username: 'peer',
      }),
    );
    expect(result).toMatchObject({
      data: { reviewRequired: true, status: 'draft' },
      success: true,
    });
  });

  it('creates an ad remix workflow and returns a workflow card', async () => {
    const { adsResearchService, executeApprovedTool } = createService();

    const result = await executeApprovedTool(
      'create_ad_remix_workflow',
      {
        adId: 'public-ad-1',
        objective: 'Conversions',
        source: 'public',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(adsResearchService.createRemixWorkflow).toHaveBeenCalled();
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        type: 'workflow_created_card',
        workflowId: 'wf-ads-1',
        workflowName: 'Brand Google Ad Remix',
      }),
    ]);
  });

  it('prepares ad launch review and keeps it in review-required state', async () => {
    const { adsResearchService, service } = createService();

    const result = await service.executeTool(
      'prepare_ad_launch_review',
      {
        adId: 'public-ad-1',
        createWorkflow: true,
        source: 'public',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.requiresConfirmation).toBe(true);
    expect(adsResearchService.prepareCampaignForReview).toHaveBeenCalled();
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        type: 'campaign_launch_prep_card',
      }),
    ]);
  });

  it('publishes accessible content through the canonical release queue after confirmation', async () => {
    const {
      credentialsService,
      ingredientsService,
      postGroupsService,
      postsService,
      publishCacheService,
      service,
    } = createService();

    ingredientsService.findOne.mockResolvedValue({
      id: testId('ingredientvideo'),
      brandId: testId('brandvideo'),
      category: IngredientCategory.VIDEO,
    });
    credentialsService.find.mockResolvedValue([
      {
        id: testId('credentiallinkedin2'),
        platform: 'linkedin',
      },
      {
        id: testId('credentialyoutube'),
        platform: 'youtube',
      },
    ]);
    publishCacheService.get.mockResolvedValueOnce({
      organizationId: testId('org'),
      sourceActionId: 'publish-card-1',
      threadId: testId('thread'),
      toolName: 'create_post',
    });
    const result = await service.executeTool(
      'create_post',
      {
        caption: 'Published from chat',
        contentId: testId('ingredientvideo'),
        platforms: ['linkedin', 'youtube'],
        sourceActionId: 'publish-card-1',
      },
      {
        ...scopedContext(testId('brandvideo')),
        confirmationOrigin: 'thread-ui-action',
        runId: testId('run'),
        strategyId: testId('strategy'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.creditsUsed).toBe(0);
    expect(postGroupsService.create).toHaveBeenCalledWith(
      testId('org'),
      testId('user'),
      expect.objectContaining({
        baseContent: 'Published from chat',
        brandId: testId('brandvideo'),
        media: [
          {
            assetId: testId('ingredientvideo'),
            kind: 'video',
          },
        ],
        status: ReleaseStatus.DRAFT,
        targets: [
          expect.objectContaining({
            credentialId: testId('credentiallinkedin2'),
            platform: 'linkedin',
          }),
          expect.objectContaining({
            credentialId: testId('credentialyoutube'),
            platform: 'youtube',
          }),
        ],
      }),
      expect.stringMatching(/^agent-publish:publish-card-1:[a-f0-9]{64}$/),
      expect.objectContaining({
        workflowExecutionId: testId('run'),
        agentStrategyId: testId('strategy'),
        agentThreadId: testId('thread'),
        source: 'agent',
        sourceActionId: 'publish-card-1',
      }),
    );
    expect(postGroupsService.publishNow).toHaveBeenCalledWith(
      testId('org'),
      testId('user'),
      'release-1',
    );
    expect(postsService.create).not.toHaveBeenCalled();
    expect(postsService.handleYoutubePost).not.toHaveBeenCalled();
    expect(result.data).toMatchObject({
      contentId: testId('ingredientvideo'),
      createdPlatforms: ['linkedin', 'youtube'],
      postIds: ['target-1', 'target-2'],
      totalCreated: 2,
    });
  });

  it('reports a failed publish when the release is blocked by channel readiness', async () => {
    const {
      credentialsService,
      ingredientsService,
      postGroupsService,
      postsService,
      publishCacheService,
      service,
    } = createService();

    ingredientsService.findOne.mockResolvedValue({
      brandId: testId('brandvideo'),
      category: 'image',
      id: testId('ingredientvideo'),
    });
    credentialsService.find.mockResolvedValue([
      {
        id: testId('credentiallinkedin2'),
        platform: 'linkedin',
      },
    ]);
    // The immediate-publish path saves an ungated draft first, so readiness is
    // enforced by publishNow — the agent must surface that rejection, not a
    // queued publish.
    postGroupsService.publishNow.mockRejectedValue(
      new BadRequestException({
        classification: 'expired_credential',
        credentialId: testId('credentiallinkedin2'),
        platform: 'linkedin',
        readinessState: 'blocked',
        title: 'Channel not ready to publish',
      }),
    );

    publishCacheService.get.mockResolvedValueOnce({
      organizationId: testId('org'),
      sourceActionId: 'publish-card-blocked',
      threadId: testId('thread'),
      toolName: 'create_post',
    });

    const result = await service.executeTool(
      'create_post',
      {
        contentId: testId('ingredientvideo'),
        platforms: ['linkedin'],
        sourceActionId: 'publish-card-blocked',
      },
      {
        ...scopedContext(testId('brandvideo')),
        confirmationOrigin: 'thread-ui-action',
        strategyId: testId('strategy'),
      },
    );

    expect(result.success).toBe(false);
    expect(result.data).toBeUndefined();
    expect(postGroupsService.create).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ status: ReleaseStatus.DRAFT }),
      expect.any(String),
      expect.any(Object),
    );
    expect(postGroupsService.publishNow).toHaveBeenCalled();
    expect(postsService.create).not.toHaveBeenCalled();
  });

  it('rejects direct publishing at the executor boundary for an under-scoped API key', async () => {
    const { postGroupsService, postsService, service } = createService();

    await expect(
      service.executeTool(
        'create_post',
        {
          confirmed: true,
          contentId: 42,
          platforms: ['linkedin'],
        },
        {
          ...scopedContext(testId('brandvideo')),
          apiKeyContext: {
            isApiKey: true,
            scopes: [ApiKeyScope.POSTS_DRAFT],
          },
        },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
        requiredScopes: [ApiKeyScope.POSTS_PUBLISH],
      }),
    });
    expect(postGroupsService.create).not.toHaveBeenCalled();
    expect(postGroupsService.publishNow).not.toHaveBeenCalled();
    expect(postsService.create).not.toHaveBeenCalled();
  });

  // An agent turn reaches the executor without the /agent-tools controller, so
  // the scope has to hold here too.
  it.each([
    [
      'its own key context',
      {
        apiKeyContext: { isApiKey: true, scopes: [ApiKeyScope.POSTS_DRAFT] },
      },
    ],
    [
      'only the principal that started the turn',
      {
        initiatingPrincipal: {
          isApiKey: true,
          organizationId: testId('org'),
          scopes: [ApiKeyScope.POSTS_DRAFT],
          userId: testId('user'),
        },
      },
    ],
  ])(
    'refuses to translate a video for a posting key carried as %s',
    async (_label, identity) => {
      const { service } = createService();

      await expect(
        service.executeTool(
          'transform_media',
          { languages: ['es'], operation: 'translate', videoId: 'video-1' },
          { ...scopedContext(testId('brandvideo')), ...identity },
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'API_KEY_SCOPE_REQUIRED' }),
      });
    },
  );

  it('creates a scheduled canonical release without publishing it early', async () => {
    const {
      credentialsService,
      ingredientsService,
      postGroupsService,
      publishCacheService,
      service,
    } = createService();
    ingredientsService.findOne.mockResolvedValue({
      assetLabel: 'promo',
      brandId: testId('brandvideo'),
      category: 'image',
      id: testId('ingredientvideo'),
    });
    credentialsService.find.mockResolvedValue([
      {
        id: testId('credentiallinkedin2'),
        platform: 'instagram',
      },
    ]);
    postGroupsService.create.mockResolvedValueOnce({
      id: 'release-scheduled',
      organizationId: testId('org'),
      status: ReleaseStatus.SCHEDULED,
      targets: [
        {
          executionState: 'scheduled',
          id: 'target-scheduled',
          platform: 'instagram',
        },
      ],
    });
    const expectedScheduledAt = new Date('2026-07-18T09:00').toISOString();
    publishCacheService.get.mockResolvedValueOnce({
      organizationId: testId('org'),
      sourceActionId: 'publish-card-scheduled',
      threadId: testId('thread'),
      toolName: 'create_post',
    });

    const result = await service.executeTool(
      'create_post',
      {
        contentId: testId('ingredientvideo'),
        platforms: ['instagram'],
        scheduledAt: '2026-07-18T09:00',
        sourceActionId: 'publish-card-scheduled',
      },
      {
        ...scopedContext(testId('brandvideo')),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result.success).toBe(true);
    expect(postGroupsService.create).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({
        baseContent: 'promo',
        scheduledDate: expectedScheduledAt,
        status: ReleaseStatus.SCHEDULED,
        targets: [
          expect.objectContaining({
            scheduledDate: expectedScheduledAt,
          }),
        ],
      }),
      expect.stringMatching(
        /^agent-publish:publish-card-scheduled:[a-f0-9]{64}$/,
      ),
      expect.any(Object),
    );
    expect(postGroupsService.publishNow).not.toHaveBeenCalled();
    expect(result.data).toMatchObject({
      postIds: ['target-scheduled'],
      scheduledAt: expectedScheduledAt,
      totalCreated: 1,
    });
  });

  it('reuses the same release idempotency key for an exact confirmed-action retry', async () => {
    const {
      credentialsService,
      ingredientsService,
      postGroupsService,
      publishCacheService,
      service,
    } = createService();
    ingredientsService.findOne.mockResolvedValue({
      brandId: testId('brandvideo'),
      category: 'image',
      id: testId('ingredientvideo'),
    });
    credentialsService.find.mockResolvedValue([
      {
        id: testId('credentiallinkedin2'),
        platform: 'linkedin',
      },
    ]);
    postGroupsService.publishNow.mockResolvedValue({
      id: 'release-1',
      organizationId: testId('org'),
      status: ReleaseStatus.SCHEDULED,
      targets: [
        {
          executionState: 'scheduled',
          id: 'target-1',
          platform: 'linkedin',
        },
      ],
    });
    const parameters = {
      caption: 'Retry-safe caption',
      contentId: testId('ingredientvideo'),
      platforms: ['linkedin'],
      sourceActionId: 'publish-card-retry',
    };
    const context: ToolExecutionContext = {
      ...scopedContext(testId('brandvideo')),
      confirmationOrigin: 'thread-ui-action',
    };
    publishCacheService.get.mockImplementation(async () => ({
      organizationId: testId('org'),
      sourceActionId: 'publish-card-retry',
      threadId: testId('thread'),
      toolName: 'create_post',
    }));

    await service.executeTool('create_post', parameters, context);
    await service.executeTool('create_post', parameters, context);
    publishCacheService.get.mockResolvedValueOnce({
      organizationId: testId('org'),
      sourceActionId: 'publish-card-distinct',
      threadId: testId('thread'),
      toolName: 'create_post',
    });
    await service.executeTool(
      'create_post',
      { ...parameters, sourceActionId: 'publish-card-distinct' },
      context,
    );

    const firstKey = postGroupsService.create.mock.calls[0]?.[3];
    const secondKey = postGroupsService.create.mock.calls[1]?.[3];
    const distinctKey = postGroupsService.create.mock.calls[2]?.[3];
    expect(firstKey).toMatch(/^agent-publish:publish-card-retry:[a-f0-9]{64}$/);
    expect(secondKey).toBe(firstKey);
    expect(distinctKey).not.toBe(firstKey);
  });

  it('fails closed when a confirmed caller omits sourceActionId', async () => {
    const {
      credentialsService,
      ingredientsService,
      postGroupsService,
      service,
    } = createService();
    ingredientsService.findOne.mockResolvedValue({
      brandId: testId('brandvideo'),
      category: 'image',
      id: testId('ingredientvideo'),
    });
    credentialsService.find.mockResolvedValue([
      {
        id: testId('credentiallinkedin2'),
        platform: 'linkedin',
      },
    ]);
    const parameters = {
      caption: 'Deterministic fallback',
      contentId: testId('ingredientvideo'),
      platforms: ['linkedin'],
    };
    const context: ToolExecutionContext = {
      ...scopedContext(testId('brandvideo')),
      confirmationOrigin: 'thread-ui-action',
    };

    const result = await service.executeTool(
      'create_post',
      parameters,
      context,
    );

    expect(result).toEqual(
      expect.objectContaining({
        error:
          'sourceActionId is required to publish confirmed content safely.',
        success: false,
      }),
    );
    expect(postGroupsService.create).not.toHaveBeenCalled();
    expect(postGroupsService.publishNow).not.toHaveBeenCalled();
  });

  it('fails before creating a release when any requested platform is disconnected', async () => {
    const {
      credentialsService,
      ingredientsService,
      postGroupsService,
      publishCacheService,
      service,
    } = createService();
    ingredientsService.findOne.mockResolvedValue({
      brandId: testId('brandvideo'),
      category: 'image',
      id: testId('ingredientvideo'),
    });
    credentialsService.find.mockResolvedValue([
      {
        id: testId('credentiallinkedin2'),
        platform: 'linkedin',
      },
    ]);

    publishCacheService.get.mockResolvedValueOnce({
      organizationId: testId('org'),
      sourceActionId: 'publish-card-missing',
      threadId: testId('thread'),
      toolName: 'create_post',
    });

    const result = await service.executeTool(
      'create_post',
      {
        contentId: testId('ingredientvideo'),
        platforms: ['linkedin', 'instagram'],
        sourceActionId: 'publish-card-missing',
      },
      {
        ...scopedContext(testId('brandvideo')),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        data: expect.objectContaining({
          missingPlatforms: ['instagram'],
        }),
        error: 'Missing connected accounts for: instagram.',
        success: false,
      }),
    );
    expect(postGroupsService.create).not.toHaveBeenCalled();
    expect(postGroupsService.publishNow).not.toHaveBeenCalled();
  });

  it('rejects stale publishing scope before creating post records', async () => {
    const { agentScopeContextService, postsService, service } = createService();
    agentScopeContextService.assertConsequentialBoundary.mockRejectedValue(
      new Error('Agent context is stale.'),
    );

    const result = await service.executeTool(
      'create_post',
      {
        caption: 'Must not publish',
        contentId: testId('ingredientvideo'),
        platforms: ['linkedin'],
      },
      {
        ...scopedContext(testId('brandvideo')),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        error: 'Agent context is stale.',
        success: false,
      }),
    );
    expect(postsService.create).not.toHaveBeenCalled();
  });

  it('returns a post analytics snapshot for the latest related published post', async () => {
    const { ingredientsService, postAnalyticsService, postsService, service } =
      createService();

    ingredientsService.findOne.mockResolvedValue({
      id: testId('ingredientanalytics'),
      brandId: testId('brandanalytics'),
      category: 'image',
    });
    postsService.findAll.mockResolvedValue({
      docs: [{ id: testId('postanalytics') }],
    });

    const result = await service.executeTool(
      'get_analytics',
      {
        contentId: testId('ingredientanalytics'),
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.creditsUsed).toBe(0);
    expect(postAnalyticsService.getPostAnalyticsSummary).toHaveBeenCalledWith(
      testId('postanalytics'),
      testId('org'),
    );
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        title: 'Content analytics snapshot',
        type: 'analytics_snapshot_card',
      }),
    ]);
  });

  it('says the numbers are unavailable when no platform reported on the post', async () => {
    const { ingredientsService, postAnalyticsService, postsService, service } =
      createService();
    ingredientsService.findOne.mockResolvedValue({
      brandId: testId('brandanalytics'),
      category: 'video',
      id: testId('ingredientunmeasured'),
    });
    postsService.findAll.mockResolvedValue({
      docs: [{ id: testId('postunmeasured') }],
    });
    postAnalyticsService.getPostAnalyticsSummary.mockResolvedValueOnce({
      avgEngagementRate: 0,
      platforms: {},
      totalComments: 0,
      totalLikes: 0,
      totalSaves: 0,
      totalShares: 0,
      totalViews: 0,
    });

    const result = await service.executeTool(
      'get_analytics',
      { contentId: testId('ingredientunmeasured') },
      { organizationId: testId('org'), userId: testId('user') },
    );

    expect(result.data).toMatchObject({
      message: expect.stringContaining('unavailable'),
      metricsAvailable: false,
      total: null,
    });
    expect(result.nextActions).toEqual([]);
  });

  it.each(['video', 'image', 'article'])(
    'reports every channel an %s was posted to, and their total',
    async (kind) => {
      const {
        articlesService,
        ingredientsService,
        postAnalyticsService,
        postsService,
        service,
      } = createService();
      const content = {
        brandId: testId('brandchannels'),
        category: kind,
        id: testId('contentchannels'),
      };
      if (kind === 'article') {
        articlesService.findOne.mockResolvedValue(content);
      } else {
        ingredientsService.findOne.mockResolvedValue(content);
      }
      const posts = [
        { id: testId('postx'), platform: 'twitter', views: 100 },
        { id: testId('postinstagram'), platform: 'instagram', views: 900 },
      ];
      // Answers like the database: a page of one holds only the newest post.
      postsService.findAll.mockImplementation(
        async (_query: unknown, { limit }: { limit: number }) => ({
          docs: posts.slice(0, limit),
          totalDocs: posts.length,
        }),
      );
      postAnalyticsService.getPostAnalyticsSummary.mockImplementation(
        async (postId: string) => {
          const post = posts.find(({ id }) => id === postId);
          const counts = {
            totalComments: 1,
            totalImpressions: null,
            totalLikes: 2,
            totalSaves: 0,
            totalShares: 0,
            totalViews: post?.views ?? 0,
          };
          return {
            ...counts,
            avgEngagementRate: 1,
            platforms: {
              [String(post?.platform).toUpperCase()]: {
                ...counts,
                engagementRate: 1,
              },
            },
          };
        },
      );

      const result = await service.executeTool(
        'get_analytics',
        { contentId: content.id },
        { organizationId: testId('org'), userId: testId('user') },
      );

      expect(result.data).toMatchObject({
        channels: [
          { platform: 'twitter', views: 100 },
          { platform: 'instagram', views: 900 },
        ],
        total: { likes: 4, views: 1000 },
      });
      // Only posts of the brand the caller was checked against are read.
      expect(postsService.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            brandId: content.brandId,
            organizationId: testId('org'),
          }),
        }),
        expect.anything(),
      );
    },
  );

  it('rejects direct post analytics outside the validated brand scope', async () => {
    const {
      agentScopeContextService,
      postAnalyticsService,
      postsService,
      service,
    } = createService();
    postsService.findOne.mockResolvedValue({
      brandId: testId('postanalytics'),
      id: testId('postrejected'),
    });
    agentScopeContextService.assertResourceBrand.mockImplementation(
      (_scope: unknown, brandId: string | undefined) => {
        if (brandId !== testId('brandanalytics')) {
          throw new Error(
            'Selected post is outside the validated brand scope.',
          );
        }
      },
    );

    const context = scopedContext(testId('brandanalytics'));
    const result = await service.executeTool(
      'get_analytics',
      { postId: testId('postrejected') },
      context,
    );

    expect(result).toEqual(
      expect.objectContaining({
        error: 'Selected post is outside the validated brand scope.',
        success: false,
      }),
    );
    expect(agentScopeContextService.assertResourceBrand).toHaveBeenCalledWith(
      context.validatedScope,
      testId('postanalytics'),
      'selected post',
    );
    expect(postAnalyticsService.getPostAnalyticsSummary).not.toHaveBeenCalled();
  });

  it('returns post analytics for an article contentId once it has a published post', async () => {
    const {
      articleAnalyticsService,
      articlesService,
      postAnalyticsService,
      postsService,
      service,
    } = createService();

    // Not an ingredient — the id names an article, which lives in its own
    // collection and reaches a post through the `entityArticleId` scalar FK.
    articlesService.findOne.mockResolvedValue({
      id: testId('article1'),
      brandId: testId('brandarticle1'),
    });
    articleAnalyticsService.getArticleAnalyticsSummary.mockResolvedValue({
      avgEngagementRate: 1.2,
      totalComments: 2,
      totalLikes: 5,
      totalViews: 40,
    });
    postsService.findAll.mockResolvedValue({
      docs: [{ id: testId('postarticle1') }],
    });

    const result = await service.executeTool(
      'get_analytics',
      { contentId: testId('article1') },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.creditsUsed).toBe(0);
    expect(postsService.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          entityArticleId: testId('article1'),
          isDeleted: false,
          organizationId: testId('org'),
        }),
      }),
      expect.anything(),
    );
    expect(postAnalyticsService.getPostAnalyticsSummary).toHaveBeenCalledWith(
      testId('postarticle1'),
      testId('org'),
    );
    expect(result.data).toMatchObject({
      articleId: testId('article1'),
      channels: [{ postId: testId('postarticle1') }],
    });
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        title: 'Article analytics snapshot',
        type: 'analytics_snapshot_card',
      }),
    ]);
  });

  it('returns on-site article analytics when the article has no published post', async () => {
    const {
      articleAnalyticsService,
      articlesService,
      postAnalyticsService,
      postsService,
      service,
    } = createService();

    articlesService.findOne.mockResolvedValue({
      id: testId('article2'),
      brandId: testId('brandarticle2'),
    });
    articleAnalyticsService.getArticleAnalyticsSummary.mockResolvedValue({
      avgEngagementRate: 3.5,
      totalComments: 4,
      totalLikes: 11,
      totalViews: 320,
    });
    postsService.findAll.mockResolvedValue({ docs: [] });

    const result = await service.executeTool(
      'get_analytics',
      { contentId: testId('article2') },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(postAnalyticsService.getPostAnalyticsSummary).not.toHaveBeenCalled();
    expect(result.data).toMatchObject({
      articleId: testId('article2'),
      articleSummary: { totalViews: 320 },
    });
    expect(result.nextActions?.[0]).toEqual(
      expect.objectContaining({
        metrics: expect.objectContaining({
          items: expect.arrayContaining([
            expect.objectContaining({ label: 'Views', value: 320 }),
          ]),
        }),
        title: 'Article analytics snapshot',
        type: 'analytics_snapshot_card',
      }),
    );
  });

  it('returns a no-analytics-yet message for an article with neither source', async () => {
    const { articlesService, postsService, service } = createService();

    articlesService.findOne.mockResolvedValue({
      id: testId('article3'),
      brandId: testId('brandarticle3'),
    });
    postsService.findAll.mockResolvedValue({ docs: [] });

    const result = await service.executeTool(
      'get_analytics',
      { contentId: testId('article3') },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      articleId: testId('article3'),
      message:
        'This article has no analytics yet. Publish it to start collecting metrics.',
    });
  });

  it('rejects article analytics outside the validated brand scope', async () => {
    const {
      agentScopeContextService,
      articleAnalyticsService,
      articlesService,
      postAnalyticsService,
      service,
    } = createService();

    articlesService.findOne.mockResolvedValue({
      id: testId('article4'),
      brandId: testId('brandarticle4'),
    });
    agentScopeContextService.assertResourceBrand.mockImplementation(
      (_scope: unknown, brandId: string | undefined) => {
        if (brandId !== testId('brandanalytics')) {
          throw new Error(
            'Selected content is outside the validated brand scope.',
          );
        }
      },
    );

    const context = scopedContext(testId('brandanalytics'));
    const result = await service.executeTool(
      'get_analytics',
      { contentId: testId('article4') },
      context,
    );

    expect(result).toEqual(
      expect.objectContaining({
        error: 'Selected content is outside the validated brand scope.',
        success: false,
      }),
    );
    expect(agentScopeContextService.assertResourceBrand).toHaveBeenCalledWith(
      context.validatedScope,
      testId('brandarticle4'),
      'selected content',
    );
    expect(
      articleAnalyticsService.getArticleAnalyticsSummary,
    ).not.toHaveBeenCalled();
    expect(postAnalyticsService.getPostAnalyticsSummary).not.toHaveBeenCalled();
  });

  it('returns a no-analytics-yet response when content has no published post', async () => {
    const { credentialsService, ingredientsService, postsService, service } =
      createService();

    ingredientsService.findOne.mockResolvedValue({
      id: testId('ingredientnoanalytics'),
      brandId: testId('brandcontent'),
      category: 'image',
    });
    credentialsService.find.mockResolvedValue([
      {
        id: testId('credentialinstagram'),
        platform: 'instagram',
      },
    ]);
    postsService.findAll.mockResolvedValue({ docs: [] });

    const result = await service.executeTool(
      'get_analytics',
      {
        contentId: testId('ingredientnoanalytics'),
      },
      scopedContext(testId('brandcontent')),
    );

    expect(result.success).toBe(true);
    expect(result.creditsUsed).toBe(0);
    expect(result.data).toMatchObject({
      contentId: testId('ingredientnoanalytics'),
      message:
        'This content does not have a published post yet, so analytics are not available.',
    });
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        contentId: testId('ingredientnoanalytics'),
        type: 'publish_post_card',
      }),
    ]);
  });

  it('keeps organization analytics summary responses normalized for chat cards', async () => {
    const { analyticsService, service } = createService();
    analyticsService.getOverview.mockResolvedValueOnce({
      avgEngagementRate: 4.3,
      brandCount: 4,
      growth: { engagement: 12.5, posts: 8.1, views: 14.2 },
      totalEngagement: 345,
      totalPosts: 12,
      totalViews: 4200,
    });

    const result = await service.executeTool(
      'get_analytics',
      { period: '30d' },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.creditsUsed).toBe(0);
    expect(analyticsService.getOverview).toHaveBeenCalled();
    expect(result.data).toMatchObject({
      overview: { organizationBrandCount: 4, totalPosts: 12 },
      period: '30d',
    });
    expect(result.data).not.toHaveProperty('overview.brandCount');
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        metrics: expect.objectContaining({
          items: expect.arrayContaining([
            expect.objectContaining({ label: 'Views', value: 4200 }),
            expect.objectContaining({ label: 'Posts', value: 12 }),
          ]),
        }),
        type: 'analytics_snapshot_card',
      }),
    ]);
  });
  it('reads organization analytics for the assigned brands of the person it acts for', async () => {
    const { analyticsService, service } = createService();
    Object.assign(service, {
      brandAccessService: {
        memberBrandLimit: async () => ({
          brandIds: ['brand-assigned'],
          heldByUserId: testId('user'),
        }),
      },
    });
    let limit: BrandLimit | undefined;
    analyticsService.getOverview.mockImplementationOnce(async () => {
      limit = getFullBrandLimit();
      return { totalPosts: 1 };
    });

    const result = await service.executeTool(
      'get_analytics',
      { period: '30d' },
      { organizationId: testId('org'), userId: testId('user') },
    );

    expect(result.success).toBe(true);
    expect(limit).toMatchObject({
      brandIds: ['brand-assigned'],
      heldByUserId: testId('user'),
    });
  });

  it.each([
    ['capture_memory', undefined],
    ['get_posts', undefined],
    ['get_posts', 'brand-lost'],
  ] as const)(
    'tells a member without a brand whom to ask when %s runs in a thread of brand %s',
    async (toolName, brandId) => {
      const { service } = createService();
      Object.assign(service, {
        brandAccessService: brandAccessFixture(
          asPrismaService({
            member: {
              findFirst: async () => ({
                brands: [],
                role: { key: MemberRole.CREATOR },
              }),
            },
            brand: { findFirst: async () => null },
          }),
        ),
      });
      vi.stubEnv('GENFEED_CLOUD', 'true');
      try {
        const result = await service.executeTool(toolName, {}, {
          brandId,
          organizationId: testId('org'),
          userId: testId('user'),
          validatedScope: { brandId, organizationId: testId('org') },
        } as never);
        expect(result).toMatchObject({
          error:
            'No brand is assigned to you. Ask an owner or admin for access.',
          success: false,
        });
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it.each([
    ['get_posts', {}],
    ['get_analytics', { period: '30d' }],
    ['capture_memory', { content: 'Use short openings.', kind: 'winner' }],
  ] as const)(
    'answers %s in an app chat for a brand the member lacks as for an unknown one',
    async (toolName, parameters) => {
      const brands = [testId('assigned'), testId('sibling')];
      const [assigned, sibling] = brands;
      const { service, systemWorkflowRunner } = createService();
      Object.assign(service, {
        brandAccessService: brandAccessFixture(
          asPrismaService({
            brand: {
              findFirst: async ({
                where: {
                  AND: [reach, { id }],
                },
              }: {
                where: {
                  AND: [{ id?: { in: string[] } }, { id: string }];
                };
              }) =>
                brands.includes(id) && (reach.id?.in.includes(id) ?? true)
                  ? { id }
                  : null,
            },
            member: {
              findFirst: async () => ({
                brands: [{ id: assigned }],
                role: { key: MemberRole.CREATOR },
              }),
            },
          }),
        ),
      });
      const ask = (brandId: string) =>
        service.executeTool(
          toolName,
          { ...parameters, brandId },
          scopedContext(assigned),
        );
      vi.stubEnv('GENFEED_CLOUD', 'true');
      try {
        const refused = await ask(sibling);

        expect(refused).toMatchObject({
          error: 'Brand access denied',
          success: false,
        });
        expect(refused).toEqual(await ask(testId('unknown')));
        expect(systemWorkflowRunner.runWorkflow).not.toHaveBeenCalled();
        // The member's own brand gets past the same check.
        expect((await ask(assigned)).error).not.toBe('Brand access denied');
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it('should capture memory and report routed destinations', async () => {
    const { agentMemoryCaptureService, service } = createService();

    const result = await service.executeTool(
      'capture_memory',
      {
        brandId: testId('goal'),
        content: 'Use short, curiosity-driven newsletter openings.',
        contentType: 'newsletter',
        kind: 'winner',
        saveToContextMemory: true,
        scope: 'brand',
        summary: 'Short curiosity-driven newsletter openings',
        tags: ['newsletter', 'hook'],
      },
      {
        initiatingPrincipal: {
          organizationId: testId('org'),
          userId: testId('user'),
          isApiKey: false,
          scopes: [],
        },
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(agentMemoryCaptureService.capture).toHaveBeenCalled();
    expect(result.data).toEqual(
      expect.objectContaining({
        contentType: 'newsletter',
        destinations: expect.arrayContaining([
          'agent memory',
          'content memory',
        ]),
        kind: 'preference',
        scope: 'personal',
      }),
    );
  });

  it('proposes brand creation without mutating, including when confirmed is spoofed', async () => {
    const { brandsService, service } = createService();

    const result = await service.executeTool(
      'create_brand',
      {
        confirmed: true,
        description: 'Creator focused fitness content',
        handle: '@fitcreator',
        name: 'Fit Creator',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.requiresConfirmation).toBe(true);
    expect(result.nextActions?.[0]).toMatchObject({
      ctas: [
        expect.objectContaining({
          action: 'confirm_create_brand',
          label: 'Confirm create',
        }),
      ],
      data: expect.objectContaining({
        operation: 'create',
        proposal: expect.objectContaining({
          label: 'Fit Creator',
          slug: 'fitcreator',
        }),
      }),
      type: 'brand_identity_confirmation_card',
    });
    expect(brandsService.findOne).not.toHaveBeenCalled();
    expect(brandsService.create).not.toHaveBeenCalled();
  });

  it('creates a confirmed brand with canonical execution identity', async () => {
    const { brandsService, service } = createService();
    brandsService.findOne.mockResolvedValue(null);

    const result = await service.executeTool(
      'create_brand',
      {
        description: 'Creator focused fitness content',
        label: 'Fit Creator',
        organizationId: 'foreign-org',
        slug: 'fit-creator',
        sourceActionId: 'brand-identity-66666666-6666-4666-8666-666666666666',
        userId: 'foreign-user',
      },
      {
        confirmationOrigin: 'thread-ui-action',
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(brandsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        agentConfig: {
          brandIdentityConfirmation: {
            createSourceActionId:
              'brand-identity-66666666-6666-4666-8666-666666666666',
            requestedSlug: 'fit-creator',
            source: 'agent-thread-ui-action',
          },
        },
        organizationId: testId('org'),
        slug: 'fit-creator',
        userId: testId('user'),
      }),
    );
    expect(brandsService.create).not.toHaveBeenCalledWith(
      expect.objectContaining({
        handle: expect.anything(),
        organization: expect.anything(),
      }),
    );
  });

  it('rejects a trusted confirmation origin without persisted source evidence', async () => {
    const { brandsService, service } = createService();

    const createResult = await service.executeTool(
      'create_brand',
      { label: 'Missing Evidence' },
      {
        confirmationOrigin: 'thread-ui-action',
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );
    const renameResult = await service.executeTool(
      'rename_brand',
      { label: 'Missing Evidence' },
      {
        ...scopedContext('brand-1'),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(createResult).toMatchObject({
      error:
        'Confirmed brand identity changes require valid source action evidence.',
      success: false,
    });
    expect(renameResult).toMatchObject({
      error:
        'Confirmed brand identity changes require valid source action evidence.',
      success: false,
    });
    expect(brandsService.findOne).not.toHaveBeenCalled();
    expect(brandsService.create).not.toHaveBeenCalled();
    expect(brandsService.updateIdentityForOrganization).not.toHaveBeenCalled();
  });

  it('recovers a confirmed create retry only from an exact scoped identity match', async () => {
    const { brandsService, service } = createService();
    brandsService.findOne.mockResolvedValue({
      agentConfig: {
        brandIdentityConfirmation: {
          createSourceActionId:
            'brand-identity-77777777-7777-4777-8777-777777777777',
          requestedSlug: 'recovered-brand',
        },
      },
      description: 'Confirmed description',
      id: 'brand-recovered',
      label: 'Recovered Brand',
      organizationId: testId('org'),
      slug: 'recovered-brand',
      userId: testId('user'),
    });

    const result = await service.executeTool(
      'create_brand',
      {
        description: 'Confirmed description',
        label: 'Recovered Brand',
        slug: 'recovered-brand',
        sourceActionId: 'brand-identity-77777777-7777-4777-8777-777777777777',
      },
      {
        ...scopedContext('brand-recovered'),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result).toMatchObject({
      data: {
        brandId: 'brand-recovered',
        created: false,
        recovered: true,
      },
      success: true,
    });
    expect(brandsService.create).not.toHaveBeenCalled();
  });

  it('recovers a suffixed create after a post-create failure without duplicating the brand', async () => {
    const { brandsService, service, videosService } = createService();
    const sourceActionId =
      'brand-identity-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const createdBrand = {
      agentConfig: {
        brandIdentityConfirmation: {
          createSourceActionId: sourceActionId,
          requestedSlug: 'collision-brand',
        },
      },
      description: 'Confirmed description',
      id: 'brand-collision',
      label: 'Collision Brand',
      organizationId: testId('org'),
      slug: 'collision-brand-2',
      userId: testId('user'),
    };
    let created = false;
    brandsService.findCreateByIdentityConfirmationSource.mockImplementation(
      async () => (created ? createdBrand : null),
    );
    brandsService.findOne.mockResolvedValue(null);
    brandsService.create.mockImplementation(async () => {
      created = true;
      return createdBrand;
    });
    vi.spyOn(videosService, 'findOne')
      .mockRejectedValueOnce(new Error('post-create dependency failed'))
      .mockResolvedValue(null);
    const parameters = {
      description: 'Confirmed description',
      label: 'Collision Brand',
      slug: 'collision-brand',
      sourceActionId,
    };
    const context = {
      confirmationOrigin: 'thread-ui-action' as const,
      organizationId: testId('org'),
      userId: testId('user'),
    };

    const first = await service.executeTool(
      'create_brand',
      parameters,
      context,
    );
    const retry = await service.executeTool(
      'create_brand',
      parameters,
      context,
    );

    expect(first).toMatchObject({
      error: 'post-create dependency failed',
      success: false,
    });
    expect(retry).toMatchObject({
      data: {
        brandId: 'brand-collision',
        created: false,
        recovered: true,
        slug: 'collision-brand-2',
      },
      success: true,
    });
    expect(brandsService.create).toHaveBeenCalledTimes(1);
  });

  it('rejects rename when the active thread brand is outside the organization', async () => {
    const { brandsService, service } = createService();
    brandsService.findOne.mockResolvedValue(null);

    const result = await service.executeTool(
      'rename_brand',
      {
        label: 'Renamed Brand',
        slug: 'renamed-brand',
        sourceActionId: 'brand-identity-88888888-8888-4888-8888-888888888888',
      },
      {
        ...scopedContext('foreign-brand'),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result.success).toBe(false);
    expect(brandsService.findOne).toHaveBeenCalledWith({
      id: 'foreign-brand',
      organizationId: testId('org'),
    });
    expect(brandsService.updateIdentityForOrganization).not.toHaveBeenCalled();
  });

  it('renames the confirmed active brand within the validated organization scope', async () => {
    const { brandsService, service } = createService();
    brandsService.findOne.mockResolvedValue({
      description: 'Existing description',
      id: 'brand-1',
      label: 'Old Brand',
      slug: 'old-brand',
    });
    brandsService.updateIdentityForOrganization.mockResolvedValue({
      id: 'brand-1',
    });

    const result = await service.executeTool(
      'rename_brand',
      {
        label: 'Renamed Brand',
        slug: 'renamed-brand',
        sourceActionId: 'brand-identity-99999999-9999-4999-8999-999999999999',
      },
      {
        ...scopedContext('brand-1'),
        confirmationOrigin: 'thread-ui-action',
      },
    );

    expect(result).toMatchObject({
      data: {
        brandId: 'brand-1',
        label: 'Renamed Brand',
        renamed: true,
        slug: 'renamed-brand',
      },
      success: true,
    });
    expect(brandsService.findOne).toHaveBeenCalledWith({
      id: 'brand-1',
      organizationId: testId('org'),
    });
    expect(brandsService.updateIdentityForOrganization).toHaveBeenCalledWith(
      'brand-1',
      testId('org'),
      {
        description: 'Existing description',
        label: 'Renamed Brand',
        slug: 'renamed-brand',
      },
    );
  });

  it('should return onboarding status for required setup milestones', async () => {
    // Provider keys are part of the setup of a self-hosted install only.
    vi.stubEnv('GENFEED_CLOUD', '');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const { postsService, service } = createService();

    const result = await service.executeTool(
      'check_onboarding_status',
      {},
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.data).toEqual(
      expect.objectContaining({
        completionPercent: expect.any(Number),
        isComplete: expect.any(Boolean),
        missions: expect.any(Array),
        providerReadiness: expect.objectContaining({
          configuredProviderCount: expect.any(Number),
          configuredProviders: expect.any(Array),
          isReady: expect.any(Boolean),
        }),
      }),
    );
    expect(result.nextActions?.[0].type).toBe('onboarding_checklist_card');
    expect(postsService.findOne).toHaveBeenCalledWith(
      {
        organizationId: testId('org'),
        ...PUBLISHED_AND_LIVE_WHERE,
      },
      [],
    );
  });

  it('should draft a brand voice profile card for the selected brand', async () => {
    const { brandsService, service } = createService();

    brandsService.findOne.mockResolvedValue({
      agentConfig: { strategy: { platforms: ['linkedin'] } },
      id: 'brand-voice-1',
      label: 'Genfeed',
    });

    const result = await service.executeTool(
      'draft_brand_voice_profile',
      {
        examplesToAvoid: ['generic guru tone'],
        examplesToEmulate: ['April Dunford'],
        offering: 'AI workflow software for operators',
        targetAudience: 'startup operators',
        url: 'https://genfeed.ai',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(brandsService.generateBrandVoice).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-voice-1',
        examplesToAvoid: ['generic guru tone'],
        examplesToEmulate: ['April Dunford'],
        offering: 'AI workflow software for operators',
        targetAudience: 'startup operators',
        url: 'https://genfeed.ai',
      }),
      testId('org'),
    );
    expect(result.nextActions?.[0]).toMatchObject({
      brandId: 'brand-voice-1',
      ctas: [
        expect.objectContaining({
          action: 'confirm_save_brand_voice_profile',
          label: 'Approve and save',
        }),
      ],
      title: 'Brand Voice Draft',
      type: 'brand_voice_profile_card',
    });
    expect(result.nextActions?.[0].data).toEqual(
      expect.objectContaining({
        voiceProfile: expect.objectContaining({
          messagingPillars: ['clarity', 'speed', 'proof'],
          tone: 'confident',
        }),
      }),
    );
  });

  it('should give consecutive same-brand voice drafts distinct action identities', async () => {
    const { brandsService, service } = createService();

    brandsService.findOne.mockResolvedValue({
      agentConfig: { strategy: { platforms: ['linkedin'] } },
      id: 'brand-voice-1',
      label: 'Genfeed',
    });

    const first = await service.executeTool(
      'draft_brand_voice_profile',
      {},
      { organizationId: testId('org'), userId: testId('user') },
    );
    const second = await service.executeTool(
      'draft_brand_voice_profile',
      {},
      { organizationId: testId('org'), userId: testId('user') },
    );
    const firstAction = first.nextActions?.[0];
    const secondAction = second.nextActions?.[0];

    expect(firstAction?.id).toMatch(/^brand-voice-profile-/);
    expect(secondAction?.id).toMatch(/^brand-voice-profile-/);
    expect(secondAction?.id).not.toBe(firstAction?.id);
    expect(firstAction?.ctas?.[0]?.payload).toEqual(
      expect.objectContaining({ sourceActionId: firstAction?.id }),
    );
    expect(secondAction?.ctas?.[0]?.payload).toEqual(
      expect.objectContaining({ sourceActionId: secondAction?.id }),
    );
  });

  it('should persist an approved brand voice profile into brand agent config', async () => {
    const { brandsService, service } = createService();

    brandsService.findOne.mockResolvedValue({
      agentConfig: { strategy: { platforms: ['linkedin'] } },
      id: 'brand-voice-1',
      label: 'Genfeed',
    });

    const result = await service.executeTool(
      'save_brand_voice_profile',
      {
        brandId: 'brand-voice-1',
        voiceProfile: {
          approvedHooks: ['Say the quiet part out loud'],
          audience: ['founders', 'operators'],
          bannedPhrases: ['game-changing AI'],
          canonicalSource: 'founder',
          doNotSoundLike: ['buzzword-heavy'],
          exemplarTexts: ['We ship systems, not vibes'],
          hashtags: ['#genfeed'],
          messagingPillars: ['clarity', 'systems'],
          prompting: {
            conversationStarters: [
              {
                id: 'brand-create-clarity',
                intent: 'create',
                label: 'Create clarity',
                prompt: 'Create three posts about clarity.',
                topic: 'clarity',
              },
            ],
            seeds: [
              {
                angle: 'Practical guide',
                audience: 'founders',
                preferredFormats: ['post'],
                topic: 'clarity',
              },
            ],
          },
          sampleOutput: 'Clear systems create compounding output.',
          strategy: {
            goals: ['Increase qualified leads'],
            topics: ['clarity', 'systems'],
          },
          style: 'direct',
          taglines: ['Ship with signal'],
          tone: 'confident',
          values: ['clarity', 'proof'],
          writingRules: ['Lead with proof'],
        },
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(brandsService.updateAgentConfig).toHaveBeenCalledWith(
      'brand-voice-1',
      testId('org'),
      {
        prompting: {
          conversationStarters: [
            {
              id: 'brand-create-clarity',
              intent: 'create',
              label: 'Create clarity',
              prompt: 'Create three posts about clarity.',
              topic: 'clarity',
            },
          ],
          seeds: [
            {
              angle: 'Practical guide',
              audience: 'founders',
              preferredFormats: ['post'],
              topic: 'clarity',
            },
          ],
        },
        // updateAgentConfig merges strategy keys, so stored platforms stay.
        strategy: {
          goals: ['Increase qualified leads'],
          topics: ['clarity', 'systems'],
        },
        voice: {
          approvedHooks: ['Say the quiet part out loud'],
          audience: ['founders', 'operators'],
          bannedPhrases: ['game-changing AI'],
          canonicalSource: 'founder',
          doNotSoundLike: ['buzzword-heavy'],
          exemplarTexts: ['We ship systems, not vibes'],
          hashtags: ['#genfeed'],
          messagingPillars: ['clarity', 'systems'],
          sampleOutput: 'Clear systems create compounding output.',
          style: 'direct',
          taglines: ['Ship with signal'],
          tone: 'confident',
          values: ['clarity', 'proof'],
          writingRules: ['Lead with proof'],
        },
      },
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        brandId: 'brand-voice-1',
        saved: true,
      }),
    );
  });

  it('should only write voice fields the approved draft provides', async () => {
    const { brandsService, service } = createService();

    brandsService.findOne.mockResolvedValue({
      agentConfig: {
        voice: {
          bannedPhrases: ['synergy'],
          exemplarTexts: ['a line the user curated'],
          tone: 'old tone',
          writingRules: ['user rule'],
        },
      },
      id: 'brand-voice-1',
      label: 'Genfeed',
    });

    const result = await service.executeTool(
      'save_brand_voice_profile',
      {
        brandId: 'brand-voice-1',
        voiceProfile: {
          approvedHooks: [],
          audience: ['founders'],
          bannedPhrases: [],
          doNotSoundLike: [],
          hashtags: [],
          messagingPillars: [],
          sampleOutput: '',
          strategy: { goals: [], topics: [] },
          style: '',
          taglines: [],
          tone: 'blunt',
          values: [],
        },
      },
      { organizationId: testId('org'), userId: testId('user') },
    );

    expect(result.success).toBe(true);
    // Empty lists and strings are omitted so the merge never wipes what the
    // user set in voice settings; missing lists are never sent at all.
    expect(brandsService.updateAgentConfig).toHaveBeenCalledWith(
      'brand-voice-1',
      testId('org'),
      { voice: { audience: ['founders'], tone: 'blunt' } },
    );
  });

  it('should keep verbatim exemplars with commas when saving an approved draft', async () => {
    const { brandsService, service } = createService();

    brandsService.findOne.mockResolvedValue({
      id: 'brand-voice-1',
      label: 'Genfeed',
    });

    await service.executeTool(
      'save_brand_voice_profile',
      {
        brandId: 'brand-voice-1',
        voiceProfile: {
          exemplarTexts: ['nah, ship the boring version first'],
          writingRules: ['Keep replies short, under ~80 characters'],
        },
      },
      { organizationId: testId('org'), userId: testId('user') },
    );

    expect(brandsService.updateAgentConfig).toHaveBeenCalledWith(
      'brand-voice-1',
      testId('org'),
      {
        voice: {
          exemplarTexts: ['nah, ship the boring version first'],
          writingRules: ['Keep replies short, under ~80 characters'],
        },
      },
    );
  });

  it('should pass pasted samples to voice drafting and show the corpus on the card', async () => {
    const { brandsService, service } = createService();

    brandsService.findOne.mockResolvedValue({
      id: 'brand-voice-1',
      label: 'Genfeed',
    });

    const result = await service.executeTool(
      'draft_brand_voice_profile',
      { samples: ['  lol no, ship it friday  ', 'second post'] },
      { organizationId: testId('org'), userId: testId('user') },
    );

    expect(brandsService.generateBrandVoice).toHaveBeenCalledWith(
      expect.objectContaining({
        samples: ['lol no, ship it friday', 'second post'],
      }),
      testId('org'),
    );
    const card = requireUiAction(
      result.nextActions,
      'brand_voice_profile_card',
    );
    expect(card?.description).toContain(
      'Built from own posts: 42 samples (30 replies, 12 original)',
    );
    expect(card?.textContent).toContain(
      'Voice evidence: own posts: 42 samples',
    );
    expect(card?.textContent).toContain('> nah, ship the boring version first');
    expect(card?.textContent).toContain('- Never use em dashes');
    // The corpus summary describes the draft; it is never saved as voice.
    expect(card?.ctas?.[0]?.payload).toEqual(
      expect.objectContaining({
        voiceProfile: expect.not.objectContaining({
          corpus: expect.anything(),
        }),
      }),
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        corpus: expect.objectContaining({ sampleCount: 42 }),
      }),
    );
  });

  it('should tell the user how to fix an empty own-posts corpus on the draft card', async () => {
    const { brandsService, service } = createService();
    const guidance =
      'No posts written by this brand were found. Turn on "Import existing posts" in Settings → Integrations.';

    brandsService.findOne.mockResolvedValue({
      id: 'brand-voice-1',
      label: 'Genfeed',
    });
    brandsService.generateBrandVoice.mockResolvedValueOnce({
      ...(await brandsService.generateBrandVoice.getMockImplementation()?.(
        {},
        testId('org'),
      )),
      corpus: {
        dateRange: null,
        guidance,
        isSufficient: false,
        label: 'no own posts found',
        minimumSampleCount: 10,
        originalCount: 0,
        originCounts: { 'own-account': 0, pasted: 0, 'published-post': 0 },
        platforms: [],
        replyCount: 0,
        sampleCount: 0,
      },
      exemplarTexts: [],
      writingRules: [],
    });

    const result = await service.executeTool(
      'draft_brand_voice_profile',
      {},
      { organizationId: testId('org'), userId: testId('user') },
    );

    const card = requireUiAction(
      result.nextActions,
      'brand_voice_profile_card',
    );
    expect(card?.description).toContain(guidance);
    expect(card?.textContent).toContain(`Heads up: ${guidance}`);
    expect(card?.textContent).toContain(
      'Real posts that capture the voice (verbatim):\nNone found',
    );
  });

  it('should mark publish_first_post as completed in onboarding status when a public post exists', async () => {
    const {
      creditsUtilsService,
      organizationSettingsService,
      postsService,
      service,
    } = createService();

    postsService.findOne.mockResolvedValue({
      id: 'post-1',
      targetExecutionState: TargetExecutionState.PUBLISHED,
    });

    const result = await service.executeTool(
      'check_onboarding_status',
      {},
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.data?.missions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'publish_first_post',
          isCompleted: true,
          rewardClaimed: false,
          rewardCredits: 0,
        }),
      ]),
    );
    expect(result.nextActions?.[0]).toEqual(
      expect.objectContaining({
        checklist: expect.arrayContaining([
          expect.objectContaining({
            id: 'publish_first_post',
            isClaimed: false,
            isCompleted: true,
          }),
        ]),
        type: 'onboarding_checklist_card',
      }),
    );
    expect(organizationSettingsService.patch).not.toHaveBeenCalled();
    expect(
      creditsUtilsService.addOrganizationCreditsWithExpiration,
    ).not.toHaveBeenCalled();
  });

  it('should return ingredient_picker_card with empty library', async () => {
    const { service } = createService();

    const result = await service.executeTool(
      'select_ingredient',
      {},
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.data).toEqual(
      expect.objectContaining({
        count: 0,
        message: 'No media assets found in your library.',
      }),
    );
  });

  it('should return ingredient_picker_card with assets when library has content', async () => {
    const { imagesService, service } = createService();

    imagesService.findAllByOrganization.mockResolvedValue([
      {
        category: IngredientCategory.IMAGE,
        cdnUrl: 'https://cdn.genfeed.ai/images/test.jpg',
        id: testId('content'),
        metadata: { label: 'Test Image' },
      },
      {
        category: IngredientCategory.VIDEO,
        cdnUrl: 'https://cdn.genfeed.ai/videos/test.mp4',
        id: testId('videoasset'),
        metadata: null,
      },
    ]);

    const result = await service.executeTool(
      'select_ingredient',
      { mediaType: 'all' },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.data?.count).toBe(2);
    expect(result.nextActions).toHaveLength(1);
    expect(result.nextActions?.[0].type).toBe('ingredient_picker_card');
    expect(
      requireUiAction(result.nextActions, 'ingredient_picker_card').ingredients,
    ).toHaveLength(2);
    expect(
      requireUiAction(result.nextActions, 'ingredient_picker_card')
        .ingredients?.[0],
    ).toEqual(
      expect.objectContaining({
        id: testId('content'),
        title: 'Test Image',
        type: 'image',
        url: 'https://cdn.genfeed.ai/images/test.jpg',
      }),
    );
    expect(
      requireUiAction(result.nextActions, 'ingredient_picker_card')
        .ingredients?.[1],
    ).toEqual(
      expect.objectContaining({
        id: testId('videoasset'),
        type: 'video',
        url: 'https://cdn.genfeed.ai/videos/test.mp4',
      }),
    );
  });

  it('should filter by mediaType image only', async () => {
    const { imagesService, service } = createService();

    imagesService.findAllByOrganization.mockResolvedValue([
      {
        id: testId('imageasset'),
        category: IngredientCategory.IMAGE,
        cdnUrl: 'https://cdn.genfeed.ai/images/img.jpg',
        metadata: null,
      },
    ]);

    const result = await service.executeTool(
      'select_ingredient',
      { mediaType: 'image' },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(
      requireUiAction(result.nextActions, 'ingredient_picker_card')
        .ingredients?.[0].type,
    ).toBe('image');
    expect(imagesService.findAllByOrganization).toHaveBeenCalledWith(
      testId('org'),
      expect.objectContaining({
        category: expect.objectContaining({ in: [IngredientCategory.IMAGE] }),
      }),
      { createdAt: -1 },
      expect.any(Array),
    );
  });

  it('should complete onboarding and sync claims', async () => {
    const { organizationsService, service, usersService } = createService();

    const result = await service.executeTool(
      'complete_onboarding',
      {},
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(organizationsService.patch).toHaveBeenCalled();
    // genfeedai/genfeed.ai#5311: the false->true transition is claimed
    // atomically via patchAll (isOnboardingCompleted: false in the WHERE
    // clause), not a read-then-write `patch`.
    expect(usersService.patchAll).toHaveBeenCalledWith(
      { id: 'user-db-1', isOnboardingCompleted: false },
      expect.objectContaining({
        isOnboardingCompleted: true,
      }),
    );
    expect(usersService.patch).not.toHaveBeenCalled();
    expect(result.data).toEqual(
      expect.objectContaining({
        onboardingCompleted: true,
        userId: 'user-db-1',
      }),
    );
  });

  it('should return the current selected brand', async () => {
    const { brandsService, service } = createService();

    brandsService.findOne.mockResolvedValue({
      description: 'Brand description',
      handle: 'genfeed',
      id: testId('currentbrand'),
      isActive: true,
      label: 'Genfeed',
      text: 'Publish content. Now.',
    });

    const result = await service.executeTool(
      'get_current_brand',
      {},
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.data).toEqual(
      expect.objectContaining({
        currentBrand: expect.objectContaining({
          description: 'Brand description',
          id: testId('currentbrand'),
          isActive: true,
          label: 'Genfeed',
          name: 'Genfeed',
          slug: '',
          text: 'Publish content. Now.',
        }),
      }),
    );
    // #5219: no isSelected filter — resolved via the acting member's
    // currentBrandId (membersService.findOne, mocked to 'brand-1' by default).
    expect(askedBrand(brandsService.findOne)).toEqual({
      id: 'brand-1',
      organizationId: testId('org'),
    });
  });

  it('should prefer explicit context brandId over isSelected', async () => {
    const { brandsService, service } = createService();

    brandsService.findOne.mockResolvedValue({
      description: 'Scoped brand',
      handle: 'scoped',
      id: testId('entitybb'),
      isActive: true,
      label: 'Scoped',
      text: 'Scoped brand',
    });

    const result = await service.executeTool(
      'get_current_brand',
      {},
      {
        brandId: testId('entitybb'),
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(askedBrand(brandsService.findOne)).toEqual({
      id: testId('entitybb'),
      organizationId: testId('org'),
    });
    expect(brandsService.findOne).not.toHaveBeenCalledWith(
      expect.objectContaining({ isSelected: true }),
    );
  });

  it('should return an error when no selected brand exists', async () => {
    const { brandsService, service } = createService();

    brandsService.findOne.mockResolvedValue(null);

    const result = await service.executeTool(
      'get_current_brand',
      {},
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('No brand is currently selected');
  });

  it('returns a JSON-safe batch approval that passes the workflow output contract', async () => {
    const { turboRunService, service } = createService();
    const result = await service.executeTool(
      'generate_turbo_content',
      { count: 20, platforms: ['instagram', 'twitter', 'linkedin'] },
      {
        hostSupportsApproval: true,
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result).toMatchObject({
      approvalStatus: 'pending',
      creditsUsed: 0,
      requiresConfirmation: true,
      success: true,
    });
    expect(turboRunService.createTurboRun).not.toHaveBeenCalled();
    const action = getActionDefinition('generate_turbo_content');
    const contract = compileActionContract('generate_turbo_content', {
      inputSchema: action?.inputSchema as ActionContractJsonSchema,
      outputSchema: action?.outputSchema as ActionContractJsonSchema,
    });
    expect(() =>
      contract.validateOutput(result, {
        nodeId: 'execute-tool',
        runId: 'run-batch',
        workflowId: 'agent.tool.generate_turbo_content',
        workflowVersionId: 'v1',
      }),
    ).not.toThrow();
    expect(result).toEqual(JSON.parse(JSON.stringify(result)));
  });

  it('should use the selected brand when batch generation omits brandId', async () => {
    const { turboRunService, brandsService, executeApprovedTool } =
      createService();

    brandsService.findOne.mockResolvedValue({
      description: 'Brand description',
      handle: 'genfeed',
      id: testId('currentbrand'),
      isActive: true,
      label: 'Genfeed',
      text: 'Publish content. Now.',
    });

    const result = await executeApprovedTool(
      'generate_turbo_content',
      {
        count: 20,
        platforms: ['instagram', 'twitter', 'linkedin'],
        topics: ['AI content creation'],
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(turboRunService.createTurboRun).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: testId('currentbrand'),
        count: 20,
        platforms: ['instagram', 'twitter', 'linkedin'],
        topics: ['AI content creation'],
      }),
      testId('user'),
      testId('org'),
    );
    // #5219: no isSelected filter — resolved via the acting member's
    // currentBrandId (membersService.findOne, mocked to 'brand-1' by default).
    expect(brandsService.findOne).toHaveBeenCalledWith({
      id: 'brand-1',
      organizationId: testId('org'),
    });
  });

  it('hands an async batch to the workflow queue with its live thread identity', async () => {
    const {
      turboRunService,
      turboRunWorkflowService,
      brandsService,
      executeApprovedTool,
    } = createService();

    brandsService.findOne.mockResolvedValue({
      description: 'Brand description',
      handle: 'genfeed',
      id: testId('currentbrand'),
      isActive: true,
      isSelected: true,
      label: 'Genfeed',
      text: 'Publish content. Now.',
    });

    const result = await executeApprovedTool(
      'generate_turbo_content',
      {
        count: 2,
        platforms: ['instagram'],
        topics: ['launch day'],
      },
      {
        organizationId: testId('org'),
        runId: 'run-1',
        threadId: 'thread-1',
        userId: testId('user'),
        validatedScope: {
          brandId: 'brand-1',
          contextVersion: 1,
          isLegacyFallback: false,
          isVersionExplicit: true,
          organizationId: testId('org'),
          source: 'explicit',
          threadId: 'thread-1',
          userId: testId('user'),
        },
      },
    );

    expect(result.success).toBe(true);
    // Generation runs in the batch workflow now — the tool only reserves credits
    // and hands over the identity the workflow streams progress back through.
    expect(turboRunWorkflowService.queueTurboRun).toHaveBeenCalledWith(
      {
        turboRunId: testId('turboRun'),
        organizationId: testId('org'),
        runId: 'run-1',
        threadId: 'thread-1',
        userId: testId('user'),
      },
      SystemWorkflowDispatchClass.INTERACTIVE,
    );
    expect(turboRunService.processTurboRun).not.toHaveBeenCalled();
  });

  it('should return clipper_workflow_run_card from prepare_clipper_workflow_run', async () => {
    const { service, workflowsService } = createService();

    workflowsService.findAll.mockResolvedValue({
      docs: [
        {
          description: 'Main clip workflow',
          id: testId('clipworkflow'),
          name: 'Clip Workflow',
          status: 'active',
        },
      ],
    });

    const result = await service.executeTool(
      'prepare_clipper_workflow_run',
      {
        durationSeconds: 30,
        mergeGeneratedVideos: true,
        prompt: 'Generate a 30-second landscape clip for X',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.nextActions).toHaveLength(1);
    expect(result.nextActions?.[0].type).toBe('clipper_workflow_run_card');
    expect(
      requireUiAction(result.nextActions, 'clipper_workflow_run_card')
        .workflowId,
    ).toBe(testId('clipworkflow'));
    expect(
      requireUiAction(result.nextActions, 'clipper_workflow_run_card')
        .clipperRun,
    ).toEqual(
      expect.objectContaining({
        durationSeconds: 30,
        format: 'landscape',
        mergeGeneratedVideos: true,
      }),
    );
  });

  it('should resolve brand HeyGen defaults for prepare_clipper_workflow_run', async () => {
    const { brandsService, service, workflowsService } = createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      agentConfig: {
        heygenAvatarId: 'brand-avatar-1',
        heygenVoiceId: 'brand-voice-1',
      },
    });
    workflowsService.findAll.mockResolvedValue({ docs: [] });

    const result = await service.executeTool(
      'prepare_clipper_workflow_run',
      {
        prompt: 'Generate a defaulted clip',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    const action = requireUiAction(
      result.nextActions,
      'clipper_workflow_run_card',
    );
    expect(action?.clipperRun?.identity).toEqual(
      expect.objectContaining({
        avatarId: 'brand-avatar-1',
        isComplete: true,
        source: 'brand',
        voiceId: 'brand-voice-1',
      }),
    );
    expect(action?.clipperRun?.inputValues).toEqual(
      expect.objectContaining({
        avatarId: 'brand-avatar-1',
        heygenAvatarId: 'brand-avatar-1',
        heygenVoiceId: 'brand-voice-1',
        identityStatus: 'ready',
        voiceId: 'brand-voice-1',
      }),
    );
    expect(action?.clipperRunState).toEqual(
      expect.objectContaining({
        identity: expect.objectContaining({
          avatarId: 'brand-avatar-1',
          voiceId: 'brand-voice-1',
        }),
      }),
    );
  });

  it('should merge brand avatar with organization HeyGen voice fallback', async () => {
    const {
      brandsService,
      organizationSettingsService,
      service,
      workflowsService,
    } = createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      agentConfig: {
        heygenAvatarId: 'brand-avatar-2',
      },
    });
    organizationSettingsService.findOne.mockResolvedValue({
      id: 'settings-1',
      defaultVoiceRef: {
        externalVoiceId: 'org-heygen-voice-2',
        provider: 'heygen',
        source: 'catalog',
      },
    });
    workflowsService.findAll.mockResolvedValue({ docs: [] });

    const result = await service.executeTool(
      'prepare_clipper_workflow_run',
      {
        prompt: 'Generate a mixed-default clip',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    const identity = requireUiAction(
      result.nextActions,
      'clipper_workflow_run_card',
    ).clipperRun?.identity;
    expect(identity).toEqual(
      expect.objectContaining({
        avatarId: 'brand-avatar-2',
        isComplete: true,
        source: 'brand',
        voiceId: 'org-heygen-voice-2',
      }),
    );
  });

  it('should surface missing clip identity defaults before generation', async () => {
    const { brandsService, service, workflowsService } = createService();

    brandsService.findOne.mockResolvedValue(null);
    workflowsService.findAll.mockResolvedValue({ docs: [] });

    const result = await service.executeTool(
      'prepare_clipper_workflow_run',
      {
        prompt: 'Generate a clip without defaults',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    const action = requireUiAction(
      result.nextActions,
      'clipper_workflow_run_card',
    );
    expect(action?.description).toContain(
      'Clip identity defaults are incomplete',
    );
    expect(action?.clipperRun?.identity).toEqual(
      expect.objectContaining({
        isComplete: false,
        missing: ['avatar', 'voice'],
        source: 'missing',
      }),
    );
    expect(action?.clipperRun?.inputValues).toEqual(
      expect.objectContaining({
        identityStatus: 'missing_identity',
        missingIdentity: ['avatar', 'voice'],
      }),
    );
  });

  it('should sanitize colon-prefixed batch ids for get_review_queue and return a conversation card', async () => {
    const { turboRunService, service } = createService();
    turboRunService.getTurboRun = vi.fn().mockResolvedValue({
      id: testId('batchreview'),
      items: [
        {
          id: testId('reviewitem'),
          caption: 'Spring menu <b>launch</b>',
          format: 'image',
          platform: 'instagram',
          reviewDecision: undefined,
          status: TurboRunItemStatus.PENDING,
        },
        {
          id: testId('reviewitemapproved'),
          format: 'image',
          platform: 'linkedin',
          reviewDecision: 'approved',
          status: TurboRunItemStatus.COMPLETED,
        },
      ],
      status: TurboRunStatus.PROCESSING,
      totalCount: 2,
    });

    const result = await service.executeTool(
      'get_review_queue',
      {
        turboRunId: `:${testId('batchreview')}`,
        limit: 25,
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      items: [
        expect.objectContaining({ reviewDecision: 'unset' }),
        expect.objectContaining({ reviewDecision: 'approved' }),
      ],
    });
    expect(turboRunService.getTurboRun).toHaveBeenCalledWith(
      testId('batchreview'),
      testId('org'),
    );
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        id: `review-queue-${testId('batchreview')}`,
        items: [
          expect.objectContaining({
            details: ['Image', 'Being made'],
            href: expect.stringContaining(testId('reviewitem')),
            platform: 'instagram',
            title: 'Spring menu launch',
          }),
          expect.objectContaining({
            details: ['Image', 'Approved'],
            platform: 'linkedin',
            title: 'No caption yet',
          }),
        ],
        primaryCta: {
          href: `/publishing/approvals/${testId('batchreview')}?filter=ready`,
          label: 'Open reviews',
        },
        status: 'completed',
        summaryText: '2 posts in this batch, 0 ready for review.',
        title: 'Posts to review',
        type: 'completion_summary_card',
      }),
    ]);
  });

  it('falls back to the review inbox when get_review_queue gets a placeholder turboRunId', async () => {
    const { turboRunService, service } = createService();
    turboRunService.getTurboRun = vi.fn();
    turboRunService.getReviewInboxSummary = vi.fn().mockResolvedValue({
      approvedCount: 0,
      changesRequestedCount: 0,
      pendingCount: 1,
      readyCount: 2,
      recentItems: [
        {
          turboRunId: testId('batchreview'),
          createdAt: '2026-08-09T20:00:00.000Z',
          format: 'image',
          id: testId('reviewitem'),
          platform: 'instagram',
          reviewDecision: 'unset',
          status: 'completed',
          summary: 'Ready for review',
        },
      ],
      rejectedCount: 0,
    });

    const result = await service.executeTool(
      'get_review_queue',
      {
        turboRunId: 'pending',
        limit: 10,
      },
      {
        brandId: testId('currentbrand'),
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.error).toBeUndefined();
    expect(turboRunService.getTurboRun).not.toHaveBeenCalled();
    expect(turboRunService.getReviewInboxSummary).toHaveBeenCalledWith(
      testId('org'),
      testId('currentbrand'),
      10,
    );
    expect(result.data).toMatchObject({
      note: 'That Turbo run id was not valid, so this is the full queue.',
      pendingCount: 1,
      readyCount: 2,
      scope: 'brand',
    });
    expect(result.nextActions?.[0]).toMatchObject({
      primaryCta: {
        href: '/publishing/approvals?filter=ready',
        label: 'Open reviews',
      },
      items: [{ details: ['Image'], title: 'Ready for review' }],
      summaryText: '2 posts ready for review and 1 still being made.',
      title: 'Posts to review',
      type: 'completion_summary_card',
    });
  });

  it('loads the review inbox when get_review_queue is called without a turboRunId', async () => {
    const { turboRunService, service } = createService();
    turboRunService.getReviewInboxSummary = vi.fn().mockResolvedValue({
      approvedCount: 0,
      changesRequestedCount: 0,
      pendingCount: 0,
      readyCount: 0,
      recentItems: [],
      rejectedCount: 0,
    });

    const result = await service.executeTool(
      'get_review_queue',
      {},
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(turboRunService.getReviewInboxSummary).toHaveBeenCalledWith(
      testId('org'),
      undefined,
      20,
    );
    expect(
      requireUiAction(result.nextActions, 'completion_summary_card')
        .summaryText,
    ).toContain('Nothing is waiting for review right now.');
  });

  it('never treats a model tool call as publish approval', async () => {
    const { turboRunService, service } = createService();

    const result = await service.executeTool(
      'review_turbo_items',
      {
        action: 'approve',
        turboRunId: testId('batchmodel'),
        itemIds: [testId('itemmodel')],
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('cannot grant publish approval');
    expect(turboRunService.approveItems).not.toHaveBeenCalled();
    expect(
      requireUiAction(result.nextActions, 'completion_summary_card').primaryCta,
    ).toEqual({
      href: `/publishing/approvals/${testId('batchmodel')}?filter=ready`,
      label: 'Review exact versions',
    });
  });

  it('should create a workflow-backed recurring automation via create_workflow', async () => {
    const { brandsService, recurringWorkflowId, service, workflowsService } =
      createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      isSelected: true,
      label: 'Genfeed',
    });

    const result = await service.executeTool(
      'create_workflow',
      {
        contentType: 'image',
        prompt: 'Generate an alternative to this Instagram carousel every day',
        schedule: '0 17 * * *',
        timezone: 'Europe/Malta',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(workflowsService.createWorkflow).toHaveBeenCalledWith(
      testId('user'),
      testId('org'),
      expect.objectContaining({
        brandId: expect.any(String),
        isScheduleEnabled: true,
        nodes: [
          expect.objectContaining({
            data: expect.objectContaining({
              config: expect.objectContaining({ actionId: 'imageGen' }),
            }),
            type: 'genfeedAction',
          }),
        ],
        schedule: '0 17 * * *',
        timezone: 'Europe/Malta',
      }),
      undefined,
      undefined,
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        brandId: testId('currentbrand'),
        editorUrl: `/automation/workflows/${recurringWorkflowId}`,
        schedule: '0 17 * * *',
        timezone: 'Europe/Malta',
        workflowId: recurringWorkflowId,
      }),
    );
    expect(result.nextActions?.[0]).toEqual(
      expect.objectContaining({
        type: 'workflow_created_card',
        workflowId: recurringWorkflowId,
        workflowName: expect.stringContaining('automation'),
      }),
    );
  });

  it('returns the live topics as chips when there is no outlier post', async () => {
    const { service, trendsService } = createService();
    const updatedAt = new Date(Date.now() - 2 * 3_600_000);

    trendsService.getTrends.mockResolvedValue([
      {
        id: 'trend-1',
        platform: 'tiktok',
        topic: 'Founder confession hooks',
        updatedAt,
        viralityScore: 91.2,
      },
      {
        id: 'trend-2',
        platform: 'tiktok',
        topic: 'Behind-the-scenes product build',
        updatedAt,
        viralityScore: 77.8,
      },
    ]);

    const result = await service.executeTool(
      'get_trends',
      { platform: 'tiktok' },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(trendsService.getTrends).toHaveBeenCalledWith(
      undefined,
      undefined,
      'tiktok',
      { allowFetchIfMissing: false },
    );
    expect(trendsService.getTrends).toHaveBeenCalledTimes(1);
    expect(result.data).toEqual({
      count: 2,
      newestUpdatedAt: updatedAt.toISOString(),
      captionOpenings: null,
      topicScope:
        'Cached market topics refreshed within the window, including last-good results.',
      note: 'The organization has no brand, so this is the shared market feed, not a niche.',
      captionOpeningsNote:
        'Select one outlierNiche to compare caption openings.',
      formats: { analysedCount: 0, groups: [] },
      formatsNote: expect.stringContaining('no format appears across 3'),
      outlierPaging: { niche: null, page: 1, pageSize: 10, total: 0 },
      outliers: [],
      relevance: 'market',
      timeframe: '24h',
      trends: [
        {
          id: 'trend-1',
          platform: 'tiktok',
          score: 91.2,
          topic: 'Founder confession hooks',
          updatedAt: updatedAt.toISOString(),
        },
        {
          id: 'trend-2',
          platform: 'tiktok',
          score: 77.8,
          topic: 'Behind-the-scenes product build',
          updatedAt: updatedAt.toISOString(),
        },
      ],
    });
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^trends-tiktok-/),
        emptyText:
          'No post to show yet. These topics are moving on TikTok now.',
        posts: [],
        primaryCta: {
          href: '/discovery/trends?source=trends&relevance=market',
          label: 'Open trends',
        },
        title: 'Trends on TikTok',
        topics: [
          { label: 'Founder confession hooks', platform: 'tiktok' },
          { label: 'Behind-the-scenes product build', platform: 'tiktok' },
        ],
        type: 'post_list_card',
      }),
    ]);
  });

  it('should keep get_trends cache-only when a live fallback would return data', async () => {
    const { service, trendsService } = createService();

    trendsService.getTrends.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        id: 'trend-3',
        platform: 'youtube',
        score: 88.4,
        topic: 'Creator teardown format',
      },
    ]);

    const result = await service.executeTool(
      'get_trends',
      { platform: 'youtube' },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(trendsService.getTrends).toHaveBeenCalledTimes(1);
    expect(trendsService.getTrends).toHaveBeenCalledWith(
      undefined,
      undefined,
      'youtube',
      { allowFetchIfMissing: false },
    );
    expect(result.data).toEqual({
      count: 0,
      newestUpdatedAt: null,
      captionOpenings: null,
      topicScope:
        'Cached market topics refreshed within the window, including last-good results.',
      note: 'The organization has no brand, so this is the shared market feed, not a niche.',
      captionOpeningsNote: 'The outlier library does not cover this platform.',
      formats: null,
      outliers: [],
      relevance: 'market',
      timeframe: '24h',
      trends: [],
    });
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^trends-youtube-/),
        emptyText:
          'Nothing new in the last 24 hours. Open trends to change the niche or the platform.',
        posts: [],
        title: 'Trends on YouTube',
        topics: [],
        type: 'post_list_card',
      }),
    ]);
  });

  it('returns an empty trends card when there is no post and no topic', async () => {
    const { service, trendsService } = createService();

    trendsService.getTrends.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    const result = await service.executeTool(
      'get_trends',
      { platform: 'tiktok' },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(trendsService.getTrends).toHaveBeenCalledTimes(1);
    expect(trendsService.getTrends).toHaveBeenCalledWith(
      undefined,
      undefined,
      'tiktok',
      { allowFetchIfMissing: false },
    );
    expect(result.data).toEqual({
      count: 0,
      newestUpdatedAt: null,
      captionOpenings: null,
      topicScope:
        'Cached market topics refreshed within the window, including last-good results.',
      note: 'The organization has no brand, so this is the shared market feed, not a niche.',
      captionOpeningsNote:
        'Select one outlierNiche to compare caption openings.',
      formats: { analysedCount: 0, groups: [] },
      formatsNote: expect.stringContaining('no format appears across 3'),
      outlierPaging: { niche: null, page: 1, pageSize: 10, total: 0 },
      outliers: [],
      relevance: 'market',
      timeframe: '24h',
      trends: [],
    });
    expect(result.nextActions).toEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^trends-tiktok-/),
        emptyText:
          'Nothing new in the last 24 hours. Open trends to change the niche or the platform.',
        posts: [],
        primaryCta: {
          href: '/discovery/trends?source=trends&relevance=market',
          label: 'Open trends',
        },
        title: 'Trends on TikTok',
        topics: [],
        type: 'post_list_card',
      }),
    ]);
  });

  it('should create a workflow directly with graph payload and workflow-created card', async () => {
    const {
      brandsService,
      organizationsService,
      recurringWorkflowId,
      service,
      workflowsService,
    } = createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      isSelected: true,
      label: 'Genfeed',
      slug: 'genfeed',
    });
    organizationsService.findOne.mockResolvedValueOnce({
      id: testId('org'),
      slug: 'genfeed-ai',
    });

    const result = await service.executeTool(
      'create_workflow',
      {
        description: 'Create a weekly content planning workflow',
        edges: [
          {
            id: 'edge-1',
            source: 'plan',
            target: 'draft',
          },
        ],
        inputVariables: [
          {
            key: 'topic',
            label: 'Topic',
            type: 'text',
          },
        ],
        isScheduleEnabled: true,
        label: 'Weekly Content Planner',
        metadata: {
          source: 'agent-test',
        },
        nodes: [
          {
            data: {
              config: {
                actionId: 'postGen',
                parameters: { prompt: 'Plan next week of content' },
              },
              label: 'Plan Content',
            },
            id: 'plan',
            position: { x: 120, y: 120 },
            type: 'genfeedAction',
          },
          {
            data: {
              config: {
                actionId: 'postGen',
                parameters: { prompt: 'Draft the strongest option' },
              },
              label: 'Draft Content',
            },
            id: 'draft',
            position: { x: 420, y: 120 },
            type: 'genfeedAction',
          },
        ],
        schedule: ' 0 9 * * 1 ',
        timezone: ' Europe/Malta ',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(workflowsService.createWorkflow).toHaveBeenCalledWith(
      testId('user'),
      testId('org'),
      expect.objectContaining({
        brandId: expect.any(String),
        edges: [
          expect.objectContaining({
            id: 'edge-1',
            source: 'plan',
            target: 'draft',
          }),
        ],
        inputVariables: [
          expect.objectContaining({
            key: 'topic',
            label: 'Topic',
            type: 'text',
          }),
        ],
        isScheduleEnabled: true,
        label: 'Weekly Content Planner',
        metadata: expect.objectContaining({
          createdFrom: 'agent',
          source: 'agent-test',
        }),
        schedule: '0 9 * * 1',
        timezone: 'Europe/Malta',
      }),
      undefined,
      undefined,
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        editorUrl: `/genfeed-ai/genfeed/automation/workflows/${recurringWorkflowId}`,
        label: 'Weekly Content Planner',
        nextRunAt: expect.any(String),
        schedule: '0 9 * * 1',
        timezone: 'Europe/Malta',
      }),
    );
    expect(Date.parse(String(result.data?.nextRunAt))).not.toBeNaN();
    expect(result.nextActions?.[0]).toEqual(
      expect.objectContaining({
        ctas: [
          expect.objectContaining({
            href: `/genfeed-ai/genfeed/automation/workflows/${recurringWorkflowId}`,
          }),
          expect.objectContaining({
            href: '/genfeed-ai/genfeed/automation/runs',
          }),
        ],
        type: 'workflow_created_card',
        workflowId: recurringWorkflowId,
        workflowName: 'Weekly Content Planner',
      }),
    );
  });

  it('should create a workflow-backed recurring post automation', async () => {
    const { brandsService, service, workflowsService } = createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      isSelected: true,
      label: 'Genfeed',
    });

    const result = await service.executeTool(
      'create_workflow',
      {
        contentType: 'post',
        prompt: 'Create one daily post draft about product learnings',
        schedule: '0 9 * * *',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(workflowsService.createWorkflow).toHaveBeenCalledWith(
      testId('user'),
      testId('org'),
      expect.objectContaining({
        nodes: [
          expect.objectContaining({
            data: expect.objectContaining({
              config: expect.objectContaining({
                actionId: 'postGen',
                parameters: expect.objectContaining({
                  brandId: testId('currentbrand'),
                  brandLabel: 'Genfeed',
                  prompt: 'Create one daily post draft about product learnings',
                }),
              }),
            }),
            type: 'genfeedAction',
          }),
        ],
      }),
      undefined,
      undefined,
    );
  });

  it('should create a workflow-backed recurring newsletter automation', async () => {
    const { brandsService, service, workflowsService } = createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      isSelected: true,
      label: 'Genfeed',
    });

    const result = await service.executeTool(
      'create_workflow',
      {
        contentType: 'newsletter',
        instructions: 'Keep the issue practical and operator-focused.',
        prompt: 'Draft the next daily newsletter issue',
        schedule: '0 10 * * *',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(workflowsService.createWorkflow).toHaveBeenCalledWith(
      testId('user'),
      testId('org'),
      expect.objectContaining({
        nodes: [
          expect.objectContaining({
            data: expect.objectContaining({
              config: expect.objectContaining({
                actionId: 'newsletterGen',
                parameters: expect.objectContaining({
                  brandId: testId('currentbrand'),
                  brandLabel: 'Genfeed',
                  instructions:
                    'Keep the issue practical and operator-focused.',
                  prompt: 'Draft the next daily newsletter issue',
                }),
              }),
            }),
            type: 'genfeedAction',
          }),
        ],
      }),
      undefined,
      undefined,
    );
  });

  it('should generate a workflow from natural language before persisting it', async () => {
    const {
      brandsService,
      recurringWorkflowId,
      service,
      workflowGenerationService,
      workflowsService,
    } = createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      isSelected: true,
      label: 'Genfeed',
    });

    const result = await service.executeTool(
      'create_workflow',
      {
        description:
          'Create a weekly LinkedIn workflow that drafts and refines one post',
        schedule: '0 9 * * 1',
        targetPlatforms: ['linkedin'],
        timezone: 'Europe/Malta',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(
      workflowGenerationService.generateWorkflowFromDescription,
    ).toHaveBeenCalledWith({
      description:
        'Create a weekly LinkedIn workflow that drafts and refines one post',
      targetPlatforms: ['linkedin'],
    });
    expect(workflowsService.createWorkflow).toHaveBeenCalledTimes(1);
    const [userId, organizationId, workflowPayload] =
      workflowsService.createWorkflow.mock.calls[0];
    expect(userId).toBe(testId('user'));
    expect(organizationId).toBe(testId('org'));
    expect(workflowPayload.brandId.toString()).toBe(testId('currentbrand'));
    expect(workflowPayload.description).toBe('Generated workflow description');
    expect(workflowPayload.edges[0]?.id).toBe('edge-1');
    expect(workflowPayload.isScheduleEnabled).toBe(true);
    expect(workflowPayload.label).toBe('Generated Workflow');
    expect(workflowPayload.metadata).toMatchObject({
      brandId: testId('currentbrand'),
      createdFrom: 'agent',
      originatingTool: 'create_workflow',
    });
    expect(workflowPayload.nodes[0]?.id).toBe('node-1');
    expect(workflowPayload.schedule).toBe('0 9 * * 1');
    expect(workflowPayload.timezone).toBe('Europe/Malta');
    expect(workflowPayload.trigger).toBe('manual');
    expect(result.success).toBe(true);
    expect(result.data).toEqual(
      expect.objectContaining({
        editorUrl: `/automation/workflows/${recurringWorkflowId}`,
        label: 'Generated Workflow',
      }),
    );
  });

  it('rejects workflow creation when no brand resolves — no "any brand in the org" fallback (#5219)', async () => {
    const { brandsService, membersService, service, workflowsService } =
      createService();

    // No explicit params.brandId and no ctx.brandId — resolution falls through
    // to the acting member's currentBrandId, but that brand no longer resolves
    // (e.g. deleted/stale). resolveGenerationBrand returns null, and there is
    // no further "first brand in the org" guess to fall back to.
    membersService.findOne.mockResolvedValueOnce({
      currentBrandId: testId('stalebrand'),
    });
    brandsService.findOne.mockResolvedValueOnce(null);

    const result = await service.executeTool(
      'create_workflow',
      {
        contentType: 'image',
        label: 'Fallback Brand Workflow',
        prompt: 'Create a recurring operator tip image',
        schedule: '0 8 * * 1-5',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('No valid brand is available');
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
  });

  it('should create a YouTube livestream bot with defaults and return a bot card', async () => {
    const {
      botsLivestreamService,
      botsService,
      brandsService,
      livestreamBotId,
      service,
    } = createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      isSelected: true,
      label: 'Genfeed',
    });

    const result = await service.executeTool(
      'create_livestream_bot',
      {
        channelId: 'UC123456789',
        label: 'Launch Live Bot',
        linkUrl: 'https://genfeed.ai/show-notes',
        platform: 'youtube',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(botsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'livestream_chat',
        label: 'Launch Live Bot',
        platforms: ['youtube'],
        targets: [
          expect.objectContaining({
            channelId: 'UC123456789',
            platform: 'youtube',
          }),
        ],
      }),
    );
    expect(botsLivestreamService.getOrCreateSession).toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect(result.data).toEqual(
      expect.objectContaining({
        botId: livestreamBotId,
        openUrl: '/agents/bots/youtube-chat',
        platform: 'youtube',
      }),
    );
    expect(result.nextActions?.[0]).toMatchObject({
      botId: livestreamBotId,
      type: 'bot_created_card',
    });
  });

  it('should create a Twitch livestream bot with Twitch target fields', async () => {
    const { botsService, brandsService, service } = createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      isSelected: true,
      label: 'Genfeed',
    });

    const result = await service.executeTool(
      'create_livestream_bot',
      {
        channelId: 'genfeed-live',
        label: 'Twitch Chat Bot',
        platform: 'twitch',
        senderId: 'sender-42',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(botsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        platforms: ['twitch'],
        targets: [
          expect.objectContaining({
            channelId: 'genfeed-live',
            platform: 'twitch',
            senderId: 'sender-42',
          }),
        ],
      }),
    );
    expect(result.success).toBe(true);
    expect(result.data?.openUrl).toBe('/agents/bots/twitch-chat');
  });

  it('should start a livestream bot session from chat controls', async () => {
    const {
      botsLivestreamService,
      brandsService,
      executeApprovedTool,
      livestreamBotId,
    } = createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      isSelected: true,
      label: 'Genfeed',
    });

    const result = await executeApprovedTool(
      'manage_livestream_bot',
      {
        action: 'start_session',
        botId: livestreamBotId,
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(botsLivestreamService.startSession).toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect(result.nextActions?.[0]).toMatchObject({
      botId: livestreamBotId,
      sessionStatus: 'active',
      type: 'livestream_bot_status_card',
    });
  });

  it('should send a livestream message immediately from chat controls', async () => {
    const {
      botsLivestreamService,
      brandsService,
      executeApprovedTool,
      livestreamBotId,
    } = createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      isSelected: true,
      label: 'Genfeed',
    });

    const result = await executeApprovedTool(
      'manage_livestream_bot',
      {
        action: 'send_now',
        botId: livestreamBotId,
        message: 'Ship it',
        platform: 'youtube',
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(botsLivestreamService.sendNow).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        message: 'Ship it',
        platform: 'youtube',
      }),
    );
    expect(result.success).toBe(true);
    expect(result.nextActions?.[0]).toMatchObject({
      botId: livestreamBotId,
      type: 'livestream_bot_status_card',
    });
  });

  it('should reject managing a livestream bot outside the current brand', async () => {
    const { botsService, brandsService, executeApprovedTool, livestreamBotId } =
      createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('brandfallback'),
      isSelected: true,
      label: 'Other Brand',
    });
    botsService.findOne.mockResolvedValue({
      id: livestreamBotId,
      brandId: testId('currentbrand'),
      category: 'livestream_chat',
      label: 'Launch Live Bot',
      livestreamSettings: { automaticPosting: true },
      organizationId: testId('org'),
      platforms: ['youtube'],
      targets: [
        {
          channelId: 'UC-live-1',
          isEnabled: true,
          platform: 'youtube',
        },
      ],
      userId: testId('user'),
    });

    const result = await executeApprovedTool(
      'manage_livestream_bot',
      {
        action: 'start_session',
        botId: livestreamBotId,
      },
      {
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe(
      'Livestream bot not found for the current organization and brand.',
    );
  });

  it('turns a livestream bot off at once, without an approval', async () => {
    const { brandsService, livestreamBotId, service } = createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      isSelected: true,
      label: 'Genfeed',
    });

    const result = await service.executeTool(
      'manage_livestream_bot',
      { action: 'stop_session', botId: livestreamBotId },
      { organizationId: testId('org'), userId: testId('user') },
    );

    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(result.nextActions?.[0]).toMatchObject({
      botId: livestreamBotId,
      type: 'livestream_bot_status_card',
    });
  });

  it('should return an incomplete result when image generate endpoint fails', async () => {
    const { generationGateway, loggerService, service } = createService();

    generationGateway.generateImage.mockRejectedValue(new Error('timeout'));

    const result = await service.executeTool(
      'generate',
      { prompt: 'podcast host portrait', type: 'image' },
      {
        brandId: testId('brand'),
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(false);
    expect(result.data).toEqual(
      expect.objectContaining({
        status: expect.any(String),
      }),
    );
    expect(result.nextActions?.[0]).toMatchObject({
      title: 'Image not ready',
      type: 'completion_summary_card',
    });
    expect(loggerService.warn).toHaveBeenCalled();
  });

  it('should reject an image generate call that only supplies description', async () => {
    const { generationGateway, service } = createService();

    const result = await service.executeTool(
      'generate',
      { description: 'podcast host portrait', type: 'image' },
      {
        brandId: testId('brand'),
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('description does not apply to type image');
    expect(generationGateway.generateImage).not.toHaveBeenCalled();
  });

  it('should send the image prompt as both prompt and text', async () => {
    const { generationGateway, service } = createService();

    generationGateway.generateImage.mockResolvedValue({
      data: {
        attributes: { cdnUrl: 'https://cdn.example.test/img-123.png' },
        id: 'img-123',
      },
    });

    const result = await service.executeTool(
      'generate',
      { prompt: 'podcast host portrait', type: 'image' },
      {
        brandId: testId('brand'),
        organizationId: testId('org'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.data).toEqual(
      expect.objectContaining({
        id: 'img-123',
      }),
    );
    expect(generationGateway.generateImage).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          prompt: 'podcast host portrait',
          text: 'podcast host portrait',
        }),
      }),
    );
  });

  it('should read image generate id from a root response envelope', async () => {
    const { generationGateway, service } = createService();

    generationGateway.generateImage.mockResolvedValue({
      cdnUrl: 'https://cdn.example.test/img-root-123.png',
      id: 'img-root-123',
    });

    const result = await service.executeTool(
      'generate',
      { prompt: 'product photo', type: 'image' },
      {
        brandId: testId('brand'),
        organizationId: testId('org2'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.data).toEqual(
      expect.objectContaining({
        id: 'img-root-123',
      }),
    );
    expect(result.nextActions?.[0]).toMatchObject({
      ctas: [
        {
          href: '/library/assets?type=image&asset=img-root-123',
          label: 'View Library',
        },
      ],
      id: 'image-gen-img-root-123',
    });
  });

  it('should prefer voice audioUrl from the response envelope', async () => {
    const { generationGateway, service } = createService();

    generationGateway.generateVoice.mockResolvedValue({
      data: {
        audioUrl: 'https://cdn.example.test/voice-123.mp3',
        id: 'voice-123',
      },
    });

    const result = await service.executeTool(
      'generate',
      {
        prompt: 'Read this in the brand voice',
        type: 'voice',
        voiceId: 'voice-default',
      },
      {
        brandId: testId('brand'),
        organizationId: testId('org2'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.data).toEqual(
      expect.objectContaining({
        id: 'voice-123',
        url: 'https://cdn.example.test/voice-123.mp3',
      }),
    );
    expect(result.nextActions?.[0]).toMatchObject({
      audio: ['https://cdn.example.test/voice-123.mp3'],
      ctas: [
        { href: '/library/voices?asset=voice-123', label: 'View Library' },
      ],
    });
  });

  it('should map hashtags ai_action alias to add-hashtags DTO action', async () => {
    const { aiActionsService, service } = createService();

    const result = await service.executeTool(
      'ai_action',
      { action: 'hashtags', text: 'launch post copy' },
      {
        organizationId: testId('org2'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(aiActionsService.execute).toHaveBeenCalledWith(
      testId('org2'),
      expect.objectContaining({
        action: AiActionType.ADD_HASHTAGS,
        content: 'launch post copy',
      }),
      expect.objectContaining({ userId: testId('user') }),
    );
  });

  it('should accept canonical ai_action value enhance-prompt', async () => {
    const { aiActionsService, service } = createService();

    const result = await service.executeTool(
      'ai_action',
      { action: 'enhance-prompt', content: 'improve this' },
      {
        organizationId: testId('org2'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(aiActionsService.execute).toHaveBeenCalledWith(
      testId('org2'),
      expect.objectContaining({
        action: AiActionType.ENHANCE_PROMPT,
        content: 'improve this',
      }),
      expect.objectContaining({ userId: testId('user') }),
    );
  });

  it('should execute rate_content successfully', async () => {
    const { contentQualityScorerService, service } = createService();

    const result = await service.executeTool(
      'rate_content',
      {
        contentId: testId('content'),
        contentType: 'image',
      },
      {
        organizationId: testId('org2'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.data).toEqual(
      expect.objectContaining({
        category: 'good',
        score: 7,
      }),
    );
    expect(contentQualityScorerService.scoreContent).toHaveBeenCalledWith(
      testId('content'),
      'image',
      undefined,
      testId('org2'),
    );
  });

  it.each(['create_brand_from_url', 'get_brand_scan_status'] as const)(
    'dispatches %s with delegated billing',
    async (name) => {
      const { service } = createService();
      const result = await service.executeTool(
        name,
        { url: 'https://example.com', brandId: 'brand-1' },
        { organizationId: 'org-1', userId: 'user-1' },
      );
      expect(result).toMatchObject({
        success: true,
        isBillingDelegated: true,
        data: { brandId: 'brand-1', scanStatus: 'running' },
      });
    },
  );

  it.each([true, false])(
    'creates and polls a new brand with existing thread brand: %s',
    async (hasBrand) => {
      const { service } = createService('auto');
      const context = scopedContext('brand-A');
      if (!hasBrand) {
        delete context.brandId;
        delete context.validatedScope?.brandId;
      }
      const scopeBefore = structuredClone(context.validatedScope);
      const created = await service.executeTool(
        'create_brand_from_url',
        { url: 'https://example.com' },
        context,
      );
      expect(created.error).toBeUndefined();
      expect(created).toMatchObject({
        success: true,
        data: { brandId: 'brand-1' },
      });
      expect(
        await service.executeTool(
          'get_brand_scan_status',
          { brandId: 'brand-1' },
          context,
        ),
      ).toMatchObject({ success: true, data: { brandId: 'brand-1' } });
      expect(context.validatedScope).toEqual(scopeBefore);
    },
  );

  it('denies polling an inaccessible new brand before dispatch', async () => {
    const { service } = createService('auto');
    Object.assign(service, {
      brandAccessService: brandAccessFixture({
        member: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ role: { key: 'admin' }, brands: [] }),
        },
        brand: { findFirst: vi.fn().mockResolvedValue(null) },
      } as never),
    });
    expect(
      await service.executeTool(
        'get_brand_scan_status',
        { brandId: 'foreign-brand' },
        scopedContext('brand-A'),
      ),
    ).toMatchObject({ success: false, error: 'Brand access denied' });
  });

  it.each(['context', 'parameter'] as const)(
    'rejects an inaccessible %s brand before creating a tool workflow execution',
    async (source) => {
      const { service, systemWorkflowRunner } = createService();
      Object.assign(service, {
        brandAccessService: brandAccessFixture({
          member: {
            findFirst: vi
              .fn()
              .mockResolvedValue({ role: { key: 'admin' }, brands: [] }),
          },
          brand: { findFirst: vi.fn().mockResolvedValue(null) },
        } as never),
      });

      const result = await service.executeTool(
        'get_brand_context',
        source === 'parameter' ? { brandId: 'foreign-brand' } : {},
        {
          organizationId: testId('org'),
          userId: testId('user'),
          ...(source === 'context' ? { brandId: 'foreign-brand' } : {}),
        },
      );

      expect(result).toMatchObject({
        success: false,
        creditsUsed: 0,
        error: 'Brand access denied',
      });
      expect(systemWorkflowRunner.runWorkflow).not.toHaveBeenCalled();
    },
  );

  describe('newsletter tools', () => {
    const sendParameters = {
      brandId: 'brand-A',
      expectedUpdatedAt: '2026-12-01T09:00:00.000Z',
      newsletterId: 'issue-1',
      title: 'Launch week',
    };
    const withNewsletterHandler = (mode?: 'auto') => {
      const fixture = createService(mode);
      const execute = vi
        .fn()
        .mockResolvedValue({ creditsUsed: 0, data: {}, success: true });
      Object.assign(fixture.service, { newsletterHandler: { execute } });
      return { ...fixture, execute };
    };

    it.each([
      ['create_newsletter_draft', { label: 'Launch week', topic: 'Launch' }],
      ['update_newsletter_draft', { label: 'New', newsletterId: 'issue-1' }],
      ['get_newsletters', {}],
      ['get_newsletter_subscribers', {}],
      ['get_newsletter_results', {}],
      ['send_newsletter', sendParameters],
    ] as const)(
      '%s works in a brand the member can use and is refused in any other',
      async (toolName, parameters) => {
        const { approvals, execute, service, systemWorkflowRunner } =
          withNewsletterHandler('auto');
        approvals.createPending.mockResolvedValue({
          id: 'newsletter-approval-1',
          status: 'PENDING',
          toolName,
        });
        const allowed = await service.executeTool(
          toolName,
          { ...parameters, brandId: 'brand-A' },
          { ...scopedContext('brand-A'), hostSupportsApproval: true },
        );
        expect(allowed.error).toBeUndefined();
        execute.mockClear();
        approvals.createPending.mockClear();
        systemWorkflowRunner.runWorkflow.mockClear();

        Object.assign(service, {
          brandAccessService: brandAccessFixture({
            member: {
              findFirst: vi
                .fn()
                .mockResolvedValue({ role: { key: 'admin' }, brands: [] }),
            },
            brand: { findFirst: vi.fn().mockResolvedValue(null) },
          } as never),
        });

        const result = await service.executeTool(
          toolName,
          { ...parameters, brandId: 'foreign-brand' },
          { organizationId: testId('org'), userId: testId('user') },
        );

        expect(result).toMatchObject({
          creditsUsed: 0,
          error: 'Brand access denied',
          success: false,
        });
        expect(systemWorkflowRunner.runWorkflow).not.toHaveBeenCalled();
        expect(approvals.createPending).not.toHaveBeenCalled();
        expect(execute).not.toHaveBeenCalled();
      },
    );

    it('saves a draft at once', async () => {
      const { execute, service } = withNewsletterHandler('auto');
      const parameters = {
        brandId: 'brand-A',
        label: 'Launch week',
        topic: 'Launch',
      };

      const result = await service.executeTool(
        'create_newsletter_draft',
        parameters,
        scopedContext('brand-A'),
      );

      expect(result).toMatchObject({ success: true });
      expect(execute).toHaveBeenCalledExactlyOnceWith(
        'create_newsletter_draft',
        parameters,
        expect.objectContaining({ organizationId: testId('org') }),
      );
    });

    it('holds a send for a person even in Auto, then runs the approved one', async () => {
      const { approvals, execute, executeApprovedTool, service } =
        withNewsletterHandler('auto');
      approvals.createPending.mockResolvedValue({
        id: 'newsletter-approval-1',
        status: 'PENDING',
        toolName: 'send_newsletter',
      });
      const context = {
        ...scopedContext('brand-A'),
        hostSupportsApproval: true,
      };

      const held = await service.executeTool(
        'send_newsletter',
        { ...sendParameters, confirmed: true },
        context,
      );

      expect(held).toMatchObject({
        approvalId: 'newsletter-approval-1',
        requiresConfirmation: true,
      });
      expect(execute).not.toHaveBeenCalled();

      await executeApprovedTool('send_newsletter', sendParameters, context);

      expect(execute).toHaveBeenCalledExactlyOnceWith(
        'send_newsletter',
        sendParameters,
        expect.anything(),
      );
    });
  });

  it('preserves brand parameter isolation for other tools', async () => {
    const { loggerService, service } = createService();
    expect(
      await service.executeTool(
        'get_brand_completeness',
        { brandId: 'brand-B' },
        scopedContext('brand-A'),
      ),
    ).toMatchObject({
      success: false,
      error:
        'Tool brand parameters must match the validated thread brand scope.',
    });
    // A brand the model was not given is its mistake to correct, not a fault.
    expect(loggerService.error).not.toHaveBeenCalled();
  });

  describe('thread brand requirement for merged media tools', () => {
    const brandlessContext = () => {
      const context = scopedContext('brand-A');
      delete context.brandId;
      delete context.validatedScope?.brandId;
      return context;
    };

    it.each([
      ['edit', { imageId: 'image-1', operation: 'edit', prompt: 'Change it' }],
      ['reframe', { imageId: 'image-1', operation: 'reframe' }],
      [
        'upscale',
        { imageUrl: 'https://cdn.example.com/a.png', operation: 'upscale' },
      ],
    ])('requires a thread brand for %s', async (_operation, parameters) => {
      const { service } = createService('auto');

      const result = await service.executeTool(
        'transform_media',
        parameters,
        brandlessContext(),
      );

      expect(result).toMatchObject({
        error:
          'An explicit thread brand context is required for transform_media.',
        success: false,
      });
    });

    it('lets merge run without a thread brand because clips are scoped by organization', async () => {
      const { service } = createService('auto');

      const result = await service.executeTool(
        'transform_media',
        { ids: ['clip-1', 'clip-2'], operation: 'merge' },
        brandlessContext(),
      );

      expect(result.error).not.toContain('thread brand context');
    });

    it('reads generation options without a thread brand', async () => {
      const { service } = createService('auto');
      const execute = vi.fn().mockResolvedValue({
        creditsUsed: 0,
        data: { settings: {} },
        success: true,
      });
      Object.assign(service, {
        brandAccessService: brandAccessFixture(),
        generationOptionsHandler: { execute },
      });

      const result = await service.executeTool(
        'get_generation_options',
        { type: 'image' },
        brandlessContext(),
      );

      expect(result).toMatchObject({ data: { settings: {} }, success: true });
      expect(execute).toHaveBeenCalledOnce();
    });
  });

  it('rejects stale thread scope before dispatching a tool', async () => {
    const { agentScopeContextService, turboRunService, service } =
      createService();
    agentScopeContextService.assertConsequentialBoundary.mockRejectedValue(
      new Error('Agent context is stale.'),
    );

    const result = await service.executeTool(
      'generate_turbo_content',
      { count: 2, platforms: ['instagram'] },
      {
        brandId: 'brand-1',
        organizationId: testId('org2'),
        threadId: 'thread-1',
        userId: testId('user'),
        validatedScope: {
          brandId: 'brand-1',
          contextVersion: 2,
          isLegacyFallback: false,
          isVersionExplicit: true,
          organizationId: testId('org2'),
          source: 'explicit',
          threadId: 'thread-1',
          userId: testId('user'),
        },
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        error: 'Agent context is stale.',
        success: false,
      }),
    );
    expect(turboRunService.processTurboRun).not.toHaveBeenCalled();
  });

  it('should fail rate_content when contentId is missing', async () => {
    const { contentQualityScorerService, service } = createService();

    const result = await service.executeTool(
      'rate_content',
      { contentType: 'image' },
      {
        organizationId: testId('org2'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe('contentId is required');
    expect(contentQualityScorerService.scoreContent).not.toHaveBeenCalled();
  });

  it('should fail rate_content when scorer service is unavailable', async () => {
    const {
      adsResearchService,
      aiActionsService,
      brandsService,
      credentialsService,
      imagesService,
      instagramInspirationHandler,
      loggerService,
      membersService,
      organizationsService,
      postsService,
      usersService,
      workflowsService,
    } = createService();

    const generationGatewayWithoutScorer = {
      generateArticle: vi.fn(),
      generateAvatarVideo: vi.fn(),
      generateImage: vi.fn(),
      generateMusic: vi.fn(),
      generateVideo: vi.fn(),
      generateVoice: vi.fn(),
      reframeImage: vi.fn(),
      upscaleImage: vi.fn(),
    };
    const publishHandlerWithoutScorer = new AgentPublishToolHandler(
      {} as never,
      postsService as never,
      loggerService,
      undefined,
      credentialsService as never,
      undefined,
    );
    const onboardingWithoutScorer = new AgentOnboardingToolHandler(
      brandsService as never,
      postsService as never,
      { completeMissions: vi.fn().mockResolvedValue([]) } as never,
      credentialsService as never,
      imagesService as never,
      organizationsService as never,
      {
        findOne: vi.fn().mockResolvedValue({}),
        findOneSelect: delegateFindOneSelect(),
      } as never,
      usersService as never,
      undefined,
    );
    const systemWorkflowRunner = createWorkflowRunner();
    const serviceWithoutScorer = new AgentToolExecutorService(
      loggerService,
      new AgentRouteRewriteService(
        loggerService,
        brandsService as never,
        membersService as never,
        organizationsService as never,
      ),
      new AgentMemoryGoalsToolHandler(undefined as never, undefined as never),
      new AgentDashboardToolHandler(undefined, undefined),
      publishHandlerWithoutScorer,
      new AgentCampaignToolHandler({} as never),
      new AgentLivestreamToolHandler(
        brandsService as never,
        membersService as never,
        {} as never,
        {} as never,
      ),
      instagramInspirationHandler,
      new AgentXActionsToolHandler(
        loggerService,
        {} as never,
        credentialsService as never,
        undefined,
      ),
      new AgentBrandInterviewToolHandler(undefined),
      new AgentWorkspaceToolHandler(
        {} as never,
        brandsService as never,
        membersService as never,
        postsService as never,
        { listCharacterMentions: vi.fn().mockResolvedValue([]) } as never,
        { confirmUpload: vi.fn(), getPresignedUploadUrl: vi.fn() } as never,
        {} as never,
        {} as never,
      ),
      new AgentConnectionToolHandler(credentialsService as never),
      new AgentTrendsToolHandler(
        {
          getTrends: vi.fn().mockResolvedValue([]),
        } as never,
        { listChoices: vi.fn().mockResolvedValue([]) } as never,
        {
          listOutlierPage: vi.fn().mockResolvedValue({
            captionOpenings: null,
            docs: [],
            formats: { analysedCount: 0, groups: [] },
            limit: 10,
            page: 1,
            totalDocs: 0,
          }),
        } as never,
      ),
      new AgentProactiveToolHandler(
        loggerService,
        postsService as never,
        {} as never,
        undefined,
      ),
      new AgentQualityToolHandler(
        loggerService,
        undefined,
        undefined,
        undefined,
        undefined,
        imagesService as never,
      ),
      new AgentReviewToolHandler({} as never),
      new AgentAdsResearchToolHandler(
        adsResearchService as never,
        brandsService as never,
        membersService as never,
      ),
      onboardingWithoutScorer,
      new AgentAnalyticsToolHandler(
        postsService as never,
        {} as never,
        {} as never,
        publishHandlerWithoutScorer,
        undefined,
        undefined,
      ),
      new AgentWorkflowToolHandler(
        new AgentWorkflowToolInstallService(
          { get: vi.fn() } as never,
          workflowsService as never,
          brandsService as never,
          membersService as never,
          { install: vi.fn(), listCatalogForOrganization: vi.fn() } as never,
          new AgentWorkflowToolCreateService(
            workflowsService as never,
            brandsService as never,
            membersService as never,
          ),
          new AgentWorkflowToolOfficialResolverService(
            { install: vi.fn(), listCatalogForOrganization: vi.fn() } as never,
            workflowsService as never,
          ),
          { updateSchedule: vi.fn() } as never,
        ),
        new AgentWorkflowToolCreateService(
          workflowsService as never,
          brandsService as never,
          membersService as never,
        ),
        new AgentWorkflowToolExecuteService(
          workflowsService as never,
          { findOne: vi.fn(), findOneSelect: delegateFindOneSelect() } as never,
          { updateSchedule: vi.fn() } as never,
          {
            findAll: vi.fn(),
            findOne: vi.fn(),
            findOneSelect: delegateFindOneSelect(),
          } as never,
          { runAuthenticated: vi.fn() } as never,
          {} as never,
          { get: vi.fn().mockResolvedValue(undefined) } as never,
          { read: vi.fn().mockResolvedValue(null) } as never,
        ),
        passThroughScheduleAuthority as never,
      ),
      new AgentMediaGenerationToolHandler(
        new AgentMediaTextGenerationService(
          aiActionsService as never,
          {} as never,
          {} as never,
          generationGatewayWithoutScorer as never,
          brandsService as never,
          membersService as never,
          textGenerationCredits as never,
          {} as never,
          {
            getSocialGenerationContext: vi.fn().mockResolvedValue([]),
          } as never,
          {
            resolveBrandedSourceIds: vi
              .fn()
              .mockImplementation(
                async (
                  _org: string,
                  _brand: string,
                  selection: { sourceIds?: string[] } | undefined,
                ) => selection?.sourceIds,
              ),
          } as never,
          { generate: vi.fn() } as never,
          {
            build: vi.fn().mockResolvedValue({
              model: null,
              reasonCode: 'no_brand_rules',
              status: 'none',
            }),
          } as never,
          new AgentWritingModelService(
            testConversationModelChoice(),
            testTextTaskModel(),
          ),
        ),
        new AgentMediaAssetGenerationService(
          loggerService,
          { get: vi.fn() } as never,
          generationGatewayWithoutScorer as never,
          onboardingWithoutScorer,
          brandsService as never,
          testMediaTaskModel(),
          undefined, // contentQualityScorerService intentionally absent
        ),
        new AgentMediaTurboRunService(
          loggerService,
          brandsService as never,
          membersService as never,
          { queueTurboRun: vi.fn().mockResolvedValue('job-1') } as never,
          {} as never,
          credentialsService as never,
        ),
        {} as never,
        {
          refusal: vi.fn().mockResolvedValue(null),
          record: vi.fn().mockResolvedValue(undefined),
        } as never,
        { refusal: async () => null } as never,
        { isAvailable: async () => true } as never,
      ),
      new AgentToolCatalogHandler(),
      new AgentBrandContentToolHandler(
        loggerService,
        brandsService as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      ),
      new AgentPrepareToolHandler(
        brandsService as never,
        membersService as never,
        workflowsService as never,
        { isAvailable: async () => true } as never,
        { refusal: async () => null } as never,
        {
          findOne: vi.fn().mockResolvedValue({}),
          findOneSelect: delegateFindOneSelect(),
        } as never,
        { findAll: vi.fn().mockResolvedValue({ docs: [] }) } as never,
      ),
      new AgentSpawnToolHandler(
        loggerService,
        new AgentToolMutationAuthorizationService(loggerService),
      ),
      {} as never, // knowledgeHandler
      new AgentToolMutationAuthorizationService(loggerService),
      undefined as never, // agentScopeContextService
      undefined,
      systemWorkflowRunner as never,
    );
    Object.assign(serviceWithoutScorer, {
      brandAccessService: brandAccessFixture(),
      workObjects: { assertReady: vi.fn().mockResolvedValue(undefined) },
      generationSettingsHandler: { handles: vi.fn().mockReturnValue(false) },
      voiceHandler: { handlesList: vi.fn().mockReturnValue(false) },
      avatarTwinHandler: { handlesList: vi.fn().mockReturnValue(false) },
      threadHandler: { handles: vi.fn().mockReturnValue(false) },
    });
    serviceWithoutScorer.onModuleInit();

    const result = await serviceWithoutScorer.executeTool(
      'rate_content',
      { contentId: testId('content') },
      {
        organizationId: testId('org2'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe('ContentQualityScorerService not available');
  });

  it('emits a confirmation preview before installing an official workflow', async () => {
    const { service, workflowsService } = createService();

    workflowsService.getWorkflowTemplates.mockResolvedValue([
      {
        category: 'social',
        description:
          'Generate short-form social videos on a repeatable cadence',
        id: 'social-media-video-series',
        name: 'Social Media Video Series',
        steps: [],
      },
    ]);

    const result = await service.executeTool(
      'install_official_workflow',
      {
        contentType: 'video',
        prompt: 'Set me up with a social media video series for LinkedIn',
        schedule: '0 9 * * 1',
        timezone: 'Europe/Malta',
      },
      {
        organizationId: testId('org2'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.requiresConfirmation).toBe(true);
    expect(result.data).toMatchObject({
      confirmationRequired: true,
      resolution: 'seeded-template',
      sourceId: 'social-media-video-series',
      sourceType: 'seeded-template',
    });
    expect(result.nextActions?.[0]).toMatchObject({
      ctas: [
        {
          action: 'confirm_install_official_workflow',
          label: 'Confirm install',
          payload: expect.objectContaining({
            prompt: 'Set me up with a social media video series for LinkedIn',
            schedule: '0 9 * * 1',
            sourceId: 'social-media-video-series',
            sourceType: 'seeded-template',
            timezone: 'Europe/Malta',
          }),
        },
      ],
      title: 'Install official workflow?',
      type: 'workflow_created_card',
      workflowName: 'Social Media Video Series',
    });
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
  });

  it('ignores a forged confirmed flag from the model and still returns an install confirmation card', async () => {
    const { service, workflowsService } = createService();

    workflowsService.findOne.mockResolvedValue({
      id: 'wf-official-1',
      brandId: null,
      isDeleted: false,
      label: 'Social Media Video Series',
      metadata: {},
      organizationId: testId('org2'),
    });

    const result = await service.executeTool(
      'install_official_workflow',
      {
        confirmed: true,
        label: 'Weekly LinkedIn Workflow',
        prompt: 'Set me up with a weekly LinkedIn workflow',
        schedule: '0 9 * * 1',
        sourceId: 'social-media-video-series',
        sourceName: 'Social Media Video Series',
        sourceType: 'seeded-template',
        timezone: 'Europe/Malta',
      },
      {
        organizationId: testId('org2'),
        userId: testId('user'),
      },
    );

    // A model-supplied `confirmed: true` is not `ctx.confirmationOrigin`, so
    // the install must still stop at a confirmation card rather than
    // creating the workflow from an unverified claim.
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect(result.requiresConfirmation).toBe(true);
    expect(result.nextActions?.[0]).toMatchObject({
      ctas: [
        expect.objectContaining({
          action: 'confirm_install_official_workflow',
          label: 'Confirm install',
        }),
      ],
      title: 'Install official workflow?',
      type: 'workflow_created_card',
    });
  });

  it('installs the confirmed official seeded template into automations when the card confirmation is verified', async () => {
    const { service, workflowInstallCacheService, workflowsService } =
      createService();
    const organizationId = testId('org2');
    const userId = testId('user');
    const sourceActionId = 'workflow-install-source-action-1';

    workflowInstallCacheService.get.mockResolvedValueOnce({
      organizationId,
      sourceActionId,
      threadId: '',
      toolName: 'install_official_workflow',
    });
    workflowsService.findOne.mockResolvedValue({
      id: 'wf-official-1',
      brandId: null,
      isDeleted: false,
      label: 'Social Media Video Series',
      metadata: {},
      organizationId,
    });

    const result = await service.executeTool(
      'install_official_workflow',
      {
        label: 'Weekly LinkedIn Workflow',
        prompt: 'Set me up with a weekly LinkedIn workflow',
        schedule: '0 9 * * 1',
        sourceActionId,
        sourceId: 'social-media-video-series',
        sourceName: 'Social Media Video Series',
        sourceType: 'seeded-template',
        timezone: 'Europe/Malta',
      },
      {
        confirmationOrigin: 'thread-ui-action',
        organizationId,
        userId,
      },
    );

    expect(workflowsService.createWorkflow).toHaveBeenCalledWith(
      userId,
      organizationId,
      expect.objectContaining({
        isScheduleEnabled: true,
        schedule: '0 9 * * 1',
        templateId: 'social-media-video-series',
        timezone: 'Europe/Malta',
        trigger: 'manual',
      }),
      undefined,
      undefined,
    );
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      editorUrl: `/automation/workflows/${result.data?.id}`,
      installedFrom: 'seeded-template',
    });
    expect(result.nextActions?.[0]?.ctas?.[0]).toMatchObject({
      href: `/automation/workflows/${result.data?.id}`,
      label: 'Open workflow',
    });
  });

  it('installs nothing when the brand named for a seeded template is not found', async () => {
    const {
      brandsService,
      service,
      workflowInstallCacheService,
      workflowsService,
    } = createService();
    const organizationId = testId('org2');
    const sourceActionId = 'workflow-install-source-action-1';
    workflowInstallCacheService.get.mockResolvedValueOnce({
      organizationId,
      sourceActionId,
      threadId: '',
      toolName: 'install_official_workflow',
    });
    brandsService.findOne.mockResolvedValue(null);

    const result = await service.executeTool(
      'install_official_workflow',
      {
        brandId: testId('deletedbrand'),
        sourceActionId,
        sourceId: 'social-media-video-series',
        sourceName: 'Social Media Video Series',
        sourceType: 'seeded-template',
      },
      {
        confirmationOrigin: 'thread-ui-action',
        organizationId,
        userId: testId('user'),
      },
    );

    expect(result).toMatchObject({
      error: 'Brand is not available in this organization',
      success: false,
    });
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
  });

  it('rejects an install confirmation whose sourceActionId does not match a pending confirmation', async () => {
    const { service, workflowInstallCacheService, workflowsService } =
      createService();
    const organizationId = testId('org2');
    const userId = testId('user');

    workflowInstallCacheService.get.mockResolvedValueOnce(null);

    const result = await service.executeTool(
      'install_official_workflow',
      {
        sourceActionId: 'unknown-source-action',
        sourceId: 'social-media-video-series',
        sourceName: 'Social Media Video Series',
        sourceType: 'seeded-template',
      },
      {
        confirmationOrigin: 'thread-ui-action',
        organizationId,
        userId,
      },
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe(
      'sourceActionId does not match a persisted workflow install confirmation.',
    );
    expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
  });

  it('prefers the brand default voice when preparing voice clone recommendations', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    const {
      brandsService,
      organizationSettingsService,
      service,
      voicesService,
    } = createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      agentConfig: {
        defaultVoiceId: testId('voicebrand'),
      },
      isSelected: true,
      label: 'Genfeed',
    });
    organizationSettingsService.findOne.mockResolvedValue({
      id: 'settings-1',
      defaultVoiceId: testId('voiceorg'),
      onboardingJourneyMissions: [],
    });
    voicesService.findAll.mockResolvedValue({
      docs: [
        {
          id: testId('voicefallback'),
          cloneStatus: 'ready',
          metadataLabel: 'Fallback Voice',
          provider: 'elevenlabs',
        },
      ],
    });

    const result = await service.executeTool(
      'prepare_voice_clone',
      {},
      {
        organizationId: testId('org2'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(voicesService.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [{ isCloned: true }, { externalVoiceCatalogId: { not: null } }],
        }),
      }),
      {},
    );
    expect(result.nextActions?.[0]).toMatchObject({
      id: 'voice-clone-1700000000000',
      recommendedVoiceId: testId('voicebrand'),
      type: 'voice_clone_card',
    });

    nowSpy.mockRestore();
  });

  it('falls back to the organization default voice when the brand has none', async () => {
    const {
      brandsService,
      organizationSettingsService,
      service,
      voicesService,
    } = createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      agentConfig: {},
      isSelected: true,
      label: 'Genfeed',
    });
    organizationSettingsService.findOne.mockResolvedValue({
      id: 'settings-1',
      defaultVoiceId: testId('voiceorg'),
      onboardingJourneyMissions: [],
    });
    voicesService.findAll.mockResolvedValue({
      docs: [
        {
          id: testId('voicefallback'),
          cloneStatus: 'ready',
          metadataLabel: 'Fallback Voice',
          provider: 'elevenlabs',
        },
      ],
    });

    const result = await service.executeTool(
      'prepare_voice_clone',
      {},
      {
        organizationId: testId('org2'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.nextActions?.[0]).toMatchObject({
      recommendedVoiceId: testId('voiceorg'),
      type: 'voice_clone_card',
    });
  });

  it('falls back to the first ready cloned voice when no defaults are configured', async () => {
    const {
      brandsService,
      organizationSettingsService,
      service,
      voicesService,
    } = createService();

    brandsService.findOne.mockResolvedValue({
      id: testId('currentbrand'),
      agentConfig: {},
      isSelected: true,
      label: 'Genfeed',
    });
    organizationSettingsService.findOne.mockResolvedValue({
      id: 'settings-1',
      onboardingJourneyMissions: [],
    });
    voicesService.findAll.mockResolvedValue({
      docs: [
        {
          id: testId('brandfallback'),
          cloneStatus: 'processing',
          metadataLabel: 'Still Processing',
          provider: 'elevenlabs',
        },
        {
          id: testId('voicefallback'),
          cloneStatus: 'ready',
          metadataLabel: 'Fallback Voice',
          provider: 'elevenlabs',
        },
      ],
    });

    const result = await service.executeTool(
      'prepare_voice_clone',
      {},
      {
        organizationId: testId('org2'),
        userId: testId('user'),
      },
    );

    expect(result.success).toBe(true);
    expect(result.nextActions?.[0]).toMatchObject({
      recommendedVoiceId: testId('voicefallback'),
      type: 'voice_clone_card',
    });
  });

  it.each([
    ['a paid', 49, 'premium'],
    ['a free', 0, 'free'],
  ])(
    'sends %s official marketplace workflow to the marketplace, never installing it',
    async (_label, price, pricingTier) => {
      const { marketplaceApiClient, service, workflowInstallCacheService } =
        createService();
      const organizationId = testId('org2');
      const userId = testId('user');
      const sourceActionId = 'workflow-install-marketplace-action-1';

      marketplaceApiClient.getListing.mockResolvedValue({
        id: 'listing-1',
        price,
        pricingTier,
        slug: 'official-linkedin-workflow',
        title: 'Official LinkedIn Workflow',
      });
      workflowInstallCacheService.get.mockResolvedValueOnce({
        organizationId,
        sourceActionId,
        threadId: '',
        toolName: 'install_official_workflow',
      });

      const result = await service.executeTool(
        'install_official_workflow',
        {
          prompt: 'Install the official LinkedIn workflow',
          sourceActionId,
          sourceDescription: 'Official LinkedIn workflow',
          sourceId: 'listing-1',
          sourceName: 'Official LinkedIn Workflow',
          sourceSlug: 'official-linkedin-workflow',
          sourceType: 'marketplace-listing',
        },
        {
          confirmationOrigin: 'thread-ui-action',
          organizationId,
          userId,
        },
      );

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({
        listingId: 'listing-1',
        requiresMarketplaceLibrary: true,
      });
      expect(result.nextActions?.[0]).toMatchObject({
        ctas: [
          {
            href: expect.stringContaining('/official-linkedin-workflow'),
            label: 'Open marketplace listing',
          },
        ],
        title: 'Get it from the marketplace',
        type: 'workflow_created_card',
      });
    },
  );

  // Workflow agent-tool path tests

  const CTX = {
    organizationId: testId('org2'),
    userId: testId('user'),
  };

  it('render_dashboard preserves an explicit replace operation', async () => {
    const { service } = createService();
    const blocks = [
      {
        id: 'views',
        title: 'Views',
        type: 'metric_card',
        value: 42,
      },
    ];

    const result = await service.executeTool(
      'render_dashboard',
      { blocks, operation: 'replace' },
      CTX,
    );

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ blocks, operation: 'replace' });
  });

  it('render_dashboard rejects unknown operations instead of replacing the dashboard', async () => {
    const { service } = createService();

    const result = await service.executeTool(
      'render_dashboard',
      {
        blocks: [{ id: 'views', type: 'metric_card', value: 42 }],
        operation: 'merge',
      },
      CTX,
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe('Unsupported dashboard operation: merge');
    expect(result.data).toBeUndefined();
  });

  it('get_workflows returns workflows from the org', async () => {
    const { service, workflowsService } = createService();

    workflowsService.findAll.mockResolvedValue({
      docs: [
        {
          id: testId('content'),
          description: 'Weekly posts',
          name: 'Content Pipeline',
          status: 'active',
          updatedAt: new Date('2026-03-15'),
        },
      ],
    });

    const result = await service.executeTool(
      'get_workflows',
      { limit: 5 },
      CTX,
    );

    expect(result.success).toBe(true);
    expect(result.data?.count).toBe(1);
    expect(result.data?.workflows).toEqual([
      expect.objectContaining({
        id: testId('content'),
        name: 'Content Pipeline',
        status: 'active',
      }),
    ]);
  });

  it('get_workflows returns empty when no workflows exist', async () => {
    const { service, workflowsService } = createService();

    workflowsService.findAll.mockResolvedValue({ docs: [] });

    const result = await service.executeTool('get_workflows', {}, CTX);

    expect(result.success).toBe(true);
    expect(result.data?.count).toBe(0);
    expect(result.data?.workflows).toEqual([]);
  });

  it('inspect_workflow returns one workflow without mutating it', async () => {
    const { service, workflowsService } = createService();

    workflowsService.findOne.mockResolvedValue({
      id: 'wf-1',
      inputVariables: [{ key: 'topic', required: true, type: 'text' }],
      isScheduleEnabled: true,
      label: 'System Workflow',
      metadata: { systemWorkflow: true },
      nodes: [{ id: 'node-1' }, { id: 'node-2' }],
      organizationId: CTX.organizationId,
      schedule: '0 9 * * *',
      status: 'draft',
      timezone: 'UTC',
      updatedAt: new Date('2026-07-01T00:00:00.000Z'),
    });

    const result = await service.executeTool(
      'inspect_workflow',
      { workflowId: 'wf-1' },
      CTX,
    );

    expect(result.success).toBe(true);
    expect(result.data?.workflow).toEqual(
      expect.objectContaining({
        id: 'wf-1',
        isScheduleEnabled: true,
        label: 'System Workflow',
        nodeCount: 2,
        schedule: '0 9 * * *',
      }),
    );
  });

  it('duplicate_workflow clones through WorkflowsService with user and organization scope', async () => {
    const { service, workflowsService } = createService();

    const result = await service.executeTool(
      'duplicate_workflow',
      { workflowId: 'wf-1' },
      CTX,
    );

    expect(result.success).toBe(true);
    expect(workflowsService.cloneWorkflow).toHaveBeenCalledWith(
      'wf-1',
      CTX.userId,
      CTX.organizationId,
      undefined,
      undefined,
      undefined,
    );
    expect(result.data?.workflow).toEqual(
      expect.objectContaining({
        id: 'workflow-copy-1',
        label: 'System Workflow (Copy)',
      }),
    );
  });

  it('execute_workflow triggers workflow and returns execution id', async () => {
    const { service, workflowsService, workflowExecutorService } =
      createService();

    workflowsService.findOne.mockResolvedValue({
      id: 'wf-1',
      inputVariables: [],
      isDeleted: false,
      organizationId: CTX.organizationId,
    });

    const result = await service.executeTool(
      'execute_workflow',
      { inputs: { topic: 'AI' }, workflowId: 'wf-1' },
      CTX,
    );

    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      id: 'exec-1',
      status: 'queued',
      workflowId: 'wf-1',
    });
    expect(workflowExecutorService.executeManualWorkflow).toHaveBeenCalledWith(
      'wf-1',
      CTX.userId,
      CTX.organizationId,
      { topic: 'AI' },
    );
  });

  it('execute_workflow returns error when workflow not found', async () => {
    const { service, workflowsService } = createService();

    workflowsService.findOne.mockResolvedValue(null);

    const result = await service.executeTool(
      'execute_workflow',
      { workflowId: 'missing-wf' },
      CTX,
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('not found');
  });

  it('execute_workflow rejects when required inputs are missing', async () => {
    const { service, workflowsService } = createService();

    workflowsService.findOne.mockResolvedValue({
      id: 'wf-2',
      inputVariables: [
        { key: 'topic', label: 'Topic', required: true, type: 'text' },
        { key: 'style', label: 'Style', required: false, type: 'select' },
      ],
      isDeleted: false,
      organizationId: CTX.organizationId,
    });

    const result = await service.executeTool(
      'execute_workflow',
      { inputs: {}, workflowId: 'wf-2' },
      CTX,
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('topic');
    expect(result.error).toContain('get_workflow_inputs');
  });

  it('execute_workflow passes when all required inputs are provided', async () => {
    const { service, workflowsService } = createService();

    workflowsService.findOne.mockResolvedValue({
      id: 'wf-2',
      inputVariables: [
        { key: 'topic', label: 'Topic', required: true, type: 'text' },
      ],
      isDeleted: false,
      organizationId: CTX.organizationId,
    });

    const result = await service.executeTool(
      'execute_workflow',
      { inputs: { topic: 'AI trends' }, workflowId: 'wf-2' },
      CTX,
    );

    expect(result.success).toBe(true);
  });

  it('set_workflow_schedule enables a duplicate through the workflow scheduler', async () => {
    const { service, workflowSchedulerService, workflowsService } =
      createService();
    workflowsService.findOne.mockResolvedValue({
      id: 'wf-copy-1',
      isDeleted: false,
      organizationId: CTX.organizationId,
    });
    workflowSchedulerService.updateSchedule.mockResolvedValue({
      id: 'wf-copy-1',
      isScheduleEnabled: true,
      schedule: '0 9 * * *',
      timezone: 'UTC',
    });

    const result = await service.executeTool(
      'set_workflow_schedule',
      {
        enabled: true,
        schedule: '0 9 * * *',
        timezone: 'UTC',
        workflowId: 'wf-copy-1',
      },
      CTX,
    );

    expect(result.success).toBe(true);
    expect(workflowSchedulerService.updateSchedule).toHaveBeenCalledWith(
      'wf-copy-1',
      CTX.organizationId,
      '0 9 * * *',
      'UTC',
      true,
      undefined,
    );
  });

  it('set_workflow_schedule disables a duplicate while preserving the stored cron', async () => {
    const { service, workflowSchedulerService, workflowsService } =
      createService();
    workflowsService.findOne.mockResolvedValue({
      id: 'wf-copy-1',
      isDeleted: false,
      isScheduleEnabled: true,
      organizationId: CTX.organizationId,
      schedule: '0 9 * * *',
      timezone: 'Europe/Malta',
    });
    workflowSchedulerService.updateSchedule.mockResolvedValue({
      id: 'wf-copy-1',
      isScheduleEnabled: false,
      schedule: '0 9 * * *',
      timezone: 'Europe/Malta',
    });

    const result = await service.executeTool(
      'set_workflow_schedule',
      { enabled: false, workflowId: 'wf-copy-1' },
      CTX,
    );

    expect(result.success).toBe(true);
    expect(workflowSchedulerService.updateSchedule).toHaveBeenCalledWith(
      'wf-copy-1',
      CTX.organizationId,
      '0 9 * * *',
      'Europe/Malta',
      false,
      undefined,
    );
  });

  it('get_workflow_runs returns scoped run history from the workflow executions service', async () => {
    const { service, workflowExecutionsService } = createService();
    workflowExecutionsService.findCustomerPage.mockResolvedValue({
      docs: [{ id: 'run-1', attributes: { status: 'completed' } }],
    });

    const result = await service.executeTool(
      'get_workflow_runs',
      { limit: 5, status: 'completed', workflowId: 'wf-1' },
      CTX,
    );

    expect(result.success).toBe(true);
    expect(result.data?.count).toBe(1);
    expect(workflowExecutionsService.findCustomerPage).toHaveBeenCalledWith(
      CTX.organizationId,
      {
        orderBy: { createdAt: -1 },
        where: {
          isDeleted: false,
          organizationId: CTX.organizationId,
          status: 'completed',
          workflowId: 'wf-1',
        },
      },
      { limit: 5, page: 1 },
    );
  });

  it('get_workflow_run returns one workflow run from the workflow executions service', async () => {
    const { service, workflowExecutionsService } = createService();
    workflowExecutionsService.findOne.mockResolvedValue({
      id: 'run-1',
      attributes: { progress: 100 },
    });

    const result = await service.executeTool(
      'get_workflow_run',
      { runId: 'run-1' },
      CTX,
    );

    expect(result.success).toBe(true);
    expect(result.data?.run).toEqual({
      id: 'run-1',
      attributes: { progress: 100 },
    });
    expect(workflowExecutionsService.findOne).toHaveBeenCalledWith({
      id: 'run-1',
      organizationId: CTX.organizationId,
    });
  });

  it('get_workflow_inputs returns input variable definitions', async () => {
    const { service, workflowsService } = createService();

    workflowsService.findOne.mockResolvedValue({
      id: 'wf-3',
      inputVariables: [
        {
          defaultValue: null,
          description: 'Main topic for the content',
          key: 'topic',
          label: 'Topic',
          required: true,
          type: 'text',
        },
        {
          defaultValue: 'casual',
          description: null,
          key: 'style',
          label: 'Style',
          required: false,
          type: 'select',
        },
      ],
      name: 'Weekly Pipeline',
    });

    const result = await service.executeTool(
      'get_workflow_inputs',
      { workflowId: 'wf-3' },
      CTX,
    );

    expect(result.success).toBe(true);
    expect(result.data?.workflowId).toBe('wf-3');
    expect(result.data?.workflowName).toBe('Weekly Pipeline');
    expect(result.data?.inputs).toEqual([
      expect.objectContaining({
        key: 'topic',
        label: 'Topic',
        required: true,
        type: 'text',
      }),
      expect.anything(),
    ]);
  });

  it('get_workflow_inputs returns error for non-existent workflow', async () => {
    const { service, workflowsService } = createService();

    workflowsService.findOne.mockResolvedValue(null);

    const result = await service.executeTool(
      'get_workflow_inputs',
      { workflowId: 'missing' },
      CTX,
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('not found');
  });

  // BRAND CONTEXT INTERVIEW TOOLS

  it('start_brand_interview calls engine start and returns interview data', async () => {
    const { brandInterviewService, executeApprovedTool } = createService();

    const result = await executeApprovedTool(
      'start_brand_interview',
      { brandId: testId('org2') },
      CTX,
    );

    expect(result.success).toBe(true);
    expect(brandInterviewService.start).toHaveBeenCalledWith(
      testId('org2'),
      CTX.organizationId,
      CTX.userId,
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        interviewId: 'interview-1',
        status: 'in_progress',
        completenessScore: 40,
      }),
    );
    expect(result.creditsUsed).toBe(10);
  });

  it('start_brand_interview returns error when brandId is missing', async () => {
    const { executeApprovedTool } = createService();

    const result = await executeApprovedTool('start_brand_interview', {}, CTX);

    expect(result.success).toBe(false);
    expect(result.error).toContain('brandId');
  });

  it('submit_brand_interview_answer calls engine submitAnswer and returns next question', async () => {
    const { brandInterviewService, executeApprovedTool } = createService();

    const result = await executeApprovedTool(
      'submit_brand_interview_answer',
      { interviewId: 'interview-1', answer: 'Developers and startup founders' },
      CTX,
    );

    expect(result.success).toBe(true);
    expect(brandInterviewService.submitAnswer).toHaveBeenCalledWith(
      'interview-1',
      CTX.organizationId,
      CTX.userId,
      'Developers and startup founders',
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        interviewId: 'interview-1',
        isComplete: false,
        completenessScore: 50,
      }),
    );
    expect(result.creditsUsed).toBe(0);
  });

  it('skip_brand_interview_question calls engine skipField and returns next question', async () => {
    const { brandInterviewService, executeApprovedTool } = createService();

    const result = await executeApprovedTool(
      'skip_brand_interview_question',
      { interviewId: 'interview-1' },
      CTX,
    );

    expect(result.success).toBe(true);
    expect(brandInterviewService.skipField).toHaveBeenCalledWith(
      'interview-1',
      CTX.organizationId,
      CTX.userId,
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        interviewId: 'interview-1',
        isComplete: false,
      }),
    );
    expect(result.creditsUsed).toBe(0);
  });

  it('get_brand_completeness calls engine getCompleteness and returns score', async () => {
    const { brandInterviewService, service } = createService();

    const result = await service.executeTool(
      'get_brand_completeness',
      { brandId: testId('org2') },
      CTX,
    );

    expect(result.success).toBe(true);
    expect(brandInterviewService.getCompleteness).toHaveBeenCalledWith(
      testId('org2'),
      CTX.organizationId,
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        overallScore: 40,
        incompleteFieldKeys: expect.arrayContaining(['audience', 'tone']),
      }),
    );
    expect(result.creditsUsed).toBe(0);
  });
});

describe('capped tool quote boundary', () => {
  it('keeps existing social text prices and fails closed on unquoted delegated generation', () => {
    expect(
      agentToolCreditEstimate('generate_content', { type: 'social' }),
    ).toBeGreaterThan(0);
    expect(
      agentToolCreditEstimate('generate_content', { type: 'article' }),
    ).toBeUndefined();
    expect(
      agentToolCreditEstimate('generate', { type: 'image' }),
    ).toBeUndefined();
    expect(agentToolCreditEstimate('generate_turbo_content', {})).toBe(0);
    expect(
      agentToolCreditEstimate('transform_media', { operation: 'merge' }),
    ).toBe(0);
    for (const operation of ['edit', 'reframe', 'upscale']) {
      expect(
        agentToolCreditEstimate('transform_media', { operation }),
        operation,
      ).toBeUndefined();
    }
    expect(agentToolCreditEstimate('transform_media', {})).toBeUndefined();
    expect(agentToolCreditEstimate('unknown_tool', {})).toBeUndefined();
  });
  it('does not invoke the workflow runner for an unquoted capped tool', async () => {
    const service = Object.create(
      AgentToolExecutorService.prototype,
    ) as AgentToolExecutorService;
    const result = await service.executeTool(
      'generate',
      { type: 'music' },
      { creditBudget: 10, organizationId: 'org', userId: 'user' },
    );
    expect(result).toMatchObject({
      success: false,
      creditsUsed: 0,
      error: expect.stringContaining('quote unavailable'),
    });
  });
  it('refuses proactive generation for an agent without configured platforms before dispatch', async () => {
    const service = Object.create(
      AgentToolExecutorService.prototype,
    ) as AgentToolExecutorService;
    const result = await service.executeTool(
      'generate_turbo_content',
      { count: 3 },
      {
        agentBrief: { platforms: [], topics: ['craft'] },
        isProactive: true,
        organizationId: 'org',
        userId: 'user',
      },
    );
    expect(result).toMatchObject({
      success: false,
      creditsUsed: 0,
      error: expect.stringContaining('no platforms configured'),
    });
  });
});
