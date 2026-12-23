import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { McpApprovalsService } from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import type { SystemWorkflowActionExecutor } from '@api/collections/workflows/system-workflow-runner.service';
import { AgentOrchestratorUiActionMutationService } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action-mutation.service';
import { AgentLivestreamToolHandler } from '@api/services/agent-orchestrator/tools/agent-livestream-tool-handler.service';
import {
  AgentToolExecutorService,
  type ToolExecutionContext,
} from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentToolMutationAuthorizationService } from '@api/services/agent-orchestrator/tools/agent-tool-mutation-authorization.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import { ActionOrigin, MemberRole } from '@genfeedai/contracts';
import { toPrismaJson } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ConfigService as EnvironmentConfigService } from '@nestjs/config';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * The approval flow of agent actions that post in public, on the real tool
 * executor, approval records and approval card. Only the services that reach a
 * platform are fakes, and they record what they were asked to do.
 */
describe('agent approval for public actions with PostgreSQL', () => {
  let prisma: PrismaService;
  const userId = randomUUID();
  const organizationId = randomUUID();
  const brandId = randomUUID();
  let threadId: string;
  let performed: string[];
  let executor: AgentToolExecutorService;
  let cards: AgentOrchestratorUiActionMutationService;

  const record = (operation: string) => async () => {
    performed.push(operation);
    return { status: 'active' };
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
      },
    });

    const logger = createMockLogger();
    const approvals = new McpApprovalsService(prisma, logger, {
      record: async () => undefined,
    } as never);
    const bot = {
      id: 'bot-1',
      label: 'Show bot',
      platforms: ['youtube'],
      category: 'livestream_chat',
      brandId,
    };
    const livestream = new AgentLivestreamToolHandler(
      { findOne: async () => ({ id: brandId }) } as never,
      { findOne: async () => null } as never,
      { create: record('create'), findOne: async () => bot } as never,
      {
        getOrCreateSession: async () => ({ status: 'stopped' }),
        pauseSession: record('pause_session'),
        resumeSession: record('resume_session'),
        sendNow: async (_bot: unknown, payload: { message?: string }) => {
          performed.push(`send_now:${payload.message}`);
          return { status: 'active' };
        },
        setManualOverride: record('set_override'),
        startSession: record('start_session'),
        stopSession: record('stop_session'),
      } as never,
    );
    const unused = {} as never;
    const idle = { handles: () => false } as never;
    executor = new AgentToolExecutorService(
      logger,
      { scopeToolResultHrefs: async (result: unknown) => result } as never,
      unused,
      unused,
      idle,
      unused,
      livestream,
      idle,
      idle,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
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
      { resolve: async () => null } as never,
    );
  });

  beforeEach(async () => {
    performed = [];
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
  const propose = async (parameters: Record<string, unknown>) => {
    const result = await executor.executeTool(
      'manage_livestream_bot',
      parameters,
      inThread(),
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

  it.each([
    [{ action: 'start_session' }, 'start_session'],
    [{ action: 'resume_session' }, 'resume_session'],
    [{ action: 'set_override', topic: 'launch' }, 'set_override'],
    [{ action: 'send_now', message: 'hello' }, 'send_now:hello'],
  ])('runs %o once, only after it is approved', async (call, operation) => {
    const parameters = { botId: 'bot-1', ...call };
    const proposed = await propose(parameters);

    expect(proposed.approvalStatus).toBe('pending');
    expect(performed).toEqual([]);

    await answer('confirm_mutation', proposed.approvalId);
    await answer('confirm_mutation', proposed.approvalId);

    expect(performed).toEqual([operation]);

    // A later identical call is a new request.
    const again = await propose(parameters);
    expect(again.approvalStatus).toBe('pending');
    expect(again.approvalId).not.toBe(proposed.approvalId);
    expect(performed).toEqual([operation]);
  });

  it('never runs a rejected action', async () => {
    const proposed = await propose({
      botId: 'bot-1',
      action: 'send_now',
      message: 'hello',
    });

    await answer('decline_mutation', proposed.approvalId);
    await expect(
      answer('confirm_mutation', proposed.approvalId),
    ).rejects.toThrow('declined');

    expect(performed).toEqual([]);
  });

  it('asks again when the call changes after it was approved', async () => {
    const proposed = await propose({
      botId: 'bot-1',
      action: 'send_now',
      message: 'hello',
    });
    await answer('confirm_mutation', proposed.approvalId);
    const changed = { botId: 'bot-1', action: 'send_now', message: 'other' };

    const reused = await executor
      .executeTool('manage_livestream_bot', changed, {
        ...inThread(),
        approvedApprovalId: proposed.approvalId,
      })
      .catch((error: Error) => ({ success: false, error: error.message }));
    const again = await propose(changed);

    expect(reused.success).toBe(false);
    expect(again.approvalStatus).toBe('pending');
    expect(performed).toEqual(['send_now:hello']);
  });

  it.each(['pause_session', 'stop_session'])(
    'runs %s at once, because it only turns the bot off',
    async (action) => {
      const result = await propose({ botId: 'bot-1', action });

      expect(result.success).toBe(true);
      expect(result.approvalStatus).toBeUndefined();
      expect(performed).toEqual([action]);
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

      const sent = await runWithActionOrigin({ origin }, () =>
        executor.executeTool(
          'manage_livestream_bot',
          { botId: 'bot-1', action: 'send_now', message: 'hello' },
          context,
        ),
      );
      const stopped = await runWithActionOrigin({ origin }, () =>
        executor.executeTool(
          'manage_livestream_bot',
          { botId: 'bot-1', action: 'stop_session' },
          context,
        ),
      );

      expect(sent.success).toBe(false);
      expect(stopped.success).toBe(true);
      expect(performed).toEqual(['stop_session']);
    },
  );
});
