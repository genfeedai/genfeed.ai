import {
  getActionOriginContext,
  runWithActionOrigin,
} from '@api/action-origin/action-origin.context';
import { AGENT_RUNTIME_ACTION_IDS } from '@api/collections/workflows/services/agent-runtime-workflow-definitions';
import { SYSTEM_WORKFLOW_PRINCIPAL_ID } from '@api/collections/workflows/system-workflow.contract';
import {
  AGENT_RUNTIME_TURN_SOURCE,
  HELPER_AGENT_TURN_SOURCE,
} from '@api/collections/workflows/system-workflow-definition';
import type { SystemWorkflowActionExecutor } from '@api/collections/workflows/system-workflow-runner.service';
import { AgentTurnWorkflowExecutionService } from '@api/services/agent-orchestrator/agent-turn-workflow-execution.service';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import {
  ActionOrigin,
  AgentAutonomyMode,
  AgentMessageRole,
  AgentThreadMode,
} from '@genfeedai/contracts';
import { evaluateAgentAutoPublishPolicy } from '@genfeedai/contracts/api-types/contracts/agent-auto-publish.contract';
import {
  GenerationEntryAttribution,
  GenerationEntryChannel,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import { describe, expect, it, vi } from 'vitest';

function setup(
  source = 'proactive',
  priorMessageCount = 0,
  threadMode?: AgentThreadMode,
  resolveSharedThreadOwner?: ReturnType<typeof vi.fn>,
  threadOwnerUserId = 'user',
) {
  const countMessages = vi.fn().mockResolvedValue(priorMessageCount);
  const getMessagesByRoom = vi.fn().mockResolvedValue([
    {
      role: AgentMessageRole.ASSISTANT,
      content: 'Completed',
      metadata: {},
    },
  ]);
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue([{ allocated: 0, charged: 0 }]),
    agentThread: {
      findFirst: vi.fn().mockResolvedValue({
        brandId: 'brand',
        contextVersion: 1,
        status: 'active',
        agentStrategyId: 'strategy',
      }),
    },
    agentStrategy: { findFirst: vi.fn().mockResolvedValue({ id: 'strategy' }) },
    workflowExecution: {
      findFirst: vi.fn().mockResolvedValue({
        result: { metadata: { source, strategyId: 'strategy' } },
        workflow: { organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID },
      }),
    },
  };
  const scope = { brandId: 'brand', organizationId: 'org', contextVersion: 1 };
  const context = {
    resolveSharedThreadOwner,
    resolveSystemPromptAndModel: vi.fn().mockResolvedValue({
      preparedScope: { existingScope: scope },
      model: 'model',
      policy: { autonomyMode: AgentAutonomyMode.SUPERVISED },
      systemPrompt: 'brand voice and feedback memory',
      memories: ['feedback'],
    }),
  };
  const plan = {
    tryHandlePlanModeTurnStream: vi.fn().mockResolvedValue(false),
  };
  const turboRun = {
    tryHandleTurboRunTurnStream: vi.fn().mockResolvedValue(false),
  };
  const recurring = {
    tryHandleRecurringTaskDraftTurnStream: vi.fn().mockResolvedValue(false),
  };
  const stream = { runStreamLoop: vi.fn().mockResolvedValue(undefined) };
  const actions = new Map<string, SystemWorkflowActionExecutor>();
  const workflows = {
    registerAction: vi.fn(
      (id: string, executor: SystemWorkflowActionExecutor) =>
        actions.set(id, executor),
    ),
  };
  const service = Reflect.construct(AgentTurnWorkflowExecutionService, [
    prisma,
    {
      findOne: vi.fn().mockResolvedValue({}),
      findOneSelect: delegateFindOneSelect(),
    },
    {
      findOne: vi.fn().mockResolvedValue({
        title: 'Agent',
        userId: threadOwnerUserId,
        ...(threadMode ? { mode: threadMode } : {}),
      }),
      findOneSelect: delegateFindOneSelect(),
    },
    {
      addMessage: vi.fn(),
      countMessages,
      getMessagesByRoom,
    },
    { checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(true) },
    {
      getDefaultModelKey: vi.fn().mockResolvedValue('model'),
      getMaximumRoundCredits: vi.fn().mockResolvedValue(1),
    },
    context,
    plan,
    turboRun,
    recurring,
    stream,
    {},
    {},
    { publishTurnPhase: vi.fn() },
    { recordThreadTurnRequested: vi.fn() },
    {
      runExclusive: vi.fn(async (_id: string, run: () => Promise<void>) =>
        run(),
      ),
      runHostedTurn: vi.fn(async (_turn: unknown, run: () => Promise<void>) =>
        run(),
      ),
    },
    { upsertBinding: vi.fn() },
    workflows,
  ]) as AgentTurnWorkflowExecutionService;
  return {
    countMessages,
    getMessagesByRoom,
    service,
    prisma,
    plan,
    turboRun,
    recurring,
    stream,
    context,
    actions,
  };
}
const workflowContext = {
  organizationId: 'org',
  userId: 'user',
  executionId: 'run',
};
const request = {
  content: 'Generate 5 posts this week',
  source: 'proactive',
  threadId: 'thread',
  brandId: 'brand',
  strategyId: 'strategy',
  creditBudget: 5,
  autonomyMode: AgentAutonomyMode.SUPERVISED,
};

