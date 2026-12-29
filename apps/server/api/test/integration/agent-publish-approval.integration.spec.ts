import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import {
  getActionOriginContext,
  runWithActionOrigin,
} from '@api/action-origin/action-origin.context';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { McpApprovalsService } from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import type { SystemWorkflowActionExecutor } from '@api/collections/workflows/system-workflow-runner.service';
import { AD_SYNC_CHILD_WORKFLOWS } from '@api/collections/workflows/templates/ad-automation-workflows.template';
import { assertYoutubeMemberApproval } from '@api/publish-approvals/youtube-member-approval';
import { AgentOrchestratorUiActionMutationService } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action-mutation.service';
import { AgentPublishApprovalService } from '@api/services/agent-orchestrator/tools/agent-publish-approval.service';
import {
  AgentToolExecutorService,
  type ToolExecutionContext,
} from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentToolMutationAuthorizationService } from '@api/services/agent-orchestrator/tools/agent-tool-mutation-authorization.service';
import { AgentWorkflowToolCreateService } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-create.service';
import { AutonomousPublishPolicyService } from '@api/services/autonomous-publishing/autonomous-publish-policy.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import type { CuratedActionName } from '@genfeedai/actions';
import {
  ActionOrigin,
  AgentAutonomyMode,
  MemberRole,
} from '@genfeedai/contracts';
import { toPrismaJson } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ConfigService as EnvironmentConfigService } from '@nestjs/config';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * The approval flow of agent calls that can publish, on the real tool
 * executor, publishing check, approval records and approval card. Only the
 * services that save a schedule or start a run are fakes, and they record what
 * they were asked to do.
 */
