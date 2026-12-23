import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { testMcpApprovalPricing } from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.fixture';
import { approvalGenerationConstraint } from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.schema';
import { AGENT_RUNTIME_WORKFLOW_IDS } from '@api/collections/workflows/services/agent-runtime-workflow-definitions';
import {
  buildHiddenSystemWorkflowMetadata,
  HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
  SYSTEM_WORKFLOW_PRINCIPAL_ID,
} from '@api/collections/workflows/system-workflow.contract';
import { AgentRouteRewriteService } from '@api/services/agent-orchestrator/tools/agent-route-rewrite.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentToolMutationAuthorizationService } from '@api/services/agent-orchestrator/tools/agent-tool-mutation-authorization.service';
import { buildLogicalWriteKey } from '@genfeedai/actions/server';
import { ActionOrigin, AgentAutonomyMode } from '@genfeedai/contracts';
import { type Prisma, WorkflowExecutionStatus } from '@genfeedai/prisma';
import type { LoggerService } from '@libs/logger/logger.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

describe('AgentToolMutationAuthorizationService content agent auto-publish', () => {
  function harness(mode?: 'auto') {
    const approvals = {
      createPending: vi
        .fn()
        .mockResolvedValue({ id: 'pending-id', status: 'PENDING' }),
      findActiveByIdempotencyKey: vi.fn().mockResolvedValue(null),
    };
    const service = new AgentToolMutationAuthorizationService(
      {} as never,
      approvals as never,
      {
        findOne: vi.fn().mockResolvedValue(mode ? { mode } : null),
      } as never,
      undefined,
      undefined,
      undefined,
      {
        gate: vi.fn(async (_name: string, parameters: unknown) => ({
          approvalParameters: parameters,
          isApprovalRequired: false,
          isChanged: false,
        })),
      } as never,
    );
    return { approvals, service };
  }

  it('saves a supervised content agent in auto mode without a confirmation card', async () => {
    const { approvals, service } = harness('auto');
    const result = await service.authorize(
      'save_content_agent',
      { brandId: 'brand-1', label: 'Launch writer' },
      {
        hostSupportsApproval: true,
        organizationId: 'org',
        threadId: 'thread',
        userId: 'user',
      },
      {} as never,
    );

    expect(result).toEqual({ kind: 'execute' });
    expect(approvals.createPending).not.toHaveBeenCalled();
  });

  it('requires confirmation before a content agent may publish on its own', async () => {
    const { service } = harness('auto');
    const result = await service.authorize(
      'save_content_agent',
      { autoPublish: true, brandId: 'brand-1', label: 'Live writer' },
      {
        hostSupportsApproval: true,
        organizationId: 'org',
        threadId: 'thread',
        userId: 'user',
      },
      {} as never,
    );

    expect(result).toMatchObject({
      kind: 'return',
      result: {
        approvalId: 'pending-id',
        mutationPolicy: 'approval-required',
        requiresConfirmation: true,
      },
    });
  });

  it('requires confirmation when a threadless run tries to enable auto-publish', async () => {
    const { service } = harness();
    const result = await service.authorize(
      'save_content_agent',
      { autoPublish: true, brandId: 'brand-1', label: 'Live writer' },
      {
        hostSupportsApproval: true,
        isProactive: true,
        organizationId: 'org',
        userId: 'user',
      },
      {} as never,
    );

    expect(result).toMatchObject({
      kind: 'return',
      result: { requiresConfirmation: true },
    });
  });
});