describe('a turn stopped before its reply (#14755)', () => {
  const chat = { content: 'Hello', source: 'agent', threadId: 'thread' };
  const earlierReply = {
    content: 'The previous answer',
    metadata: { totalCreditsUsed: 3 },
    role: AgentMessageRole.ASSISTANT,
  };
  const runTurn = async (messages: unknown[], isStopped: boolean) => {
    const { getMessagesByRoom, prisma, service, stream } = setup('agent');
    getMessagesByRoom.mockResolvedValue(messages);
    const prepared = await service.prepare(chat, workflowContext);
    stream.runStreamLoop.mockImplementation(async () => {
      prisma.workflowExecution.findFirst.mockResolvedValue({
        status: isStopped ? 'CANCELLED' : 'RUNNING',
      });
    });
    return service.execute(prepared.state);
  };

  it.each([
    ['the first message of a chat', []],
    ['a later message', [earlierReply]],
  ])('ends without a reply or a failure on %s', async (_label, messages) => {
    await expect(runTurn(messages, true)).resolves.toMatchObject({
      content: '',
      creditsUsed: 0,
      summary: '',
      threadId: 'thread',
    });
  });

  it('still fails a turn that ran to its end without a reply', async () => {
    await expect(runTurn([], false)).rejects.toThrow(
      'Agent turn completed without an assistant message',
    );
  });
});

