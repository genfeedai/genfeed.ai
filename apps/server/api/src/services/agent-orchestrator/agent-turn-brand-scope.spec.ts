import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { AGENT_RUNTIME_ACTION_IDS } from '@api/collections/workflows/services/agent-runtime-workflow-definitions';
import type { SystemWorkflowActionExecutor } from '@api/collections/workflows/system-workflow-runner.service';
import { AdsResearchService } from '@api/endpoints/ads-research/ads-research.service';
import { AgentOrchestratorRecurringTaskService } from '@api/services/agent-orchestrator/agent-orchestrator-recurring-task.service';
import { AgentTurnWorkflowExecutionService } from '@api/services/agent-orchestrator/agent-turn-workflow-execution.service';
import type { AgentChatContext } from '@api/services/agent-orchestrator/interfaces/agent-chat.interface';
import { AgentAdsResearchToolHandler } from '@api/services/agent-orchestrator/tools/agent-ads-research-tool-handler.service';
import {
  AgentToolExecutorService,
  type ToolExecutionContext,
} from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { buildToolExecutionContext } from '@api/services/agent-orchestrator/utils/agent-tool-execution-context.util';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import {
  AgentAutonomyMode,
  AgentMessageRole,
  MemberRole,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: {
    decrypt: vi.fn((value: string) => value),
  },
}));

interface KeyState {
  allowedBrandIds?: string[];
  exists: boolean;
  isRevoked: boolean;
  scopes: string[];
}

function buildBrandAccess(keyState: KeyState) {
  const prisma = {
    apiKey: {
      findFirst: async (args: { where?: Record<string, unknown> }) => {
        if (!keyState.exists) return null;
        if (args.where?.isRevoked === false && keyState.isRevoked) return null;
        return {
          expiresAt: null,
          id: 'key-1',
          isActive: !keyState.isRevoked,
          isDeleted: false,
          isRevoked: keyState.isRevoked,
          metadata:
            keyState.allowedBrandIds !== undefined
              ? { allowedBrandIds: keyState.allowedBrandIds }
              : {},
          organizationId: 'org-1',
          scopes: keyState.scopes,
          userId: 'user-1',
        };
      },
    },
    brand: {
      findFirst: async (args: { where?: Record<string, unknown> }) => {
        const id = args.where?.id;
        const allowed =
          typeof id === 'string'
            ? [id]
            : id && typeof id === 'object' && 'in' in id
              ? (id.in as string[])
              : ['brand-a', 'brand-b'];
        const andClause = Array.isArray(args.where?.AND)
          ? (args.where.AND as Array<Record<string, unknown>>)
          : [];
        let targetId = typeof id === 'string' ? id : undefined;
        let allowedSet = new Set(allowed);
        for (const clause of andClause) {
          if (typeof clause.id === 'string') {
            targetId = clause.id;
          } else if (
            clause.id &&
            typeof clause.id === 'object' &&
            'in' in clause.id
          ) {
            allowedSet = new Set(clause.id.in as string[]);
          }
        }
        if (
          targetId &&
          (targetId === 'brand-a' || targetId === 'brand-b') &&
          allowedSet.has(targetId)
        ) {
          return { id: targetId };
        }
        return null;
      },
    },
    member: {
      findFirst: async () => ({
        brands: [{ id: 'brand-a' }, { id: 'brand-b' }],
        role: { key: MemberRole.OWNER },
      }),
    },
    organization: {
      findFirst: async () => {
        if (!keyState.exists || keyState.isRevoked) return null;
        return {
          apiKeys: [
            {
              metadata:
                keyState.allowedBrandIds !== undefined
                  ? { allowedBrandIds: keyState.allowedBrandIds }
                  : {},
              scopes: keyState.scopes,
            },
          ],
          id: 'org-1',
        };
      },
    },
  };
  return new BrandAccessService(prisma as never);
}