describe('AgentToolMutationAuthorizationService trusted mode', () => {
  it('requires a stored pending approval id and returns a zero-credit confirmation card', async () => {
    const createPending = vi
      .fn()
      .mockResolvedValue({ id: 'pending-id', status: 'PENDING' });
    const service = new AgentToolMutationAuthorizationService(
      {} as never,
      {
        createPending,
        findActiveByIdempotencyKey: vi.fn().mockResolvedValue(null),
      } as never,
    );
    const result = await service.authorize(
      'capture_memory',
      { content: 'Remember this' },
      {
        organizationId: 'org',
        userId: 'user',
        threadId: 'thread',
        hostSupportsApproval: true,
      },
      {} as never,
    );
    expect(result).toMatchObject({
      kind: 'return',
      result: {
        approvalId: 'pending-id',
        approvalStatus: 'pending',
        creditsUsed: 0,
        requiresConfirmation: true,
        nextActions: [
          expect.objectContaining({ type: 'mutation_approval_card' }),
        ],
      },
    });
    createPending.mockResolvedValue(undefined);
    await expect(
      service.authorize(
        'capture_memory',
        { content: 'Remember this' },
        {
          organizationId: 'org',
          userId: 'user',
          threadId: 'thread',
          hostSupportsApproval: true,
        },
        {} as never,
      ),
    ).rejects.toThrow('pending approval id');
  });
  const context = {
    organizationId: 'org',
    userId: 'user',
    agentMode: 'auto' as const,
  };
  it('ignores caller mode without a thread', async () => {
    const service = new AgentToolMutationAuthorizationService({} as never);
    expect(await service.resolveAgentModeForContext(context)).toBeUndefined();
    expect(
      await service.resolveAgentModeForContext({
        ...context,
        threadId: 'thread',
      }),
    ).toBe('manual');
  });
  it.each([
    null,
    { mode: 'broken' },
    { mode: 'manual' },
    { mode: 'plan' },
    { mode: 'auto' },
  ])('uses owned persisted mode or fails closed: %j', async (thread) => {
    const findOne = vi.fn().mockResolvedValue(thread);
    const service = new AgentToolMutationAuthorizationService(
      {} as never,
      undefined,
      { findOne } as never,
    );
    expect(
      await service.resolveAgentModeForContext({
        ...context,
        threadId: 'thread',
      }),
    ).toBe(
      thread?.mode === 'plan' || thread?.mode === 'auto'
        ? thread.mode
        : 'manual',
    );
    expect(findOne).toHaveBeenCalledWith({
      id: 'thread',
      organizationId: 'org',
      userId: 'user',
      isDeleted: false,
    });
  });
  it('rejects storage errors without executing', async () => {
    const service = new AgentToolMutationAuthorizationService(
      {} as never,
      undefined,
      { findOne: vi.fn().mockRejectedValue(new Error('offline')) } as never,
    );
    await expect(
      service.resolveAgentModeForContext({ ...context, threadId: 'thread' }),
    ).rejects.toThrow('offline');
  });
  describe('a turn in a thread shared with the member (#9963)', () => {
    const sharedContext = {
      ...context,
      threadId: 'thread',
      validatedScope: { threadOwnerUserId: 'owner', userId: 'user' } as never,
    };
    function build(saved: { agentMode: string } | null) {
      // The owner's thread is on Auto; it must never be what decides.
      const findOne = vi.fn().mockResolvedValue({ mode: 'auto' });
      const findFirst = vi.fn().mockResolvedValue(saved);
      const service = new AgentToolMutationAuthorizationService(
        {} as never,
        undefined,
        { findOne } as never,
        { setting: { findFirst } } as never,
      );
      return { findFirst, findOne, service };
    }
    it.each([
      ['auto', 'auto'],
      ['plan', 'plan'],
      ['manual', 'manual'],
      ['broken', 'manual'],
    ])('runs in the saved default mode %s as %s', async (saved, expected) => {
      const { findFirst, service } = build({ agentMode: saved });
      expect(await service.resolveAgentModeForContext(sharedContext)).toBe(
        expected,
      );
      expect(findFirst).toHaveBeenCalledWith({
        select: { agentMode: true },
        where: { isDeleted: false, userId: 'user' },
      });
    });
    it("never takes the owner's thread mode, and falls back to Manual without a saved default", async () => {
      const { findOne, service } = build(null);
      expect(await service.resolveAgentModeForContext(sharedContext)).toBe(
        'manual',
      );
      expect(findOne).not.toHaveBeenCalled();
    });
    it('falls back to Manual when settings are unavailable', async () => {
      const service = new AgentToolMutationAuthorizationService(
        {} as never,
        undefined,
        { findOne: vi.fn() } as never,
      );
      expect(await service.resolveAgentModeForContext(sharedContext)).toBe(
        'manual',
      );
    });
    it('does not trust a scope that belongs to another member', async () => {
      const { findFirst, service } = build({ agentMode: 'auto' });
      expect(
        await service.resolveAgentModeForContext({
          ...sharedContext,
          validatedScope: {
            threadOwnerUserId: 'owner',
            userId: 'someone-else',
          } as never,
        }),
      ).toBe('auto');
      expect(findFirst).not.toHaveBeenCalled();
    });
  });
});