describe('agent approval for publishing with PostgreSQL', () => {
  let prisma: PrismaService;
  const userId = randomUUID();
  const organizationId = randomUUID();
  const brandId = randomUUID();
  let threadId: string;
  let performed: string[];
  let runOrigins: ReturnType<typeof getActionOriginContext>[];
  let executor: AgentToolExecutorService;
  let cards: AgentOrchestratorUiActionMutationService;

  type Step = { id: string; type: string; data: { config: object } };
  const step = (actionId: string, parameters: object = {}): Step => ({
    id: actionId,
    type: 'genfeedAction',
    data: { config: { actionId, parameters } },
  });
  const runChild = (childWorkflowId: string) =>
    step('workflow.run-child', { childWorkflowId });

  const workflows = new Map<
    string,
    { label: string; nodes: Step[]; edges: object[] }
  >();
  const saveWorkflow = (id: string, ...nodes: Step[]) => {
    workflows.set(id, { label: id, nodes, edges: [] });
  };
  const publishTo = (...platforms: string[]) =>
    step('publish', { brandId, platforms });
  const systemWorkflows = new Map<string, { definition: object }>(
    AD_SYNC_CHILD_WORKFLOWS.map((child) => [child.canonicalId, child]),
  );
  const workflowsService = {
    findOne: async ({ id }: { id: string }) => workflows.get(id) ?? null,
  };

  const perform = (operation: string) => {
    performed.push(operation);
    return { creditsUsed: 0, success: true };
  };

  const createRunner = () => {
    const actions = new Map<string, SystemWorkflowActionExecutor>();
    return {
      registerAction: (id: string, action: SystemWorkflowActionExecutor) => {
        actions.set(id, action);
      },
      registerWorkflow: () => undefined,
      runWorkflow: async (request: {
        actionType: string;
        inputValues?: { parameters?: Record<string, unknown> };
        runtimeContext?: unknown;
      }) => {
        const action = actions.get(request.actionType);
        if (!action) throw new Error(`Missing action ${request.actionType}`);
        const result = await action({
          context: {
            organizationId,
            runId: 'run-1',
            userId,
            workflowId: 'workflow-1',
            workflowVersionId: 'version-1',
          },
          input: request.inputValues?.parameters ?? {},
          provenance: {
            executionId: 'execution-1',
            workflowId: 'workflow-1',
            workflowLabel: request.actionType,
          },
          runtimeContext: request.runtimeContext,
        });
        return { provenance: { executionId: 'execution-1' }, result };
      },
    };
  };

  beforeAll(async () => {
    const databaseUrl = new EnvironmentConfigService().get<string>(
      'DATABASE_URL',
    );
    const url = new URL(databaseUrl ?? '');
    if (
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      !url.pathname.includes('test')
    ) {
      throw new Error(
        'Agent approval integration requires an explicit local test database.',
      );
    }
    prisma = new PrismaService(
      asConfigService({
        get: (key: string) =>
          key === 'DATABASE_URL' ? databaseUrl : undefined,
        mediaUrlConfig: { cdnUrl: 'https://example.test' },
      }),
    );
    await prisma.$connect();
    await prisma.user.create({ data: { id: userId, handle: userId } });
    await prisma.organization.create({
      data: {
        id: organizationId,
        userId,
        label: 'Approval test',
        slug: organizationId,
      },
    });

    await prisma.brand.create({
      data: {
        id: brandId,
        organizationId,
        userId,
        label: 'Approval brand',
        slug: brandId,
        agentConfig: { enabled: true, autoPublish: { enabled: true } },
      },
    });

    const logger = createMockLogger();
    const approvals = new McpApprovalsService(prisma, logger, {
      record: async () => undefined,
    } as never);
    const unused = {} as never;
    const idle = { handles: () => false } as never;
    const workflowHandler = {
      createWorkflow: async (params: Record<string, unknown>) =>
        perform(`create:${params.label}`),
      installSystemWorkflow: async (params: Record<string, unknown>) =>
        perform(`install:${params.canonicalId}`),
      setWorkflowSchedule: async (params: Record<string, unknown>) =>
        perform(`schedule:${params.workflowId}:${params.enabled}`),
      executeWorkflow: async (params: Record<string, unknown>) => {
        runOrigins.push(getActionOriginContext());
        return perform(`run:${params.workflowId}`);
      },
    } as never;
    const proactiveHandler = {
      saveContentAgent: async (params: Record<string, unknown>) =>
        perform(`agent:${params.runFrequency}`),
    } as never;
    const publishApproval = new AgentPublishApprovalService(
      prisma,
      workflowsService as never,
      {
        getWorkflow: (id: string) => systemWorkflows.get(id),
      } as never,
      new AgentWorkflowToolCreateService(
        workflowsService as never,
        unused,
        unused,
      ),
      new AutonomousPublishPolicyService(prisma, {} as never),
    );
    executor = new AgentToolExecutorService(
      logger,
      { scopeToolResultHrefs: async (result: unknown) => result } as never,
      unused,
      unused,
      idle,
      unused,
      unused,
      idle,
      idle,
      unused,
      unused,
      unused,
      unused,
      proactiveHandler,
      unused,
      unused,
      unused,
      unused,
      unused,
      workflowHandler,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      new AgentToolMutationAuthorizationService(
        logger,
        approvals,
        new AgentThreadsService(prisma, logger, {} as never),
        prisma,
        undefined,
        undefined,
        publishApproval,
      ),
      { assertConsequentialBoundary: async () => undefined } as never,
      undefined,
      createRunner() as never,
    );
    Object.assign(executor, {
      brandAccessService: brandAccessFixture(
        asPrismaService({
          apiKey: { findFirst: async () => ({ metadata: null }) },
          brand: { findFirst: async () => ({ id: brandId }) },
          member: {
            findFirst: async () => ({
              role: { key: MemberRole.ADMIN },
              brands: [],
            }),
          },
        }),
      ),
      workObjects: { assertReady: async () => undefined },
      generationSettingsHandler: idle,
      voiceHandler: { handlesList: () => false },
      avatarTwinHandler: { handlesList: () => false },
      threadHandler: idle,
    });
    executor.onModuleInit();

    cards = new AgentOrchestratorUiActionMutationService(
      approvals,
      {
        getMessagesByRoom: (room: string) =>
          prisma.agentMessage.findMany({
            where: { threadId: room, organizationId, isDeleted: false },
          }),
      } as never,
      executor,
      { finalizeStructuredAssistantTurn: async () => ({}) } as never,
      prisma,
      publishApproval,
    );
  });

  beforeEach(async () => {
    performed = [];
    runOrigins = [];
    workflows.clear();
    saveWorkflow('publishing', step('imageGen'), step('publish'));
    saveWorkflow('drafting', step('imageGen'), step('postGen'));
    threadId = randomUUID();
    // Auto mode: the mode that waives approval for everything that is not
    // public.
    await prisma.agentThread.create({
      data: { id: threadId, userId, organizationId, brandId, mode: 'auto' },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.agentMessage.deleteMany({ where: { organizationId } });
    await prisma.agentStrategy.deleteMany({ where: { organizationId } });
    await prisma.mcpApproval.deleteMany({ where: { organizationId } });
    await prisma.agentThread.deleteMany({ where: { organizationId } });
    await prisma.brand.deleteMany({ where: { organizationId } });
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  const scope = () => ({
    organizationId,
    userId,
    threadId,
    brandId,
    contextVersion: 1,
    isLegacyFallback: false,
    isVersionExplicit: true,
    source: 'explicit' as const,
  });

  const inThread = (): ToolExecutionContext => ({
    organizationId,
    userId,
    brandId,
    threadId,
    validatedScope: scope(),
    hostSupportsApproval: true,
  });

  /** The agent calls the tool; its approval card is saved to the thread. */
  const propose = async (
    toolName: CuratedActionName,
    parameters: Record<string, unknown>,
  ) => {
    const result = await executor.executeTool(toolName, parameters, inThread());
    if (result.approvalStatus === 'pending') {
      await prisma.agentMessage.create({
        data: {
          organizationId,
          threadId,
          role: 'assistant',
          metadata: toPrismaJson({ uiActions: result.nextActions ?? [] }),
        },
      });
    }
    return result;
  };

  const answer = (
    action: 'confirm_mutation' | 'decline_mutation',
    approvalId: string | undefined,
  ) =>
    cards.execute(action, {
      threadId,
      model: 'test',
      context: { organizationId, userId, scope: scope() },
      payload: {
        approvalId,
        sourceActionId: `mutation-approval:${approvalId}`,
      },
    });

  const schedule = (workflowId: string) => ({
    workflowId,
    enabled: true,
    schedule: '0 9 * * *',
  });

  it('runs a publishing schedule once, only after it is approved', async () => {
    const proposed = await propose(
      'set_workflow_schedule',
      schedule('publishing'),
    );

    expect(proposed.approvalStatus).toBe('pending');
    expect(performed).toEqual([]);
    const [card] = proposed.nextActions ?? [];
    expect(card?.description).toContain('publish or send outside');
    expect(JSON.stringify(card?.data)).not.toMatch(/fingerprint/i);

    await answer('confirm_mutation', proposed.approvalId);
    await answer('confirm_mutation', proposed.approvalId);

    expect(performed).toEqual(['schedule:publishing:true']);
  });

  it('never schedules a rejected request', async () => {
    const proposed = await propose(
      'set_workflow_schedule',
      schedule('publishing'),
    );

    await answer('decline_mutation', proposed.approvalId);
    await expect(
      answer('confirm_mutation', proposed.approvalId),
    ).rejects.toThrow('declined');

    expect(performed).toEqual([]);
  });

  it.each([
    [
      'a step is added',
      () => saveWorkflow('parent', runChild('child'), step('sendEmail')),
    ],
    ['a child workflow changes', () => saveWorkflow('child', step('sendDm'))],
    [
      'a step is re-configured',
      () => saveWorkflow('child', step('publish', { caption: 'another' })),
    ],
    [
      'the publishing step is removed',
      () => saveWorkflow('child', step('imageGen')),
    ],
  ])('asks again when %s after the request', async (_change, change) => {
    saveWorkflow('parent', runChild('child'));
    saveWorkflow('child', step('publish'));
    const proposed = await propose('set_workflow_schedule', schedule('parent'));
    expect(proposed.approvalStatus).toBe('pending');

    change();
    await answer('confirm_mutation', proposed.approvalId);

    expect(performed).toEqual([]);
  });

  it('asks for the changed workflow with a new approval', async () => {
    const proposed = await propose(
      'set_workflow_schedule',
      schedule('publishing'),
    );
    saveWorkflow('publishing', step('publish'), step('sendEmail'));
    await answer('confirm_mutation', proposed.approvalId);

    const again = await propose(
      'set_workflow_schedule',
      schedule('publishing'),
    );
    expect(again.approvalStatus).toBe('pending');
    expect(again.approvalId).not.toBe(proposed.approvalId);
    await answer('confirm_mutation', again.approvalId);

    expect(performed).toEqual(['schedule:publishing:true']);
  });

  it.each([
    ['only drafts', schedule('drafting')],
    ['is being paused', { workflowId: 'publishing', enabled: false }],
  ])('schedules at once a workflow that %s', async (_why, parameters) => {
    const result = await propose('set_workflow_schedule', parameters);

    expect(result.approvalStatus).toBeUndefined();
    expect(performed).toEqual([
      `schedule:${parameters.workflowId}:${parameters.enabled}`,
    ]);
  });

  it.each([
    ['a child workflow publishes', [runChild('child')]],
    ['its child workflow cannot be read', [runChild('missing')]],
    ['a step has no known action', [step('not-an-action')]],
    [
      'a step runs child workflows chosen as it runs',
      [step('workflow.for-each-dynamic')],
    ],
  ])('asks when %s', async (_why, nodes) => {
    saveWorkflow('parent', ...nodes);
    saveWorkflow('child', step('publish'));

    const result = await propose('set_workflow_schedule', schedule('parent'));

    expect(result.approvalStatus).toBe('pending');
    expect(performed).toEqual([]);
  });

  it.each([
    ['a publishing graph', { nodes: [step('publish')], edges: [] }],
    ['a graph generated from a description', { description: 'Post daily' }],
    [
      'a catalog entry that sends',
      {
        templateId: 'daily-trends-digest',
        metadata: { sourceType: 'system-catalog' },
      },
    ],
  ])(
    'asks before creating a scheduled workflow from %s',
    async (_from, graph) => {
      const result = await propose('create_workflow', {
        label: 'Daily',
        schedule: '0 9 * * *',
        ...graph,
      });

      expect(result.approvalStatus).toBe('pending');
      expect(performed).toEqual([]);
      await answer('confirm_mutation', result.approvalId);
      expect(performed).toEqual(['create:Daily']);
    },
  );

  it.each([
    ['without a schedule', { nodes: [step('publish')], edges: [] }],
    [
      'that only drafts',
      { schedule: '0 9 * * *', nodes: [step('postGen')], edges: [] },
    ],
    [
      'from a recurring prompt',
      { schedule: '0 9 * * *', prompt: 'A product photo' },
    ],
  ])('creates at once a workflow %s', async (_kind, graph) => {
    const result = await propose('create_workflow', {
      label: 'Quiet',
      ...graph,
    });

    expect(result.approvalStatus).toBeUndefined();
    expect(performed).toEqual(['create:Quiet']);
  });

  it('asks before installing a catalog schedule that sends', async () => {
    const sending = await propose('install_system_workflow', {
      canonicalId: 'daily-trends-digest',
    });
    const syncing = await propose('install_system_workflow', {
      canonicalId: 'ad-sync-google',
    });

    expect(sending.approvalStatus).toBe('pending');
    expect(syncing.approvalStatus).toBeUndefined();
    expect(performed).toEqual(['install:ad-sync-google']);
  });

  it.each([
    [true, 'pending'],
    [false, undefined],
  ])(
    'treats a new cadence of a content agent with auto-publish %s',
    async (autoPublishEnabled, status) => {
      const strategy = await prisma.agentStrategy.create({
        data: {
          organizationId,
          userId,
          brandId,
          label: 'Agent',
          policies: { publishPolicy: { autoPublishEnabled } },
        },
      });

      const result = await propose('save_content_agent', {
        strategyId: strategy.id,
        runFrequency: 'daily',
      });

      expect(result.approvalStatus).toBe(status);
      expect(performed).toEqual(status ? [] : ['agent:daily']);
    },
  );

  it.each([ActionOrigin.API, ActionOrigin.MCP])(
    'holds a %s call that has no thread to the same rule',
    async (origin) => {
      const context = {
        organizationId,
        userId,
        brandId,
        hostSupportsApproval: false,
        apiKeyContext: { isApiKey: true, apiKeyId: 'key-1', scopes: ['*'] },
      };
      const call = (workflowId: string) =>
        runWithActionOrigin({ origin }, () =>
          executor.executeTool(
            'set_workflow_schedule',
            schedule(workflowId),
            context,
          ),
        );

      const publishing = await call('publishing');
      const drafting = await call('drafting');

      expect(publishing.success).toBe(false);
      expect(drafting.success).toBe(true);
      expect(performed).toEqual(['schedule:drafting:true']);
    },
  );

  describe('a workflow run that publishes', () => {
    const run = { workflowId: 'campaign' };

    /** A turn a signed-in person sent in the app. */
    const fromPerson = (): ToolExecutionContext => ({
      ...inThread(),
      initiatingPrincipal: {
        isApiKey: false,
        organizationId,
        scopes: [],
        userId,
      },
    });

    /** A background turn of a content agent, in the Auto thread made for it. */
    const fromAgent = async (
      strategy: {
        platformStates?: Record<string, { autoPublishEnabled: boolean }>;
        autoPublishEnabled?: boolean;
      } = {},
    ): Promise<ToolExecutionContext> => {
      const { autoPublishEnabled = true, platformStates } = strategy;
      const created = await prisma.agentStrategy.create({
        data: {
          organizationId,
          userId,
          brandId,
          label: 'Agent',
          isActive: true,
          config: { autonomyMode: AgentAutonomyMode.AUTO_PUBLISH },
          policies: {
            publishPolicy: {
              autoPublishEnabled,
              ...(platformStates ? { platformStates } : {}),
            },
          },
        },
      });
      await prisma.agentThread.update({
        where: { id: threadId, organizationId },
        data: { source: 'proactive' },
      });
      return { ...inThread(), isProactive: true, strategyId: created.id };
    };

    const call = async (
      context: ToolExecutionContext,
      parameters: Record<string, unknown> = run,
    ) => {
      const result = await executor.executeTool(
        'execute_workflow',
        parameters,
        context,
      );
      if (result.approvalStatus === 'pending') {
        await prisma.agentMessage.create({
          data: {
            organizationId,
            threadId,
            role: 'assistant',
            metadata: toPrismaJson({ uiActions: result.nextActions ?? [] }),
          },
        });
      }
      return result;
    };

    beforeEach(() => {
      saveWorkflow(
        'campaign',
        step('imageGen'),
        publishTo('twitter', 'linkedin'),
      );
    });

    it('asks first, then runs once without asking again', async () => {
      const proposed = await call(inThread());

      expect(proposed.approvalStatus).toBe('pending');
      expect(performed).toEqual([]);
      const [card] = proposed.nextActions ?? [];
      const notice =
        'Runs the workflow "campaign", which publishes to X and LinkedIn.';
      expect(card?.description).toBe(notice);
      expect(card?.data).toMatchObject({ publishNotice: notice });
      expect(card?.data).not.toHaveProperty('estimatedCredits');

      await answer('confirm_mutation', proposed.approvalId);
      await answer('confirm_mutation', proposed.approvalId);

      expect(performed).toEqual(['run:campaign']);
    });

    it('runs at once in a conversation the person set to Auto', async () => {
      const result = await call(fromPerson());

      expect(result.approvalStatus).toBeUndefined();
      expect(performed).toEqual(['run:campaign']);
    });

    it('asks a person whose conversation is in Manual mode', async () => {
      await prisma.agentThread.update({
        where: { id: threadId, organizationId },
        data: { mode: 'manual' },
      });

      const result = await call(fromPerson());

      expect(result.approvalStatus).toBe('pending');
      expect(performed).toEqual([]);
    });

    it.each<[string, Partial<ToolExecutionContext>]>([
      ['a background turn', { isProactive: true }],
      ['a delegated turn', { isSubAgent: true }],
      [
        'an API key turn',
        { apiKeyContext: { isApiKey: true, apiKeyId: 'key-1', scopes: ['*'] } },
      ],
    ])('does not read %s as a person choosing Auto', async (_turn, turn) => {
      const result = await call({ ...fromPerson(), ...turn });

      expect(result.approvalStatus).toBe('pending');
      expect(performed).toEqual([]);
    });

    it('does not read a thread the system created in Auto as a choice', async () => {
      await prisma.agentThread.update({
        where: { id: threadId, organizationId },
        data: { source: 'proactive' },
      });

      const result = await call(fromPerson());

      expect(result.approvalStatus).toBe('pending');
    });

    it('runs at once a workflow that publishes nothing', async () => {
      const result = await call(inThread(), { workflowId: 'drafting' });

      expect(result.approvalStatus).toBeUndefined();
      expect(performed).toEqual(['run:drafting']);
    });

    it('asks only when the selected steps publish', async () => {
      const selected = await call(inThread(), {
        ...run,
        nodeIds: ['imageGen'],
      });

      expect(selected.approvalStatus).toBeUndefined();
      expect(performed).toEqual(['run:campaign']);
    });

    it('runs at once for an agent set to auto-publish', async () => {
      const result = await call(await fromAgent());

      expect(result.approvalStatus).toBeUndefined();
      expect(performed).toEqual(['run:campaign']);
    });

    it.each([
      ['auto-publish is off', { autoPublishEnabled: false }],
      [
        'a destination is blocked',
        { platformStates: { linkedin: { autoPublishEnabled: false } } },
      ],
    ])('asks an agent when %s', async (_why, strategy) => {
      const context = await fromAgent({
        ...strategy,
        ...('autoPublishEnabled' in strategy
          ? { platformStates: undefined }
          : {}),
      });

      const result = await call(context);

      expect(result.approvalStatus).toBe('pending');
      expect(performed).toEqual([]);
    });

    it.each([
      [
        'a destination is added',
        () => saveWorkflow('campaign', publishTo('twitter', 'tiktok')),
      ],
      [
        'publishing is removed',
        () => saveWorkflow('campaign', step('imageGen')),
      ],
    ])('does not run when %s after the request', async (_change, change) => {
      const proposed = await call(inThread());

      change();
      await answer('confirm_mutation', proposed.approvalId);

      expect(performed).toEqual([]);
    });

    it('does not spend an approval on other inputs', async () => {
      const proposed = await call(inThread());

      const other = await call(
        { ...inThread(), approvedApprovalId: proposed.approvalId },
        { ...run, inputs: { topic: 'another' } },
      );

      expect(other.success).toBe(false);
      expect(performed).toEqual([]);
    });

    it('leaves a YouTube upload in the run to a member', async () => {
      saveWorkflow('campaign', publishTo('youtube'));
      const proposed = await call(inThread());

      await answer('confirm_mutation', proposed.approvalId);

      expect(runOrigins).toHaveLength(1);
      expect(runOrigins[0]?.origin).toBe(ActionOrigin.AGENT);
      expect(() =>
        assertYoutubeMemberApproval('upload', runOrigins[0]),
      ).toThrow('A member must approve');
    });

    it.each([ActionOrigin.API, ActionOrigin.MCP])(
      'holds a %s call that has no thread',
      async (origin) => {
        const context = {
          organizationId,
          userId,
          brandId,
          hostSupportsApproval: false,
          apiKeyContext: { isApiKey: true, apiKeyId: 'key-1', scopes: ['*'] },
        };

        const result = await runWithActionOrigin({ origin }, () =>
          executor.executeTool('execute_workflow', run, context),
        );

        expect(result.success).toBe(false);
        expect(performed).toEqual([]);
      },
    );
  });
});