function buildQueuedTurnHarness(keyState: KeyState) {
  const brandAccess = buildBrandAccess(keyState);
  let capturedTurnContext: AgentChatContext | undefined;
  let capturedUiActionContext: AgentChatContext | undefined;

  const prisma = {
    agentThread: {
      findFirst: async () => ({
        agentStrategyId: null,
        brandId: 'brand-b',
        contextVersion: 1,
        status: 'active',
      }),
    },
    workflowExecution: {
      findFirst: async () => ({ result: { metadata: {} } }),
    },
  };
  const scope = {
    brandId: 'brand-b',
    contextVersion: 1,
    isLegacyFallback: false,
    isVersionExplicit: true,
    organizationId: 'org-1',
    source: 'explicit' as const,
    threadId: 'thread-1',
    userId: 'user-1',
  };
  const contextService = {
    resolveSystemPromptAndModel: async () => ({
      memories: [],
      model: 'model-1',
      policy: {
        autonomyMode: AgentAutonomyMode.SUPERVISED,
        brandId: 'brand-b',
        scope,
      },
      preparedScope: { existingScope: scope },
      systemPrompt: 'system',
    }),
  };
  const actions = new Map<string, SystemWorkflowActionExecutor>();
  const workflowRunner = {
    registerAction: (id: string, executor: SystemWorkflowActionExecutor) =>
      actions.set(id, executor),
  };

  const turnService = Reflect.construct(AgentTurnWorkflowExecutionService, [
    prisma,
    { findOne: async () => ({}), findOneSelect: delegateFindOneSelect() },
    {
      findOne: async () => ({ title: 'Thread', userId: 'user-1' }),
      findOneSelect: delegateFindOneSelect(),
    },
    {
      addMessage: async () => undefined,
      countMessages: async () => 1,
      getMessagesByRoom: async () => [
        { content: 'Done', metadata: {}, role: AgentMessageRole.ASSISTANT },
      ],
    },
    { checkOrganizationCreditsAvailable: async () => true },
    {
      getDefaultModelKey: async () => 'model-1',
      getMaximumRoundCredits: async () => 0,
    },
    contextService,
    { tryHandlePlanModeTurnStream: async () => false },
    { tryHandleTurboRunTurnStream: async () => false },
    { tryHandleRecurringTaskDraftTurnStream: async () => false },
    {
      runStreamLoop: async (ctx: AgentChatContext) => {
        capturedTurnContext = ctx;
      },
    },
    {},
    {
      handleThreadUiAction: async (_req: unknown, ctx: AgentChatContext) => {
        capturedUiActionContext = ctx;
        return {
          creditsUsed: 0,
          message: { content: 'ok', metadata: {} },
          threadId: 'thread-1',
        };
      },
    },
    {
      publishTurnPhase: async () => undefined,
      publishUiActionDone: async () => undefined,
      publishUiActionFailure: async () => undefined,
      publishUiActionResult: async () => undefined,
      publishUiActionStart: async () => undefined,
    },
    {
      recordThreadTurnRequested: async () => undefined,
      recordUiActionCompleted: async () => undefined,
      recordUiActionFailed: async () => undefined,
      recordUiActionRequested: async () => undefined,
    },
    {
      runExclusive: async (_id: string, run: () => Promise<void>) => run(),
    },
    { upsertBinding: async () => undefined },
    workflowRunner,
    { runHosted: (_input: unknown, run: () => Promise<unknown>) => run() },
  ]) as AgentTurnWorkflowExecutionService;
  turnService.onModuleInit();

  const dispatched: Array<{
    context: ToolExecutionContext;
    params: Record<string, unknown>;
    toolName: string;
  }> = [];

  const adsCredentialId = testId('cred-brand-b');
  const getAdapter = vi.fn(() => ({
    getTopPerformers: vi.fn(async () => [
      {
        adId: 'ad-brand-b',
        clicks: 40,
        conversions: 5,
        cpa: 12,
        cpc: 1.5,
        ctr: 0.04,
        impressions: 1000,
        roas: 3.1,
        spend: 60,
      },
    ]),
    listAds: vi.fn(async () => [
      {
        bodyText: 'Brand B ad copy',
        campaignName: 'Brand B campaign',
        headlineText: 'Brand B headline',
        id: 'ad-brand-b',
        name: 'Brand B ad',
        status: 'ACTIVE',
      },
    ]),
  }));
  const adsResearchService = new AdsResearchService(
    {
      findById: vi.fn(),
      findPublicById: vi.fn(),
      findTopPerformers: vi.fn(),
    } as never,
    { findRanked: vi.fn() } as never,
    {
      findConnectedAccounts: vi.fn(),
      findOne: vi.fn(),
      findOneSelect: async (where: {
        brandId?: { in?: string[] } | string;
        id?: string;
        organizationId?: string;
      }) => {
        if (where.id !== adsCredentialId || where.organizationId !== 'org-1') {
          return null;
        }
        if (where.brandId !== undefined) {
          const allowed =
            typeof where.brandId === 'string'
              ? [where.brandId]
              : (where.brandId.in ?? []);
          if (!allowed.includes('brand-b')) {
            return null;
          }
        }
        return { accessToken: 'encrypted-token', accessTokenSecret: null };
      },
      patch: vi.fn(),
    } as never,
    { getAdapter } as never,
    { createWorkflow: vi.fn() } as never,
    { formatBrief: vi.fn(), resolveTextBrief: vi.fn() } as never,
  );
  const adsResearchHandler = new AgentAdsResearchToolHandler(
    adsResearchService,
    { findOne: vi.fn().mockResolvedValue(null) } as never,
    { findOne: vi.fn().mockResolvedValue(null) } as never,
  );

  const toolExecutor = Object.create(
    AgentToolExecutorService.prototype,
  ) as AgentToolExecutorService;
  Object.assign(toolExecutor, {
    agentScopeContextService: {
      assertConsequentialBoundary: async () => undefined,
    },
    brandAccessService: brandAccess,
    constructorName: 'AgentToolExecutorService',
    dispatchToHandler: async (
      toolName: string,
      params: Record<string, unknown>,
      ctx: ToolExecutionContext,
    ) => {
      dispatched.push({ context: ctx, params, toolName });
      if (toolName === 'get_ad_research_detail') {
        return adsResearchHandler.getAdResearchDetail(params, ctx);
      }
      return { creditsUsed: 0, data: { ok: true }, success: true };
    },
    loggerService: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
    mutationAuthorizationService: {
      authorize: async () => ({ kind: 'allow' }),
      recordApprovedMutationResult: async () => undefined,
      recordOutcome: async () => undefined,
      resolveAgentModeForContext: async () => 'auto',
    },
    routeRewriteService: {
      scopeToolResultHrefs: async (result: unknown) => result,
    },
    workObjects: { assertReady: async () => undefined },
  });

  // Wire single-node workflow runner directly to executeToolWithActionOrigin.
  const executeDirect = (
    toolName: Parameters<AgentToolExecutorService['executeTool']>[0],
    parameters: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ) =>
    (
      toolExecutor as unknown as {
        executeToolWithActionOrigin: (
          name: typeof toolName,
          params: Record<string, unknown>,
          context: ToolExecutionContext,
        ) => Promise<{ error?: string; success: boolean }>;
      }
    ).executeToolWithActionOrigin(toolName, parameters, ctx);

  return {
    actions,
    adsCredentialId,
    dispatched,
    executeDirect,
    getAdapter,
    getCapturedTurnContext: () => capturedTurnContext,
    getCapturedUiActionContext: () => capturedUiActionContext,
    scope,
    turnService,
  };
}