function proactiveAuthorizationFixture() {
  const context: ToolExecutionContext = {
    organizationId: 'org',
    userId: 'user',
    threadId: 'thread',
    brandId: 'brand',
    runId: 'run',
    strategyId: 'strategy',
    isProactive: true,
    autonomyMode: AgentAutonomyMode.SUPERVISED,
    hostSupportsApproval: true,
    validatedScope: {
      organizationId: 'org',
      userId: 'user',
      threadId: 'thread',
      brandId: 'brand',
      contextVersion: 1,
      isLegacyFallback: false,
      isVersionExplicit: true,
      source: 'explicit',
    },
  };
  const data = {
    execution: {
      workflowId: 'mirror',
      workflowVersionId: 'version',
      workflow: {
        id: 'mirror',
        isDeleted: false,
        organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
        userId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
        metadata: {
          sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
          systemWorkflow: buildHiddenSystemWorkflowMetadata({
            canonicalId: AGENT_RUNTIME_WORKFLOW_IDS.TURN,
          }),
        },
      },
      workflowVersion: {
        workflowId: 'mirror',
        organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
        userId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
      },
      result: {
        inputValues: {
          request: {
            source: 'proactive',
            strategyId: 'strategy',
            threadId: 'thread',
            brandId: 'brand',
            autonomyMode: 'SUPERVISED',
            creditBudget: 100,
          },
        },
        metadata: {
          source: 'proactive',
          strategyId: 'strategy',
          threadId: 'thread',
          brandId: 'brand',
          actionType: String(AGENT_RUNTIME_WORKFLOW_IDS.TURN),
          canonicalId: String(AGENT_RUNTIME_WORKFLOW_IDS.TURN),
          isSystemAction: true,
        },
      },
    },
    thread: {
      agentStrategyId: 'strategy',
      brandId: 'brand',
      contextVersion: 1,
      mode: 'manual',
      status: 'active',
    },
    strategy: {
      config: { autonomyMode: 'SUPERVISED', isEnabled: true },
      policies: {} as Record<string, unknown>,
    },
  };
  const tx = {
    workflowExecution: {
      findFirst: vi.fn(
        async (): Promise<typeof data.execution | null> => data.execution,
      ),
    },
    agentThread: {
      findFirst: vi.fn(
        async (): Promise<typeof data.thread | null> => data.thread,
      ),
    },
    agentStrategy: {
      findFirst: vi.fn(
        async (): Promise<typeof data.strategy | null> => data.strategy,
      ),
    },
  };
  const transaction = vi.fn(
    async (callback: (client: Prisma.TransactionClient) => Promise<boolean>) =>
      callback(tx as unknown as Prisma.TransactionClient),
  );
  const approvals = {
    createPending: vi
      .fn()
      .mockResolvedValue({ id: 'pending', status: 'PENDING' }),
    findActiveByIdempotencyKey: vi.fn().mockResolvedValue(null),
  };
  const preparePost = vi.fn().mockResolvedValue({
    success: true,
    requiresConfirmation: true,
    creditsUsed: 0,
  });
  const service = new AgentToolMutationAuthorizationService(
    {} as LoggerService,
    approvals as unknown as ConstructorParameters<
      typeof AgentToolMutationAuthorizationService
    >[1],
    {
      findOne: vi.fn().mockImplementation(async () => data.thread),
    } as unknown as ConstructorParameters<
      typeof AgentToolMutationAuthorizationService
    >[2],
    asPrismaService({ $transaction: transaction }),
  );
  const routeRewriteService = new AgentRouteRewriteService(
    {} as LoggerService,
    { findOne: vi.fn().mockResolvedValue(null) },
    { findOne: vi.fn().mockResolvedValue(null) },
  );
  vi.spyOn(routeRewriteService, 'scopeToolResultHrefs').mockImplementation(
    async (result) => result,
  );
  const authorize = (
    parameters: Record<string, unknown> = {
      content: 'Text draft',
      platforms: ['linkedin'],
    },
    origin = ActionOrigin.AGENT,
  ) =>
    runWithActionOrigin({ origin }, () =>
      service.authorize('create_post', parameters, context, {
        publishHandler: { preparePost } as unknown as Parameters<
          typeof service.authorize
        >[3]['publishHandler'],
        prepareHandler: {} as Parameters<
          typeof service.authorize
        >[3]['prepareHandler'],
        routeRewriteService,
        dispatchPreview: vi.fn(),
      }),
    );
  return {
    data,
    context,
    tx,
    transaction,
    approvals,
    preparePost,
    service,
    authorize,
  };
}