describe('trusted proactive turn limits and memory routing', () => {
  it('executes configured cadence through the active workflow before paid chat inference', async () => {
    const { service, turboRun, context } = setup('proactive');
    const final = {
      artifactReferences: [],
      artifactVersionPinIds: [],
      content: 'Reserve replenished',
      summary: 'Reserve replenished',
      creditsUsed: 2,
      model: null,
      threadId: 'thread',
    };
    Object.assign(turboRun, {
      tryExecuteCadence: vi.fn().mockResolvedValue(final),
    });
    const prepared = await service.prepare(request, workflowContext);
    await expect(service.execute(prepared.state)).resolves.toEqual(final);
    expect(context.resolveSystemPromptAndModel).not.toHaveBeenCalled();
  });
  it.each([NaN, Infinity, -1, '5', null])(
    'rejects malformed credit caps before execution: %s',
    async (creditBudget) => {
      const { service, stream } = setup();
      await expect(
        service.prepare({ ...request, creditBudget }, workflowContext),
      ).rejects.toThrow('finite and nonnegative');
      expect(stream.runStreamLoop).not.toHaveBeenCalled();
    },
  );
  it('rejects zero budget and invalid autonomy', async () => {
    const { service } = setup();
    await expect(
      service.prepare({ ...request, creditBudget: 0 }, workflowContext),
    ).rejects.toThrow('exhausted');
    await expect(
      service.prepare(
        { ...request, autonomyMode: 'unrestricted' },
        workflowContext,
      ),
    ).rejects.toThrow('unsupported');
  });
  it('projects the persisted invocation entry into execution and rejects malformed labels', async () => {
    const { service, stream } = setup();
    const generationEntry = {
      channel: GenerationEntryChannel.DESKTOP,
      attribution: GenerationEntryAttribution.CLIENT_REPORTED,
    };
    const prepared = await service.prepare(
      { ...request, generationEntry },
      workflowContext,
    );
    expect(prepared.state.request.generationEntry).toEqual(generationEntry);
    await service.execute(prepared.state);
    expect(stream.runStreamLoop.mock.calls[0][0]).toMatchObject({
      generationEntry,
    });
    const legacy = await service.prepare(request, workflowContext);
    expect(legacy.state.request).not.toHaveProperty('generationEntry');
    const malformed = await service.prepare(
      {
        ...request,
        generationEntry: { channel: 'desktop', attribution: 'server_verified' },
      },
      workflowContext,
    );
    expect(malformed.state.request).not.toHaveProperty('generationEntry');
  });

  it('restores the queued entry at the worker boundary while retaining the proven actor', async () => {
    const { service, actions } = setup();
    const generationEntry = {
      channel: GenerationEntryChannel.DESKTOP,
      attribution: GenerationEntryAttribution.CLIENT_REPORTED,
    };
    const prepared = await service.prepare(
      { ...request, generationEntry },
      workflowContext,
    );
    service.onModuleInit();
    vi.spyOn(service, 'execute').mockImplementationOnce(async (state) => {
      expect(getActionOriginContext()).toEqual({
        origin: ActionOrigin.API,
        actorUserId: 'actor',
        apiKeyId: 'key',
        generationEntry,
      });
      return {
        artifactReferences: [],
        artifactVersionPinIds: [],
        content: 'done',
        creditsUsed: 0,
        model: null,
        summary: 'done',
        threadId: state.threadId,
      };
    });
    const infer = actions.get(AGENT_RUNTIME_ACTION_IDS.TURN_INFER);
    if (!infer) throw new Error('Missing inference worker action');
    await runWithActionOrigin(
      {
        origin: ActionOrigin.API,
        actorUserId: 'actor',
        apiKeyId: 'key',
        generationEntry: {
          channel: GenerationEntryChannel.API,
          attribution: GenerationEntryAttribution.SERVER_VERIFIED,
        },
      },
      () =>
        infer({
          context: {
            organizationId: 'org',
            runId: 'run',
            userId: 'user',
            workflowId: 'workflow',
            workflowVersionId: 'version',
          },
          input: { state: prepared.state },
          provenance: {
            executionId: 'run',
            workflowId: 'workflow',
            workflowLabel: 'Agent',
          },
        }),
    );
    expect(service.execute).toHaveBeenCalledOnce();
  });

  it('requires trusted execution provenance and strategy scope', async () => {
    const { service, prisma } = setup('api');
    await expect(service.prepare(request, workflowContext)).rejects.toThrow(
      'trusted internal',
    );
    prisma.workflowExecution.findFirst.mockResolvedValue({
      result: { metadata: { source: 'proactive', strategyId: 'strategy' } },
      workflow: { organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID },
    });
    prisma.agentStrategy.findFirst.mockResolvedValue(null as never);
    await expect(service.prepare(request, workflowContext)).rejects.toThrow(
      'trusted internal',
    );
  });
  it('runs a campaign or event turn under its strategy limits', async () => {
    const { service } = setup(AGENT_RUNTIME_TURN_SOURCE);
    const prepared = await service.prepare(
      { ...request, source: 'agent' },
      workflowContext,
    );
    expect(prepared.state.request).toMatchObject({
      autonomyMode: AgentAutonomyMode.SUPERVISED,
      creditBudget: 5,
    });
  });
  it.each([AGENT_RUNTIME_TURN_SOURCE, 'proactive'])(
    'honours the %s mark only on a run of a server-owned workflow',
    async (source) => {
      const { service, prisma } = setup();
      prisma.workflowExecution.findFirst.mockResolvedValue({
        result: { metadata: { source, strategyId: 'strategy' } },
        workflow: { organizationId: 'org' },
      });
      await expect(service.prepare(request, workflowContext)).rejects.toThrow(
        'trusted internal',
      );
    },
  );
  it('refuses a server-started turn that names no strategy of its own', async () => {
    const { service, prisma } = setup();
    prisma.workflowExecution.findFirst.mockResolvedValue({
      result: { metadata: { source: AGENT_RUNTIME_TURN_SOURCE } },
      workflow: { organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID },
    });
    await expect(
      service.prepare({ ...request, source: 'agent' }, workflowContext),
    ).rejects.toThrow('trusted internal');
  });
  it('projects trusted limits and uses assembled memory while bypassing deterministic paths', async () => {
    const { service, stream, plan, turboRun, recurring } = setup();
    const prepared = await service.prepare(request, workflowContext);
    expect(prepared.state.request).toMatchObject({
      creditBudget: 5,
      autonomyMode: AgentAutonomyMode.SUPERVISED,
      source: 'proactive',
    });
    await service.execute(prepared.state);
    expect(plan.tryHandlePlanModeTurnStream).not.toHaveBeenCalled();
    expect(turboRun.tryHandleTurboRunTurnStream).not.toHaveBeenCalled();
    expect(
      recurring.tryHandleRecurringTaskDraftTurnStream,
    ).not.toHaveBeenCalled();
    expect(stream.runStreamLoop).toHaveBeenCalledWith(
      expect.objectContaining({
        creditBudget: 5,
        autonomyMode: AgentAutonomyMode.SUPERVISED,
        strategyId: 'strategy',
      }),
      'thread',
      'brand voice and feedback memory',
      'model',
      1,
      expect.anything(),
      undefined,
      ['feedback'],
      undefined,
      'proactive',
      '',
      expect.any(String),
      undefined,
    );
  });
  it('carries the agent brief targets into the turn context', async () => {
    const { service, stream } = setup();
    const agentBrief = { platforms: ['linkedin', 'tiktok'], topics: ['craft'] };
    const prepared = await service.prepare(
      { ...request, agentBrief },
      workflowContext,
    );
    expect(prepared.state.request.agentBrief).toEqual(agentBrief);
    await service.execute(prepared.state);
    expect(stream.runStreamLoop.mock.calls[0][0]).toMatchObject({
      agentBrief,
      creditBudget: 5,
      autonomyMode: AgentAutonomyMode.SUPERVISED,
    });
  });
  it('rejects agent brief targets outside a trusted proactive run', async () => {
    const { service } = setup(AGENT_RUNTIME_TURN_SOURCE);
    await expect(
      service.prepare(
        {
          ...request,
          source: 'agent',
          agentBrief: { platforms: ['linkedin'], topics: [] },
        },
        workflowContext,
      ),
    ).rejects.toThrow('trusted internal');
    await expect(
      service.prepare(
        { ...request, agentBrief: { platforms: [''] } },
        workflowContext,
      ),
    ).rejects.toThrow('non-empty strings');
  });
  it("keeps the agent's name on its conversation instead of retitling it", async () => {
    const { service, stream } = setup('proactive', 0);
    const prepared = await service.prepare(request, workflowContext);
    await service.execute(prepared.state);
    expect(stream.runStreamLoop.mock.calls[0][10]).toBe('');
  });
  it.each([
    ['a turn another agent started', true],
    ['a person’s follow-up', undefined],
  ])('tells the tools of %s who started it', async (_label, isSubAgent) => {
    const { service, stream } = setup('agent');
    const prepared = await service.prepare(
      {
        content: 'Draft a thread',
        threadId: 'thread',
        source: 'agent',
        ...(isSubAgent ? { isSubAgent } : {}),
      },
      workflowContext,
    );
    await service.execute(prepared.state);

    expect(stream.runStreamLoop.mock.calls[0][0].isSubAgent).toBe(isSubAgent);
  });
  it('holds a retried turn to what its retry was given, not to the budget it first had', async () => {
    const { service, stream, prisma } = setup('proactive');
    const prepared = await service.prepare(request, workflowContext);
    // The first attempt charged 3 of 5 credits; the retry was given 1 more.
    prisma.workflowExecution.findFirst.mockResolvedValue({
      result: { metadata: { retryCreditAllowance: 4 } },
      strategyId: 'strategy',
    } as never);
    prisma.$queryRaw.mockResolvedValue([{ allocated: 0, charged: 3 }]);

    await service.execute(prepared.state);

    expect(stream.runStreamLoop.mock.calls[0]?.[0]).toMatchObject({
      creditBudget: 1,
    });
  });
  describe('a helper given part of a run’s budget', () => {
    const helperRequest = { ...request, isSubAgent: true, source: 'agent' };
    const trustHelper = (
      prisma: ReturnType<typeof setup>['prisma'],
      metadata: Record<string, unknown> = {},
      organizationId = SYSTEM_WORKFLOW_PRINCIPAL_ID,
    ) =>
      prisma.workflowExecution.findFirst.mockResolvedValue({
        result: {
          metadata: {
            source: HELPER_AGENT_TURN_SOURCE,
            spendStrategyId: 'strategy',
            ...metadata,
          },
        },
        workflow: { organizationId },
      } as never);

    it('runs under the limits the server gave it', async () => {
      const { service, prisma } = setup();
      trustHelper(prisma);

      const prepared = await service.prepare(helperRequest, workflowContext);

      expect(prepared.state.request).toMatchObject({
        autonomyMode: AgentAutonomyMode.SUPERVISED,
        creditBudget: 5,
      });
    });

    it.each([
      ['a chat turn', { source: 'AgentTurnAcceptanceService.accept' }, {}],
      ['a helper of another agent', { spendStrategyId: 'other' }, {}],
      ['a helper of no agent', { spendStrategyId: undefined }, {}],
      ['a turn no agent started', {}, { isSubAgent: undefined }],
      ['a proactive turn', {}, { source: 'proactive' }],
      ['a helper without a budget', {}, { creditBudget: undefined }],
    ])('refuses limits on %s', async (_label, metadata, overrides) => {
      const { service, prisma } = setup();
      trustHelper(prisma, metadata);

      await expect(
        service.prepare({ ...helperRequest, ...overrides }, workflowContext),
      ).rejects.toThrow('trusted internal');
    });

    it('is honoured only on a run of a server-owned workflow', async () => {
      const { service, prisma } = setup();
      trustHelper(prisma, {}, 'org');

      await expect(
        service.prepare(helperRequest, workflowContext),
      ).rejects.toThrow('trusted internal');
    });

    it.each([
      [AgentAutonomyMode.SUPERVISED, AgentAutonomyMode.AUTO_PUBLISH],
      [AgentAutonomyMode.AUTO_PUBLISH, AgentAutonomyMode.SUPERVISED],
    ])(
      'is supervised when its parent is %s and its own mode is %s',
      async (autonomyMode, ownMode) => {
        const { service, prisma, context, stream } = setup();
        trustHelper(prisma);
        context.resolveSystemPromptAndModel.mockResolvedValue({
          model: 'model',
          policy: { autonomyMode: ownMode },
          preparedScope: { existingScope: { brandId: 'brand' } },
        } as never);
        const prepared = await service.prepare(
          { ...helperRequest, autonomyMode },
          workflowContext,
        );

        await service.execute(prepared.state);

        const [turnContext, , , , , policy] =
          stream.runStreamLoop.mock.calls[0];
        expect(turnContext.autonomyMode).toBe(AgentAutonomyMode.SUPERVISED);
        expect(policy.autonomyMode).toBe(AgentAutonomyMode.SUPERVISED);
      },
    );
  });
  describe('a helper of a run without a budget', () => {
    const helperRequest = {
      autonomyMode: AgentAutonomyMode.SUPERVISED,
      content: 'Draft a post',
      isSubAgent: true,
      source: 'agent',
      threadId: 'thread',
    };
    const queueAs = (
      prisma: ReturnType<typeof setup>['prisma'],
      source: string,
      organizationId = SYSTEM_WORKFLOW_PRINCIPAL_ID,
    ) =>
      prisma.workflowExecution.findFirst.mockResolvedValue({
        // The strategy its spend counts toward gives it none of its trust.
        result: { metadata: { source, spendStrategyId: 'strategy' } },
        workflow: { organizationId },
      } as never);

    const { SUPERVISED, AUTO_PUBLISH } = AgentAutonomyMode;
    it.each([
      [SUPERVISED, AUTO_PUBLISH, true],
      [AUTO_PUBLISH, SUPERVISED, true],
      [SUPERVISED, SUPERVISED, true],
      [AUTO_PUBLISH, AUTO_PUBLISH, false],
    ])(
      'of a %s parent, with %s of its own, has its posts wait for review: %s',
      async (autonomyMode, ownMode, requiresApproval) => {
        const { service, prisma, context, stream } = setup();
        queueAs(prisma, HELPER_AGENT_TURN_SOURCE);
        context.resolveSystemPromptAndModel.mockResolvedValue({
          model: 'model',
          policy: { autonomyMode: ownMode },
          preparedScope: { existingScope: { brandId: 'brand' } },
        } as never);

        const prepared = await service.prepare(
          { ...helperRequest, autonomyMode },
          workflowContext,
        );
        await service.execute(prepared.state);

        const [turnContext, , , , , policy] =
          stream.runStreamLoop.mock.calls[0];
        for (const mode of [turnContext.autonomyMode, policy.autonomyMode])
          expect(
            evaluateAgentAutoPublishPolicy({
              autonomyMode: mode,
              brandAutoPublishEnabled: true,
              channel: 'instagram',
            }).requiresApproval,
          ).toBe(requiresApproval);
        expect(turnContext).not.toHaveProperty('strategyId');
        expect(turnContext).not.toHaveProperty('creditBudget');
      },
    );

    it.each([
      ['a strategy', { strategyId: 'strategy' }],
      ['a budget', { creditBudget: 5 }],
      ['proactive targets', { agentBrief: { contentTypes: ['image'] } }],
      ['a proactive source', { source: 'proactive' }],
      ['no agent that started it', { isSubAgent: undefined }],
    ])('is refused with %s', async (_label, overrides) => {
      const { service, prisma } = setup();
      queueAs(prisma, HELPER_AGENT_TURN_SOURCE);

      await expect(
        service.prepare({ ...helperRequest, ...overrides }, workflowContext),
      ).rejects.toThrow();
    });

    it.each([
      ['a chat turn', 'AgentTurnAcceptanceService.accept', undefined],
      ['a workflow of an organization', HELPER_AGENT_TURN_SOURCE, 'org'],
    ])('is refused on %s', async (_label, source, organizationId) => {
      const { service, prisma } = setup();
      queueAs(prisma, source, organizationId);

      await expect(
        service.prepare(helperRequest, workflowContext),
      ).rejects.toThrow('trusted internal');
    });

    it('leaves a person’s follow-up in its thread to that turn’s own mode', async () => {
      const { service, context, stream } = setup('agent');
      context.resolveSystemPromptAndModel.mockResolvedValue({
        model: 'model',
        policy: { autonomyMode: AUTO_PUBLISH },
        preparedScope: { existingScope: { brandId: 'brand' } },
      } as never);
      const prepared = await service.prepare(
        { content: 'Post it', source: 'agent', threadId: 'thread' },
        workflowContext,
      );

      await service.execute(prepared.state);

      expect(stream.runStreamLoop.mock.calls[0][5].autonomyMode).toBe(
        AUTO_PUBLISH,
      );
    });
  });
  it('takes earlier charges and helpers’ budgets off a turn that is run again', async () => {
    const { service, stream, prisma } = setup('proactive');
    const prepared = await service.prepare(request, workflowContext);
    prisma.workflowExecution.findFirst.mockResolvedValue(null as never);
    prisma.$queryRaw.mockResolvedValueOnce([{ allocated: 1, charged: 2 }]);

    await service.execute(prepared.state);

    expect(stream.runStreamLoop.mock.calls[0]?.[0]).toMatchObject({
      allocatedCredits: 1,
      creditBudget: 3,
    });
  });
  it('preserves ordinary interactive routing', async () => {
    const { service, plan, turboRun, recurring, prisma } = setup('api');
    const prepared = await service.prepare(
      { content: 'Create a weekly task', threadId: 'thread', source: 'agent' },
      workflowContext,
    );
    expect(prisma.workflowExecution.findFirst).not.toHaveBeenCalled();
    await service.execute(prepared.state);
    expect(plan.tryHandlePlanModeTurnStream).toHaveBeenCalledOnce();
    expect(turboRun.tryHandleTurboRunTurnStream).toHaveBeenCalledOnce();
    expect(
      recurring.tryHandleRecurringTaskDraftTurnStream,
    ).toHaveBeenCalledOnce();
  });
  it('runs the turn on the chokepoint-resolved model and policy', async () => {
    const { service, stream, context } = setup('proactive');
    context.resolveSystemPromptAndModel.mockResolvedValue({
      preparedScope: {
        existingScope: {
          brandId: 'brand',
          contextVersion: 1,
          organizationId: 'org',
        },
      },
      model: 'deepseek/deepseek-v4.1-flash-1017',
      policy: {
        autonomyMode: AgentAutonomyMode.SUPERVISED,
        thinkingModelOverride: null,
      },
      systemPrompt: 'brand voice and feedback memory',
      memories: ['feedback'],
    });
    const prepared = await service.prepare(request, workflowContext);
    await service.execute(prepared.state);

    const call = stream.runStreamLoop.mock.calls[0];
    expect(call?.[3]).toBe('deepseek/deepseek-v4.1-flash-1017');
    expect(call?.[5]).toEqual(
      expect.objectContaining({ thinkingModelOverride: null }),
    );
  });
});