describe('queued and resumed agent turns preserve API key brand limits', () => {
  it('blocks a brand-limited API key from reaching another brand on a queued turn (reads and writes)', async () => {
    const keyState: KeyState = {
      allowedBrandIds: ['brand-a'],
      exists: true,
      isRevoked: false,
      scopes: ['*'],
    };
    const harness = buildQueuedTurnHarness(keyState);

    await harness.turnService.execute({
      executionId: 'exec-1',
      organizationId: 'org-1',
      request: {
        brandId: 'brand-b',
        content: 'Read and publish for brand-b',
        initiatingPrincipal: {
          apiKeyId: 'key-1',
          isApiKey: true,
          organizationId: 'org-1',
          scopes: ['*'],
          userId: 'user-1',
        },
        threadId: 'thread-1',
      },
      threadId: 'thread-1',
      userId: 'user-1',
    });

    const turnContext = harness.getCapturedTurnContext();
    expect(turnContext).toBeDefined();
    expect(turnContext?.apiKeyContext).toEqual({
      apiKeyId: 'key-1',
      isApiKey: true,
      scopes: ['*'],
    });

    const toolContext = buildToolExecutionContext(
      {
        context: turnContext as AgentChatContext,
        generationPriority: 'quality',
        policy: {
          autonomyMode: AgentAutonomyMode.SUPERVISED,
          brandId: 'brand-b',
          scope: harness.scope,
        } as never,
        source: 'chat',
        state: { toolCalls: [], totalCreditsUsed: 0 } as never,
        thinkingModel: 'model-1',
        threadId: 'thread-1',
      } as never,
      undefined,
      null,
    );

    const readResult = await harness.executeDirect(
      'get_brand_context',
      { brandId: 'brand-b' },
      toolContext,
    );
    const writeResult = await harness.executeDirect(
      'create_post',
      { brandId: 'brand-b', content: 'hello' },
      toolContext,
    );

    expect(readResult.success).toBe(false);
    expect(readResult.error).toContain('Brand access denied');
    expect(writeResult.success).toBe(false);
    expect(writeResult.error).toContain('Brand access denied');
    expect(harness.dispatched).toEqual([]);
  });

  it('refuses a revoked API key on a queued turn even when a tool has no explicit brandId', async () => {
    const keyState: KeyState = {
      allowedBrandIds: ['brand-a'],
      exists: true,
      isRevoked: true,
      scopes: ['*'],
    };
    const harness = buildQueuedTurnHarness(keyState);

    const result = await harness.executeDirect(
      'analyze_performance',
      {},
      {
        initiatingPrincipal: {
          apiKeyId: 'key-1',
          isApiKey: true,
          organizationId: 'org-1',
          scopes: ['*'],
          userId: 'user-1',
        },
        organizationId: 'org-1',
        userId: 'user-1',
      },
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('Brand access denied');
    expect(harness.dispatched).toEqual([]);
  });

  it('preserves apiKeyContext on queued UI actions and resumed recurring-task input turns', async () => {
    const keyState: KeyState = {
      allowedBrandIds: ['brand-a'],
      exists: true,
      isRevoked: false,
      scopes: ['*'],
    };
    const harness = buildQueuedTurnHarness(keyState);

    const uiAction = harness.actions.get(AGENT_RUNTIME_ACTION_IDS.UI_ACTION);
    expect(uiAction).toBeDefined();
    await uiAction?.({
      context: { organizationId: 'org-1', userId: 'user-1' },
      input: {
        request: {
          action: 'confirm_generate_media',
          initiatingPrincipal: {
            apiKeyId: 'key-1',
            isApiKey: true,
            organizationId: 'org-1',
            scopes: ['*'],
            userId: 'user-1',
          },
          payload: {},
          threadId: 'thread-1',
        },
      },
      provenance: { executionId: 'exec-ui' },
    } as never);

    expect(harness.getCapturedUiActionContext()?.apiKeyContext).toEqual({
      apiKeyId: 'key-1',
      isApiKey: true,
      scopes: ['*'],
    });

    let capturedRecurringContext: AgentChatContext | undefined;
    const recurringService = Reflect.construct(
      AgentOrchestratorRecurringTaskService,
      [
        {
          getDefaultModelKey: async () => 'model-1',
          getMaximumRoundCredits: async () => 0,
          resolveModelKey: async () => 'model-1',
        },
        {
          enforceModel: async () => 'model-1',
          resolveChatModel: async () => 'model-1',
        },
        {},
        { addMessage: async () => undefined },
        { getOrganizationCreditsBalance: async () => 100 },
        {},
        {},
        {},
        {},
        {},
        { publishStreamDoneOnly: async () => undefined },
        {
          getBinding: async () => ({
            resumeCursor: {
              awaitingField: 'prompt',
              draft: {},
              kind: 'recurring_workflow_setup',
            },
          }),
        },
      ],
    ) as AgentOrchestratorRecurringTaskService;
    (
      recurringService as unknown as {
        processRecurringTaskDraft: (params: {
          context: AgentChatContext;
        }) => Promise<{
          content: string;
          creditsUsed: number;
          metadata: Record<string, unknown>;
        }>;
      }
    ).processRecurringTaskDraft = async ({ context }) => {
      capturedRecurringContext = context;
      return { content: 'ok', creditsUsed: 0, metadata: {} };
    };

    await recurringService.resumeRecurringTaskDraftFromInput({
      answer: 'Weekly newsletter',
      executionId: 'exec-resume',
      fieldId: 'prompt',
      initiatingPrincipal: {
        apiKeyId: 'key-1',
        isApiKey: true,
        organizationId: 'org-1',
        scopes: ['*'],
        userId: 'user-1',
      },
      organizationId: 'org-1',
      scope: harness.scope,
      threadId: 'thread-1',
      userId: 'user-1',
    });

    expect(capturedRecurringContext?.apiKeyContext).toEqual({
      apiKeyId: 'key-1',
      isApiKey: true,
      scopes: ['*'],
    });
  });

  it('leaves unlimited API keys and signed-in users unaffected', async () => {
    const unlimitedKeyState: KeyState = {
      allowedBrandIds: undefined,
      exists: true,
      isRevoked: false,
      scopes: ['*'],
    };
    const harness = buildQueuedTurnHarness(unlimitedKeyState);

    const unlimitedResult = await harness.executeDirect(
      'get_brand_context',
      { brandId: 'brand-b' },
      {
        brandId: 'brand-b',
        initiatingPrincipal: {
          apiKeyId: 'key-1',
          isApiKey: true,
          organizationId: 'org-1',
          scopes: ['*'],
          userId: 'user-1',
        },
        organizationId: 'org-1',
        threadId: 'thread-1',
        userId: 'user-1',
        validatedScope: harness.scope,
      },
    );
    const userResult = await harness.executeDirect(
      'get_brand_context',
      { brandId: 'brand-b' },
      {
        brandId: 'brand-b',
        initiatingPrincipal: {
          isApiKey: false,
          organizationId: 'org-1',
          scopes: [],
          userId: 'user-1',
        },
        organizationId: 'org-1',
        threadId: 'thread-1',
        userId: 'user-1',
        validatedScope: harness.scope,
      },
    );

    expect(unlimitedResult.error).toBeUndefined();
    expect(unlimitedResult).toMatchObject({ success: true });
    expect(userResult.error).toBeUndefined();
    expect(userResult).toMatchObject({ success: true });
    expect(harness.dispatched).toHaveLength(2);
  });

  it('enforces live allowedBrandIds on queued ads tool credential lookups', async () => {
    const keyState: KeyState = {
      allowedBrandIds: ['brand-a'],
      exists: true,
      isRevoked: false,
      scopes: ['*'],
    };
    const harness = buildQueuedTurnHarness(keyState);
    await harness.turnService.execute({
      executionId: 'exec-ads-1',
      organizationId: 'org-1',
      request: {
        content: 'Inspect ad detail',
        initiatingPrincipal: {
          apiKeyId: 'key-1',
          isApiKey: true,
          organizationId: 'org-1',
          scopes: ['*'],
          userId: 'user-1',
        },
        threadId: 'thread-1',
      },
      threadId: 'thread-1',
      userId: 'user-1',
    });

    const turnContext = harness.getCapturedTurnContext();
    expect(turnContext).toBeDefined();
    if (!turnContext) throw new Error('expected captured turn context');

    // Run without an explicit brandId parameter, targeting another brand's ad credential.
    const toolContext: ToolExecutionContext = {
      apiKeyContext: turnContext.apiKeyContext,
      initiatingPrincipal: turnContext.initiatingPrincipal,
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const adsParams = {
      adAccountId: 'act_123',
      adId: 'ad-brand-b',
      credentialId: harness.adsCredentialId,
      platform: 'meta',
      source: 'my_accounts',
    };

    // 1. Key limited to ['brand-a'] cannot reach brand-b's ad credential.
    const limitedResult = await harness.executeDirect(
      'get_ad_research_detail',
      adsParams,
      toolContext,
    );
    expect(limitedResult.success).toBe(false);
    expect(limitedResult.error).toContain('was not found or is disconnected');
    expect(harness.getAdapter).not.toHaveBeenCalled();

    // 2. Narrowing the live key to [] (no brands) blocks all brands without changing the turn record.
    keyState.allowedBrandIds = [];
    const emptyResult = await harness.executeDirect(
      'get_ad_research_detail',
      adsParams,
      toolContext,
    );
    expect(emptyResult.success).toBe(false);
    expect(emptyResult.error).toContain('No brand is assigned to you');
    expect(harness.getAdapter).not.toHaveBeenCalled();

    // 3. An unlimited key (allowedBrandIds: undefined) can still reach the credential.
    keyState.allowedBrandIds = undefined;
    const unlimitedResult = await harness.executeDirect(
      'get_ad_research_detail',
      adsParams,
      toolContext,
    );
    expect(unlimitedResult.error).toBeUndefined();
    expect(unlimitedResult.success).toBe(true);
    expect(harness.getAdapter).toHaveBeenCalledTimes(1);
  });
});