describe('persisted supervised proactive text-draft authorization', () => {
  it.each(['manual', 'auto'])(
    'issues a draft-only constraint for a trusted %s thread without an approval',
    async (mode) => {
      const f = proactiveAuthorizationFixture();
      f.data.thread.mode = mode;
      expect(await f.authorize()).toEqual({
        kind: 'execute',
        constraint: 'proactive-text-draft-only',
      });
      expect(f.approvals.createPending).not.toHaveBeenCalled();
      expect(f.preparePost).not.toHaveBeenCalled();
      expect(f.transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: 'RepeatableRead',
      });
      expect(f.tx.workflowExecution.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'run',
            organizationId: 'org',
            userId: 'user',
            isDeleted: false,
            status: WorkflowExecutionStatus.RUNNING,
          },
        }),
      );
      expect(f.tx.agentThread.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'thread',
            organizationId: 'org',
            userId: 'user',
            isDeleted: false,
          },
        }),
      );
      expect(f.tx.agentStrategy.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'strategy',
            organizationId: 'org',
            userId: 'user',
            brandId: 'brand',
            isDeleted: false,
            isActive: true,
            organization: { isDeleted: false },
            brand: { organizationId: 'org', isDeleted: false },
          }),
        }),
      );
    },
  );

  const corruptions: Array<
    [string, (f: ReturnType<typeof proactiveAuthorizationFixture>) => void]
  > = [
    [
      'scope organization',
      (f) => {
        if (f.context.validatedScope)
          f.context.validatedScope.organizationId = 'foreign';
      },
    ],
    [
      'scope user',
      (f) => {
        if (f.context.validatedScope)
          f.context.validatedScope.userId = 'foreign';
      },
    ],
    [
      'scope thread',
      (f) => {
        if (f.context.validatedScope)
          f.context.validatedScope.threadId = 'foreign';
      },
    ],
    [
      'context brand',
      (f) => {
        f.context.brandId = 'foreign';
      },
    ],
    [
      'missing run',
      (f) => {
        delete f.context.runId;
      },
    ],
    [
      'missing strategy',
      (f) => {
        delete f.context.strategyId;
      },
    ],
    [
      'missing brand',
      (f) => {
        if (f.context.validatedScope) delete f.context.validatedScope.brandId;
      },
    ],
    [
      'missing execution',
      (f) => {
        f.tx.workflowExecution.findFirst.mockResolvedValue(null);
      },
    ],
    [
      'terminal execution',
      (f) => {
        f.tx.workflowExecution.findFirst.mockResolvedValue(null);
      },
    ],
    [
      'paused or deleted strategy',
      (f) => {
        f.tx.agentStrategy.findFirst.mockResolvedValue(null);
      },
    ],
    [
      'missing thread',
      (f) => {
        f.tx.agentThread.findFirst.mockResolvedValue(null);
      },
    ],
    [
      'disabled config',
      (f) => {
        f.data.strategy.config.isEnabled = false;
      },
    ],
    [
      'permissive config',
      (f) => {
        f.data.strategy.config.autonomyMode = 'AUTO_PUBLISH';
      },
    ],
    [
      'invalid config',
      (f) => {
        f.data.strategy.config.autonomyMode = 'corrupt';
      },
    ],
    [
      'Plan mode',
      (f) => {
        f.data.thread.mode = 'plan';
      },
    ],
    [
      'invalid mode',
      (f) => {
        f.data.thread.mode = 'corrupt';
      },
    ],
    [
      'archived thread',
      (f) => {
        f.data.thread.status = 'archived';
      },
    ],
    [
      'thread strategy',
      (f) => {
        f.data.thread.agentStrategyId = 'foreign';
      },
    ],
    [
      'thread brand',
      (f) => {
        f.data.thread.brandId = 'foreign';
      },
    ],
    [
      'scope version',
      (f) => {
        f.data.thread.contextVersion = 2;
      },
    ],
    [
      'request source',
      (f) => {
        f.data.execution.result.inputValues.request.source = 'conversation';
      },
    ],
    [
      'request strategy',
      (f) => {
        f.data.execution.result.inputValues.request.strategyId = 'foreign';
      },
    ],
    [
      'request thread',
      (f) => {
        f.data.execution.result.inputValues.request.threadId = 'foreign';
      },
    ],
    [
      'request brand',
      (f) => {
        f.data.execution.result.inputValues.request.brandId = 'foreign';
      },
    ],
    [
      'request autonomy',
      (f) => {
        f.data.execution.result.inputValues.request.autonomyMode =
          'AUTO_PUBLISH';
      },
    ],
    [
      'exhausted request',
      (f) => {
        f.data.execution.result.inputValues.request.creditBudget = 0;
      },
    ],
    [
      'nonfinite request budget',
      (f) => {
        f.data.execution.result.inputValues.request.creditBudget = Number.NaN;
      },
    ],
    [
      'metadata action type',
      (f) => {
        f.data.execution.result.metadata.actionType = 'other';
      },
    ],
    [
      'wrong mirror canonical identity',
      (f) => {
        f.data.execution.workflow.metadata.systemWorkflow.canonicalId = 'other';
      },
    ],
    [
      'mirror visible to an organization',
      (f) => {
        f.data.execution.workflow.metadata.systemWorkflow.visibility =
          'organization';
      },
    ],
    [
      'tenant-created mirror user',
      (f) => {
        f.data.execution.workflow.userId = 'user';
      },
    ],
    [
      'foreign pinned version organization',
      (f) => {
        f.data.execution.workflowVersion.organizationId = 'foreign';
      },
    ],
    [
      'metadata source',
      (f) => {
        f.data.execution.result.metadata.source = 'campaign';
      },
    ],
    [
      'metadata strategy',
      (f) => {
        f.data.execution.result.metadata.strategyId = 'foreign';
      },
    ],
    [
      'metadata thread',
      (f) => {
        f.data.execution.result.metadata.threadId = 'foreign';
      },
    ],
    [
      'metadata brand',
      (f) => {
        f.data.execution.result.metadata.brandId = 'foreign';
      },
    ],
    [
      'metadata canonical action',
      (f) => {
        f.data.execution.result.metadata.canonicalId = 'other';
      },
    ],
    [
      'not a system action',
      (f) => {
        f.data.execution.result.metadata.isSystemAction = false;
      },
    ],
    [
      'tenant-created mirror',
      (f) => {
        f.data.execution.workflow.organizationId = 'org';
      },
    ],
    [
      'deleted mirror',
      (f) => {
        f.data.execution.workflow.isDeleted = true;
      },
    ],
    [
      'wrong pinned version',
      (f) => {
        f.data.execution.workflowVersion.workflowId = 'other';
      },
    ],
    [
      'foreign pinned version',
      (f) => {
        f.data.execution.workflowVersion.userId = 'foreign';
      },
    ],
  ];
  it.each(corruptions)(
    'fails closed for %s rather than creating an approval',
    async (_name, corrupt) => {
      const f = proactiveAuthorizationFixture();
      corrupt(f);
      expect(await f.authorize()).toMatchObject({
        kind: 'return',
        result: { success: false, creditsUsed: 0 },
      });
      expect(f.approvals.createPending).not.toHaveBeenCalled();
      expect(f.preparePost).not.toHaveBeenCalled();
    },
  );

  it('propagates candidate database failure without granting or creating approval', async () => {
    const f = proactiveAuthorizationFixture();
    f.transaction.mockRejectedValue(new Error('database unavailable'));
    await expect(f.authorize()).rejects.toThrow('database unavailable');
    expect(f.approvals.createPending).not.toHaveBeenCalled();
  });
  it('accepts the persisted legacy spelling of supervised without accepting a permissive mode', async () => {
    const f = proactiveAuthorizationFixture();
    f.data.strategy.config.autonomyMode = 'supervised';
    expect(await f.authorize()).toEqual({
      kind: 'execute',
      constraint: 'proactive-text-draft-only',
    });
  });
  it('rejects a candidate when the optional Prisma provider is unavailable', async () => {
    const f = proactiveAuthorizationFixture();
    const service = new AgentToolMutationAuthorizationService(
      {} as LoggerService,
    );
    await expect(
      runWithActionOrigin({ origin: ActionOrigin.AGENT }, () =>
        service.authorize(
          'create_post',
          { content: 'Draft' },
          f.context,
          {} as Parameters<typeof service.authorize>[3],
        ),
      ),
    ).rejects.toThrow('authorization storage is unavailable');
  });

  it('requires persisted envelope objects rather than truthy malformed input', async () => {
    const f = proactiveAuthorizationFixture();
    f.tx.workflowExecution.findFirst.mockResolvedValue({
      ...f.data.execution,
      result: { ...f.data.execution.result, metadata: null },
    } as unknown as typeof f.data.execution);
    expect(await f.authorize()).toMatchObject({
      kind: 'return',
      result: { success: false },
    });
    expect(f.approvals.createPending).not.toHaveBeenCalled();
  });

  it('preserves the ordinary approval path when the context is not proactive', async () => {
    const f = proactiveAuthorizationFixture();
    f.context.isProactive = false;
    expect(await f.authorize()).toMatchObject({
      kind: 'return',
      result: { requiresConfirmation: true },
    });
    expect(f.transaction).not.toHaveBeenCalled();
    expect(f.approvals.createPending).toHaveBeenCalledOnce();
  });
  it.each(['contentId', 'ingredientId'])(
    'preserves the specialized publishing preview for %s',
    async (key) => {
      const f = proactiveAuthorizationFixture();
      expect(
        await f.authorize({ [key]: 'content', platforms: ['linkedin'] }),
      ).toMatchObject({
        kind: 'return',
        result: { requiresConfirmation: true },
      });
      expect(f.transaction).not.toHaveBeenCalled();
      expect(f.preparePost).toHaveBeenCalledOnce();
    },
  );
  it.each([ActionOrigin.MCP, ActionOrigin.API, ActionOrigin.CLI])(
    'does not issue a proactive exception on %s',
    async (origin) => {
      const f = proactiveAuthorizationFixture();
      const decision = await f.authorize(undefined, origin);
      expect(decision.kind).toBe('return');
      expect(f.transaction).not.toHaveBeenCalled();
      expect(f.approvals.createPending).toHaveBeenCalledOnce();
    },
  );
});