describe('authenticated principal restored at the worker boundary', () => {
  const principal = {
    isApiKey: false,
    organizationId: 'org',
    scopes: [],
    userId: 'user',
  };
  const interactive = {
    content: 'Create a weekly task',
    source: 'agent',
    threadId: 'thread',
  };

  it('gives an accepted interactive turn the principal it was accepted for', async () => {
    const { service, stream } = setup('api');
    const prepared = await service.prepare(
      { ...interactive, initiatingPrincipal: principal },
      workflowContext,
    );
    await service.execute(prepared.state);
    expect(stream.runStreamLoop.mock.calls[0][0]).toMatchObject({
      initiatingPrincipal: principal,
    });
  });

  it('keeps an API key identity intact', async () => {
    const { service, stream } = setup('api');
    const apiKeyPrincipal = {
      ...principal,
      apiKeyId: 'key-1',
      isApiKey: true,
      scopes: ['posts:schedule'],
    };
    const prepared = await service.prepare(
      { ...interactive, initiatingPrincipal: apiKeyPrincipal },
      workflowContext,
    );
    await service.execute(prepared.state);
    expect(stream.runStreamLoop.mock.calls[0][0]).toMatchObject({
      initiatingPrincipal: apiKeyPrincipal,
    });
  });

  it('drops a principal issued for another user or organization', async () => {
    const { service, stream } = setup('api');
    for (const stale of [
      { ...principal, userId: 'someone-else' },
      { ...principal, organizationId: 'other-org' },
    ]) {
      const prepared = await service.prepare(
        { ...interactive, initiatingPrincipal: stale },
        workflowContext,
      );
      await service.execute(prepared.state);
    }
    for (const call of stream.runStreamLoop.mock.calls) {
      expect(call[0]).not.toHaveProperty('initiatingPrincipal');
    }
  });

  it('never gives a proactive strategy turn a principal, even if one is planted', async () => {
    const { service, stream } = setup();
    const prepared = await service.prepare(
      { ...request, initiatingPrincipal: principal },
      workflowContext,
    );
    await service.execute(prepared.state);
    expect(stream.runStreamLoop.mock.calls[0][0]).not.toHaveProperty(
      'initiatingPrincipal',
    );
  });

  it('gives a thread UI action the principal it was accepted for', async () => {
    const { service, actions } = setup('api');
    service.onModuleInit();
    const uiAction = actions.get(AGENT_RUNTIME_ACTION_IDS.UI_ACTION);
    if (!uiAction) throw new Error('Missing ui-action worker action');
    const execute = vi
      .spyOn(service, 'executeUiAction')
      .mockResolvedValue({} as never);
    await uiAction({
      context: {
        organizationId: 'org',
        runId: 'run',
        userId: 'user',
        workflowId: 'workflow',
        workflowVersionId: 'version',
      },
      input: {
        request: {
          action: 'confirm_install_official_workflow',
          initiatingPrincipal: principal,
          threadId: 'thread',
        },
      },
      provenance: {
        executionId: 'run',
        workflowId: 'workflow',
        workflowLabel: 'Agent',
      },
    });
    expect(execute).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ initiatingPrincipal: principal }),
    );
  });
});