describe('earned auto-publish proactive text posts (#7338)', () => {
  function autoPublishFixture() {
    const f = proactiveAuthorizationFixture();
    f.context.autonomyMode = AgentAutonomyMode.AUTO_PUBLISH;
    f.data.execution.result.inputValues.request.autonomyMode = 'AUTO_PUBLISH';
    f.data.strategy.config.autonomyMode = 'AUTO_PUBLISH';
    return f;
  }

  it('runs an opted-in auto-publish turn through the publish gate without a card', async () => {
    const f = autoPublishFixture();
    f.data.strategy.policies = { publishPolicy: { autoPublishEnabled: true } };

    expect(await f.authorize()).toEqual({ kind: 'execute' });
    expect(f.approvals.createPending).not.toHaveBeenCalled();
    expect(f.preparePost).not.toHaveBeenCalled();
    expect(f.tx.agentStrategy.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ select: { config: true, policies: true } }),
    );
  });

  it('lets a supervised turn that opted in reach the gate, so a graduated platform can publish', async () => {
    const f = proactiveAuthorizationFixture();
    f.data.strategy.policies = { publishPolicy: { autoPublishEnabled: true } };

    expect(await f.authorize()).toEqual({ kind: 'execute' });
    expect(f.approvals.createPending).not.toHaveBeenCalled();
  });

  it('keeps an auto-publish turn draft-only while the agent has not opted in', async () => {
    const f = autoPublishFixture();
    f.data.strategy.policies = { publishPolicy: { autoPublishEnabled: false } };

    expect(await f.authorize()).toEqual({
      kind: 'execute',
      constraint: 'proactive-text-draft-only',
    });
    expect(f.approvals.createPending).not.toHaveBeenCalled();
  });

  const mismatches: Array<
    [string, (f: ReturnType<typeof autoPublishFixture>) => void]
  > = [
    [
      'a supervised stored agent',
      (f) => {
        f.data.strategy.config.autonomyMode = 'SUPERVISED';
      },
    ],
    [
      'a supervised frozen request',
      (f) => {
        f.data.execution.result.inputValues.request.autonomyMode = 'SUPERVISED';
      },
    ],
    [
      'an agent with no stored mode',
      (f) => {
        delete (f.data.strategy.config as { autonomyMode?: string })
          .autonomyMode;
      },
    ],
  ];
  it.each(mismatches)(
    'fails closed for an auto-publish turn against %s',
    async (_name, corrupt) => {
      const f = autoPublishFixture();
      f.data.strategy.policies = {
        publishPolicy: { autoPublishEnabled: true },
      };
      corrupt(f);
      expect(await f.authorize()).toMatchObject({
        kind: 'return',
        result: {
          success: false,
          error: 'Proactive text drafts require a trusted proactive execution.',
        },
      });
      expect(f.approvals.createPending).not.toHaveBeenCalled();
    },
  );
});

describe('MCP draft-only policy selection', () => {
  const context: ToolExecutionContext = {
    organizationId: 'org',
    userId: 'user',
    hostSupportsApproval: true,
  };
  function fixture(mode?: 'auto' | 'manual' | 'plan') {
    const createPending = vi
      .fn()
      .mockResolvedValue({ id: 'pending', status: 'PENDING' });
    const findOwned = vi.fn().mockResolvedValue(null);
    const service = new AgentToolMutationAuthorizationService(
      {} as never,
      {
        createPending,
        findOwned,
        findActiveByIdempotencyKey: vi.fn().mockResolvedValue(null),
      } as never,
      mode
        ? ({ findOne: vi.fn().mockResolvedValue({ mode }) } as never)
        : undefined,
    );
    return { service, createPending, findOwned };
  }
  it.each([undefined, 'auto'] as const)(
    'executes a free concrete MCP draft for mode %s',
    async (mode) => {
      const { service, createPending } = fixture(mode);
      const result = await runWithActionOrigin(
        { origin: ActionOrigin.MCP },
        () =>
          service.authorize(
            'create_post',
            { content: 'Draft' },
            { ...context, ...(mode ? { threadId: 'thread' } : {}) },
            {} as never,
          ),
      );
      expect(result).toEqual({ kind: 'execute' });
      expect(createPending).not.toHaveBeenCalled();
    },
  );
  it.each(['manual', 'plan'] as const)(
    'retains trusted %s thread policy',
    async (mode) => {
      const { service } = fixture(mode);
      const result = await runWithActionOrigin(
        { origin: ActionOrigin.MCP },
        () =>
          service.authorize(
            'create_post',
            { content: 'Draft' },
            { ...context, threadId: 'thread' },
            {} as never,
          ),
      );
      expect(result.kind).toBe('return');
    },
  );
  it.each([ActionOrigin.AGENT, ActionOrigin.API, ActionOrigin.CLI])(
    'does not apply the MCP exception to %s',
    async (origin) => {
      const { service, createPending } = fixture();
      const result = await runWithActionOrigin({ origin }, () =>
        service.authorize(
          'create_post',
          { content: 'Draft' },
          context,
          {} as never,
        ),
      );
      expect(result.kind).toBe('return');
      expect(createPending).toHaveBeenCalled();
    },
  );
  it.each([
    { content: 'Draft', scheduledAt: '2030-01-01' },
    { content: 'Draft', unknown: true },
    { content: 'Draft', confirmed: true },
  ])('executes %j: the handler keeps create_post draft-only', async (args) => {
    const { service, createPending } = fixture();
    const result = await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      service.authorize('create_post', args, context, {} as never),
    );
    expect(result).toEqual({ kind: 'execute' });
    expect(createPending).not.toHaveBeenCalled();
  });
  it('still queues a scheduled release from MCP', async () => {
    const { service, createPending } = fixture();
    const result = await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      service.authorize(
        'create_scheduled_release',
        { release: { scheduledDate: '2030-01-01T10:00:00.000Z', targets: [] } },
        context,
        {} as never,
      ),
    );
    expect(result.kind).toBe('return');
    expect(createPending).toHaveBeenCalled();
  });
  it('never skips approved-id verification for a text draft', async () => {
    const { service, findOwned } = fixture();
    await expect(
      runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
        service.authorize(
          'create_post',
          { content: 'Draft' },
          { ...context, approvedApprovalId: 'foreign' },
          {} as never,
        ),
      ),
    ).rejects.toThrow('Approval does not authorize');
    expect(findOwned).toHaveBeenCalledWith('foreign', 'org');
  });
});