describe('thread title seeding', () => {
  const interactive = {
    content: 'Try again',
    source: 'agent',
    threadId: 'thread',
  };

  it('seeds the title from the first message of a new thread', async () => {
    const { service, stream } = setup('api', 0);
    const prepared = await service.prepare(interactive, workflowContext);
    await service.execute(prepared.state);

    expect(stream.runStreamLoop.mock.calls[0]?.[10]).toBe('Agent');
  });

  it('excludes the already-persisted first user message when deciding the turn is the first', async () => {
    const { service, countMessages } = setup('api', 0);
    const prepared = await service.prepare(interactive, workflowContext);
    await service.execute(prepared.state);

    expect(countMessages).toHaveBeenCalledWith('thread', {
      excludeMessageId: workflowContext.executionId,
    });
  });

  it('never retitles the thread on follow-up messages', async () => {
    const { service, stream, plan } = setup('api', 2);
    const prepared = await service.prepare(interactive, workflowContext);
    await service.execute(prepared.state);

    expect(stream.runStreamLoop.mock.calls[0]?.[10]).toBe('');
    expect(plan.tryHandlePlanModeTurnStream).toHaveBeenCalledWith(
      expect.objectContaining({ seedTitle: '' }),
      expect.anything(),
    );
  });
});

describe('immediate media turns', () => {
  const mediaState = {
    organizationId: 'org',
    request: {
      content: 'Create and render a five-second branded video',
      generationMode: 'video',
      source: 'api',
    },
    threadId: 'thread',
    userId: 'user',
  };

  async function runMediaTurn(
    threadMode?: AgentThreadMode,
    threadOwnerUserId = 'user',
  ) {
    const { service } = setup(
      'api',
      0,
      threadMode,
      undefined,
      threadOwnerUserId,
    );
    const executeUiAction = vi
      .spyOn(service, 'executeUiAction')
      .mockResolvedValue({
        creditsUsed: 0,
        message: { content: 'Video generation accepted.', metadata: {} },
        threadId: 'thread',
      } as never);
    const result = await (
      service as unknown as {
        tryExecuteMediaTurn: (
          state: unknown,
          context: unknown,
        ) => Promise<unknown>;
      }
    ).tryExecuteMediaTurn(mediaState, workflowContext);
    return { executeUiAction, result };
  }

  it('does not charge a Plan thread before the plan is approved (#7680)', async () => {
    const { executeUiAction, result } = await runMediaTurn(
      AgentThreadMode.PLAN,
    );
    expect(result).toBeNull();
    expect(executeUiAction).not.toHaveBeenCalled();
  });

  it('does not charge a Manual thread before it confirms the cost', async () => {
    const { executeUiAction, result } = await runMediaTurn(
      AgentThreadMode.MANUAL,
    );
    expect(result).toBeNull();
    expect(executeUiAction).not.toHaveBeenCalled();
  });

  it('still runs a locked video turn in Auto mode', async () => {
    const { executeUiAction, result } = await runMediaTurn(
      AgentThreadMode.AUTO,
    );
    expect(result).not.toBeNull();
    expect(executeUiAction).toHaveBeenCalledTimes(1);
  });

  it("does not charge a member's turn in another member's Auto thread (#9963)", async () => {
    const { executeUiAction, result } = await runMediaTurn(
      AgentThreadMode.AUTO,
      'owner',
    );
    expect(result).toBeNull();
    expect(executeUiAction).not.toHaveBeenCalled();
  });

  describe('a queued turn sent in a thread shared with the sender (#9937)', () => {
    const memberContext = {
      executionId: 'run',
      organizationId: 'org',
      userId: 'member',
    };
    const plainRequest = {
      brandId: 'brand',
      clientRequestId: 'shared-turn',
      content: 'Draft a post',
      threadId: 'thread',
    };
    const sharedSetup = (resolveOwner: ReturnType<typeof vi.fn>) => {
      const setupResult = setup('api', 0, undefined, resolveOwner);
      // Only the owner's own lookup finds the thread.
      setupResult.prisma.agentThread.findFirst.mockImplementation(
        ({ where }: { where: { userId: string } }) =>
          Promise.resolve(
            where.userId === 'owner'
              ? {
                  agentStrategyId: null,
                  brandId: 'brand',
                  contextVersion: 2,
                  status: 'active',
                }
              : null,
          ),
      );
      return setupResult;
    };

    it('prepares the turn as the sender once their share is re-proved', async () => {
      const resolveOwner = vi.fn().mockResolvedValue('owner');
      const { service } = sharedSetup(resolveOwner);

      const prepared = await service.prepare(plainRequest, memberContext);

      expect(resolveOwner).toHaveBeenCalledWith(memberContext, 'thread');
      expect(prepared.state.userId).toBe('member');
      expect(prepared.contextVersion).toBe(2);
    });

    it('refuses the turn when the share was removed while it queued', async () => {
      const resolveOwner = vi
        .fn()
        .mockRejectedValue(new Error('Thread not found'));
      const { service } = sharedSetup(resolveOwner);

      await expect(
        service.prepare(plainRequest, memberContext),
      ).rejects.toThrow('Thread not found');
    });

    it('does not re-check the share for the owner own thread', async () => {
      const resolveOwner = vi.fn();
      const { service } = sharedSetup(resolveOwner);

      await service.prepare(plainRequest, {
        ...memberContext,
        userId: 'owner',
      });

      expect(resolveOwner).not.toHaveBeenCalled();
    });
  });
});