describe('matched visual approval pricing carry', () => {
  const context: ToolExecutionContext = {
    organizationId: 'org',
    userId: 'user',
    approvedApprovalId: 'matched',
  };
  const args = { type: 'image', model: 'selected-model', prompt: 'A scene' };
  function fixture(
    change: 'same' | 'arguments' | 'actor' | 'claim' | 'legacy',
  ) {
    const pricingQuote = testMcpApprovalPricing();
    const approval = {
      id: 'matched',
      status: 'APPROVED',
      toolName: 'generate',
      userId: change === 'actor' ? 'other' : 'user',
      arguments: change === 'arguments' ? { ...args, model: 'other' } : args,
      idempotencyKey: buildLogicalWriteKey({
        arguments: args,
        organizationId: 'org',
        userId: 'user',
        toolName: 'generate',
      }),
      pricingQuote: change === 'legacy' ? null : pricingQuote,
      isDeleted: false,
    };
    const claimExecution = vi.fn().mockResolvedValue(change !== 'claim');
    const service = new AgentToolMutationAuthorizationService(
      {} as never,
      {
        findOwned: vi.fn().mockResolvedValue(approval),
        claimExecution,
      } as never,
    );
    return { service, claimExecution, pricingQuote };
  }
  it('returns the persisted quote only after a matched successful execution claim', async () => {
    const { service, claimExecution, pricingQuote } = fixture('same');
    await expect(
      service.authorize('generate', args, context, {} as never),
    ).resolves.toEqual({
      kind: 'execute',
      approvalId: 'matched',
      approvedGenerationQuote: approvalGenerationConstraint(pricingQuote),
    });
    expect(claimExecution).toHaveBeenCalledExactlyOnceWith('matched', 'org');
  });
  it.each(['arguments', 'actor', 'claim'] as const)(
    'rejects an unmatched %s without carrying quote authority',
    async (change) => {
      const { service, claimExecution } = fixture(change);
      await expect(
        service.authorize('generate', args, context, {} as never),
      ).rejects.toThrow();
      if (change !== 'claim') expect(claimExecution).not.toHaveBeenCalled();
    },
  );
  it('marks invalid legacy pricing as unavailable after claim so executor records the failure', async () => {
    const { service, claimExecution } = fixture('legacy');
    await expect(
      service.authorize('generate', args, context, {} as never),
    ).resolves.toEqual({
      kind: 'execute',
      approvalId: 'matched',
      approvedGenerationQuote: null,
    });
    expect(claimExecution).toHaveBeenCalled();
  });
});

describe('capture_memory exact approval redemption', () => {
  function fixture(result: Record<string, unknown> | null = null) {
    const parameters = { content: 'Remember this', brandId: 'brand' };
    const context: ToolExecutionContext = {
      organizationId: 'org',
      userId: 'user',
      threadId: 'thread',
      approvedApprovalId: 'exact-approval',
      hostSupportsApproval: true,
    };
    const approval = {
      id: 'exact-approval',
      organizationId: 'org',
      userId: 'user',
      toolName: 'capture_memory',
      status: 'APPROVED',
      isDeleted: false,
      arguments: parameters,
      result,
      idempotencyKey: buildLogicalWriteKey({
        arguments: parameters,
        organizationId: 'org',
        userId: 'user',
        threadId: 'thread',
        toolName: 'capture_memory',
      }),
    };
    const approvals = {
      findOwned: vi.fn().mockResolvedValue(approval),
      claimExecution: vi.fn().mockResolvedValue(true),
      createPending: vi.fn(),
      resolve: vi.fn(),
    };
    const threads = { findOne: vi.fn().mockResolvedValue({ mode: 'auto' }) };
    const service = new AgentToolMutationAuthorizationService(
      {} as LoggerService,
      approvals as unknown as ConstructorParameters<
        typeof AgentToolMutationAuthorizationService
      >[1],
      threads as unknown as ConstructorParameters<
        typeof AgentToolMutationAuthorizationService
      >[2],
    );
    return { service, approvals, approval, parameters, context };
  }
  it('claims the exact already-approved capture after Manual changes to Auto', async () => {
    const f = fixture();
    await expect(
      f.service.authorize(
        'capture_memory',
        f.parameters,
        f.context,
        {} as Parameters<typeof f.service.authorize>[3],
      ),
    ).resolves.toMatchObject({ kind: 'execute', approvalId: 'exact-approval' });
    expect(f.approvals.claimExecution).toHaveBeenCalledExactlyOnceWith(
      'exact-approval',
      'org',
    );
    expect(f.approvals.createPending).not.toHaveBeenCalled();
  });
  it('replays the stored result without claiming another execution in Auto', async () => {
    const result = { success: true, creditsUsed: 0, data: { id: 'memory' } };
    const f = fixture(result);
    await expect(
      f.service.authorize(
        'capture_memory',
        f.parameters,
        f.context,
        {} as Parameters<typeof f.service.authorize>[3],
      ),
    ).resolves.toMatchObject({ kind: 'return', result });
    expect(f.approvals.claimExecution).not.toHaveBeenCalled();
  });
  it.each(['PENDING', 'DECLINED'])(
    'denies an exact capture in %s state',
    async (status) => {
      const f = fixture();
      f.approval.status = status;
      await expect(
        f.service.authorize(
          'capture_memory',
          f.parameters,
          f.context,
          {} as Parameters<typeof f.service.authorize>[3],
        ),
      ).rejects.toThrow(
        'Approval does not authorize this exact tool invocation',
      );
      expect(f.approvals.claimExecution).not.toHaveBeenCalled();
    },
  );
  it('denies an exact approval with different capture content', async () => {
    const f = fixture();
    await expect(
      f.service.authorize(
        'capture_memory',
        { ...f.parameters, content: 'Different' },
        f.context,
        {} as Parameters<typeof f.service.authorize>[3],
      ),
    ).rejects.toThrow('Approval does not authorize this exact tool invocation');
    expect(f.approvals.claimExecution).not.toHaveBeenCalled();
  });
});

describe('AgentToolMutationAuthorizationService MCP approval setting', () => {
  function harness(isApprovalRequired: boolean) {
    const approvals = {
      createPending: vi
        .fn()
        .mockResolvedValue({ id: 'pending-id', status: 'PENDING' }),
      findActiveByIdempotencyKey: vi.fn().mockResolvedValue(null),
    };
    const policy = {
      isApprovalRequired: vi.fn().mockResolvedValue(isApprovalRequired),
    };
    const service = new AgentToolMutationAuthorizationService(
      {} as never,
      approvals as never,
      undefined,
      undefined,
      undefined,
      policy as never,
    );
    const authorize = (
      toolName: Parameters<typeof service.authorize>[0],
      origin: ActionOrigin,
      context: Partial<ToolExecutionContext> = {},
    ) =>
      runWithActionOrigin({ origin }, () =>
        service.authorize(
          toolName,
          { prompt: 'A product shot' },
          {
            hostSupportsApproval: true,
            organizationId: 'org',
            userId: 'user',
            ...context,
          },
          {} as never,
        ),
      );
    return { approvals, authorize, policy };
  }

  it('queues an MCP credit spender while the setting still requires approval', async () => {
    const { approvals, authorize, policy } = harness(true);
    const result = await authorize('generate_turbo_content', ActionOrigin.MCP);

    expect(result.kind).toBe('return');
    expect(policy.isApprovalRequired).toHaveBeenCalledWith('org', 'user');
    expect(approvals.createPending).toHaveBeenCalledOnce();
  });

  it('runs an MCP credit spender directly once the organization and member both opt out', async () => {
    const { approvals, authorize, policy } = harness(false);
    const result = await authorize('generate_turbo_content', ActionOrigin.MCP);

    expect(result).toEqual({ kind: 'execute' });
    expect(policy.isApprovalRequired).toHaveBeenCalledWith('org', 'user');
    expect(approvals.createPending).not.toHaveBeenCalled();
  });

  it('never waives approval for an outbound tool', async () => {
    const { approvals, authorize, policy } = harness(false);
    const result = await authorize(
      'create_scheduled_release',
      ActionOrigin.MCP,
    );

    expect(result.kind).toBe('return');
    expect(policy.isApprovalRequired).not.toHaveBeenCalled();
    expect(approvals.createPending).toHaveBeenCalledOnce();
  });

  it.each([ActionOrigin.UI, ActionOrigin.API, ActionOrigin.CLI])(
    'does not apply the MCP setting to %s calls',
    async (origin) => {
      const { approvals, authorize, policy } = harness(false);
      const result = await authorize('generate_turbo_content', origin);

      expect(result.kind).toBe('return');
      expect(policy.isApprovalRequired).not.toHaveBeenCalled();
      expect(approvals.createPending).toHaveBeenCalledOnce();
    },
  );
});

describe('AgentToolMutationAuthorizationService generation hold', () => {
  function harness() {
    const service = new AgentToolMutationAuthorizationService(
      {} as never,
      {
        createPending: vi
          .fn()
          .mockResolvedValue({ id: 'pending-id', status: 'PENDING' }),
        findActiveByIdempotencyKey: vi.fn().mockResolvedValue(null),
      } as never,
      { findOne: vi.fn().mockResolvedValue({ mode: 'auto' }) } as never,
    );
    const reviewCard = {
      creditsUsed: 0,
      requiresConfirmation: true,
      success: true,
    };
    const collaborators = {
      prepareHandler: {
        prepareGeneration: vi.fn().mockResolvedValue(reviewCard),
      },
      routeRewriteService: {
        scopeToolResultHrefs: vi.fn(async (result: unknown) => result),
      },
    };
    return { collaborators, reviewCard, service };
  }

  const context: ToolExecutionContext = {
    hostSupportsApproval: true,
    organizationId: 'org',
    threadId: 'thread',
    userId: 'user',
  };
  const image = { prompt: 'A trail junction at dusk', type: 'image' };

  it('runs an image directly in Auto mode when the user did not hold it', async () => {
    const { collaborators, service } = harness();

    const result = await service.authorize(
      'generate',
      image,
      context,
      collaborators as never,
    );

    expect(result).toEqual({ kind: 'execute' });
  });

  it('returns the cost review instead of generating when the user said to hold', async () => {
    const { collaborators, reviewCard, service } = harness();

    const result = await service.authorize(
      'generate',
      image,
      { ...context, isGenerationReviewRequested: true },
      collaborators as never,
    );

    expect(result).toEqual({ kind: 'return', result: reviewCard });
  });

  it('lets an approved card run even when the hold is still set', async () => {
    const { collaborators, service } = harness();

    const result = await service.authorize(
      'generate',
      image,
      {
        ...context,
        confirmationOrigin: 'thread-ui-action',
        isGenerationReviewRequested: true,
      },
      collaborators as never,
    );

    expect(result).toEqual({ kind: 'execute' });
  });
});
