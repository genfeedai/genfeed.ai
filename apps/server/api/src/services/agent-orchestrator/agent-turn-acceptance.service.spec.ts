import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { readAgentThreadModelChoices } from '@api/collections/agent-threads/utils/agent-thread-model-choices.util';
import {
  ActionOrigin,
  AgentAutonomyMode,
  AgentGenerationMode,
  AgentType,
  BrandInterviewStatus,
  RouterPriority,
} from '@genfeedai/contracts';
import {
  GenerationEntryAttribution,
  GenerationEntryChannel,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AgentTurnAcceptanceService,
  buildAgentTurnIdempotencyKey,
} from './agent-turn-acceptance.service';

describe('AgentTurnAcceptanceService', () => {
  const logger = {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const prisma = {
    agentThread: {
      createMany: vi.fn(),
      findFirst: vi.fn(),
      findFirstOrThrow: vi.fn(),
      upsert: vi.fn(),
    },
    brandInterview: {
      updateMany: vi.fn(),
      findFirst: vi.fn(),
    },
    agentMessage: { findFirst: vi.fn() },
    workflowExecution: { findFirst: vi.fn() },
  };
  const scopeService = {
    prepareForTurn: vi.fn(),
    resolveCreatedThreadScope: vi.fn(),
  };
  const workflowRunner = {
    enqueueWorkflow: vi.fn(),
  };
  const agentMessagesService = {
    addMessage: vi.fn(),
  };

  const streamPublisher = { publishTurnAccepted: vi.fn() };

  const threadEngine = { getSnapshot: vi.fn(), resolveInputRequest: vi.fn() };
  const turnClaims = { assertNotRunningLocally: vi.fn() };
  let service: AgentTurnAcceptanceService;

  beforeEach(() => {
    vi.resetAllMocks();
    threadEngine.getSnapshot.mockResolvedValue({ pendingInputRequests: [] });
    service = new AgentTurnAcceptanceService(
      logger as never,
      prisma as never,
      scopeService as never,
      workflowRunner as never,
      agentMessagesService as never,
      threadEngine as never,
      streamPublisher as never,
      turnClaims as never,
    );
    scopeService.prepareForTurn.mockResolvedValue({
      initialBrandId: 'brand-1',
      initialScopeFields: {
        brandId: 'brand-1',
        contextVersion: 1,
      },
    });
    // A thread table with its primary key. `upsert` behaves as Prisma runs one
    // with filters beside the id: a read, then an insert that can lose.
    const threads = new Map<string, Record<string, unknown>>();
    prisma.agentThread.createMany.mockImplementation(async ({ data }) => {
      for (const row of data) {
        if (!threads.has(row.id)) threads.set(row.id, row);
      }
    });
    prisma.agentThread.findFirst.mockImplementation(
      async ({ where }) => threads.get(where.id) ?? null,
    );
    prisma.agentThread.upsert.mockImplementation(async ({ create }) => {
      const existing = threads.get(create.id);
      await Promise.resolve();
      if (existing) return existing;
      if (threads.has(create.id)) {
        throw Object.assign(new Error('Unique constraint failed'), {
          code: 'P2002',
        });
      }
      threads.set(create.id, create);
      return create;
    });
    workflowRunner.enqueueWorkflow.mockResolvedValue({
      executionId: 'execution-1',
    });
    scopeService.resolveCreatedThreadScope.mockImplementation(
      ({ brandId, organizationId, threadId, userId }) =>
        Promise.resolve({
          brandId,
          contextVersion: 1,
          isLegacyFallback: false,
          isVersionExplicit: true,
          organizationId,
          source: 'thread_created',
          threadId,
          userId,
        }),
    );
    agentMessagesService.addMessage.mockResolvedValue({});
  });

  it('queues nothing while a computer runs a turn in the thread', async () => {
    scopeService.prepareForTurn.mockResolvedValue({
      existingScope: { contextVersion: 1, threadId: 'thread-1' },
    });
    prisma.agentThread.findFirstOrThrow.mockResolvedValue({
      brandId: null,
      contextVersion: 1,
      id: 'thread-1',
      status: 'active',
    });
    turnClaims.assertNotRunningLocally.mockRejectedValue(
      new Error('running on a computer'),
    );

    await expect(
      service.accept(
        { clientRequestId: 'r-1', content: 'Hi', threadId: 'thread-1' },
        { organizationId: 'org-1', userId: 'user-1' },
      ),
    ).rejects.toThrow('running on a computer');
    expect(turnClaims.assertNotRunningLocally).toHaveBeenCalledWith(
      'thread-1',
      'org-1',
    );
    expect(workflowRunner.enqueueWorkflow).not.toHaveBeenCalled();
    expect(agentMessagesService.addMessage).not.toHaveBeenCalled();
  });

  it('creates the conversation with the picks made before its first message', async () => {
    await service.accept(
      {
        clientRequestId: 'picked-first',
        content: 'A coast',
        modelChoices: { image: { choiceId: 'hd', modelKey: '' } },
      },
      { organizationId: 'org-1', userId: 'user-1' },
    );

    const [create] = prisma.agentThread.createMany.mock.calls[0][0].data;
    expect(readAgentThreadModelChoices(create.config)).toEqual({
      image: { choiceId: 'hd', modelKey: '' },
    });
  });

  it('gives two identical sends made at once the same accepted turn', async () => {
    const send = () =>
      service.accept(
        { clientRequestId: 'sent-twice', content: 'A coast' },
        { organizationId: 'org-1', userId: 'user-1' },
      );

    const [first, second] = await Promise.all([send(), send()]);

    expect({ ...second, queuedAt: first.queuedAt }).toEqual(first);
  });

  it('refuses a thread id that is taken by a thread the request cannot read', async () => {
    prisma.agentThread.findFirst.mockResolvedValue(null);

    await expect(
      service.accept(
        { clientRequestId: 'taken', content: 'A coast' },
        { organizationId: 'org-1', userId: 'user-1' },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(workflowRunner.enqueueWorkflow).not.toHaveBeenCalled();
  });

  it.each([
    ['a turn another agent started', true],
    ['a turn a person sent', undefined],
  ])('queues %s as such', async (_label, isSubAgent) => {
    await service.accept(
      {
        clientRequestId: 'who-started',
        content: 'A coast',
        ...(isSubAgent ? { isSubAgent } : {}),
      },
      { organizationId: 'org-1', userId: 'user-1' },
    );

    const [queued] = workflowRunner.enqueueWorkflow.mock.calls[0];
    expect(queued.inputValues.request.isSubAgent).toBe(isSubAgent);
  });

  it('takes a budget only from the server, never from the request', async () => {
    const context = { organizationId: 'org-1', userId: 'user-1' };
    await service.accept(
      {
        autonomyMode: AgentAutonomyMode.AUTO_PUBLISH,
        clientRequestId: 'client',
        content: 'A coast',
        creditBudget: 1_000,
      },
      context,
    );
    await service.accept(
      {
        clientRequestId: 'helper',
        content: 'A coast',
        creditBudget: 1_000,
        isSubAgent: true,
      },
      context,
      {
        autonomyMode: AgentAutonomyMode.SUPERVISED,
        budget: {
          creditBudget: 20,
          parentRunId: 'run-1',
          strategyId: 'strategy-1',
        },
      },
    );

    const [client, helper] = workflowRunner.enqueueWorkflow.mock.calls.map(
      ([queued]) => queued,
    );
    for (const key of ['autonomyMode', 'creditBudget', 'strategyId'])
      expect(client.inputValues.request).not.toHaveProperty(key);
    expect(client.source).toBe('AgentTurnAcceptanceService.accept');
    expect(helper).toMatchObject({
      inputValues: {
        request: {
          autonomyMode: AgentAutonomyMode.SUPERVISED,
          creditBudget: 20,
          isSubAgent: true,
          strategyId: 'strategy-1',
        },
      },
      metadata: { spendRunId: 'run-1', spendStrategyId: 'strategy-1' },
      source: 'AgentSpawnService.spawnSubAgent',
    });
    // Its own key, so it does not read as one of the agent's scheduled runs.
    expect(helper.metadata).not.toHaveProperty('strategyId');
  });

  it('takes a helper’s autonomy mode only from the server, with no budget or strategy', async () => {
    await service.accept(
      {
        autonomyMode: AgentAutonomyMode.AUTO_PUBLISH,
        clientRequestId: 'helper',
        content: 'A coast',
        isSubAgent: true,
      },
      { organizationId: 'org-1', userId: 'user-1' },
      { autonomyMode: AgentAutonomyMode.SUPERVISED },
    );

    const [helper] = workflowRunner.enqueueWorkflow.mock.calls[0];
    expect(helper).toMatchObject({
      inputValues: { request: { autonomyMode: AgentAutonomyMode.SUPERVISED } },
      source: 'AgentSpawnService.spawnSubAgent',
    });
    for (const key of ['creditBudget', 'strategyId'])
      expect(helper.inputValues.request).not.toHaveProperty(key);
    for (const key of ['spendRunId', 'spendStrategyId'])
      expect(helper.metadata).not.toHaveProperty(key);
  });

  it('captures each invocation entry instead of caller or conversation source labels', async () => {
    const generationEntry = {
      channel: GenerationEntryChannel.DESKTOP,
      attribution: GenerationEntryAttribution.CLIENT_REPORTED,
    };
    await runWithActionOrigin(
      { origin: ActionOrigin.UI, generationEntry },
      () =>
        service.accept(
          {
            clientRequestId: 'entry',
            content: 'A coast',
            generationEntry: {
              channel: GenerationEntryChannel.MCP,
              attribution: GenerationEntryAttribution.SERVER_VERIFIED,
            },
          },
          { organizationId: 'org-1', userId: 'user-1' },
        ),
    );
    expect(
      workflowRunner.enqueueWorkflow.mock.calls[0][0].inputValues.request
        .generationEntry,
    ).toEqual(generationEntry);
    await service.accept(
      { clientRequestId: 'entry-old', content: 'A forest' },
      { organizationId: 'org-1', userId: 'user-1' },
    );
    expect(
      workflowRunner.enqueueWorkflow.mock.calls[1][0].inputValues.request
        .generationEntry,
    ).toBeUndefined();
  });

  it('persists only the current turn normalized explicit selections', async () => {
    const context = { organizationId: 'org-1', userId: 'user-1' };
    await service.accept(
      {
        clientRequestId: 'skills-turn',
        content: 'A coast',
        requestedSkillSlugs: ['Cinema', 'cinema'],
      },
      context,
    );
    expect(
      workflowRunner.enqueueWorkflow.mock.calls[0][0].inputValues.request
        .requestedSkillSlugs,
    ).toEqual(['cinema']);
    expect(
      agentMessagesService.addMessage.mock.calls[0][0].metadata
        .requestedSkillSlugs,
    ).toEqual(['cinema']);
    await service.accept(
      { clientRequestId: 'next-turn', content: 'A forest' },
      context,
    );
    expect(
      workflowRunner.enqueueWorkflow.mock.calls[1][0].inputValues.request,
    ).not.toHaveProperty('requestedSkillSlugs');
    await expect(
      service.accept(
        {
          clientRequestId: 'bad-turn',
          content: 'A coast',
          requestedSkillSlugs: ['bad_slug'],
        },
        context,
      ),
    ).rejects.toThrow();
    expect(workflowRunner.enqueueWorkflow).toHaveBeenCalledTimes(2);
  });

  it('signals successful enqueue before a blocked user-message write or acknowledgement, without a worker', async () => {
    let releaseEnqueue!: () => void;
    let enteredEnqueue!: () => void;
    let releaseMessage!: () => void;
    let enteredMessage!: () => void;
    const enqueueGate = new Promise<void>((resolve) => {
      releaseEnqueue = resolve;
    });
    const enqueueEntered = new Promise<void>((resolve) => {
      enteredEnqueue = resolve;
    });
    const messageGate = new Promise<void>((resolve) => {
      releaseMessage = resolve;
    });
    const messageEntered = new Promise<void>((resolve) => {
      enteredMessage = resolve;
    });
    workflowRunner.enqueueWorkflow.mockImplementationOnce(async () => {
      enteredEnqueue();
      await enqueueGate;
      return { executionId: 'accepted-execution' };
    });
    agentMessagesService.addMessage.mockImplementationOnce(async () => {
      enteredMessage();
      await messageGate;
      return {};
    });
    let acknowledged = false;
    const turn = service
      .accept(
        { clientRequestId: 'accepted-request', content: 'Private prompt' },
        { organizationId: 'org-1', userId: 'user-1' },
      )
      .then((result) => {
        acknowledged = true;
        return result;
      });
    try {
      await enqueueEntered;
      expect(streamPublisher.publishTurnAccepted).not.toHaveBeenCalled();
      expect(agentMessagesService.addMessage).not.toHaveBeenCalled();
      releaseEnqueue();
      await messageEntered;
      expect(acknowledged).toBe(false);
      expect(
        streamPublisher.publishTurnAccepted,
      ).toHaveBeenCalledExactlyOnceWith({
        acceptedAt: expect.any(String),
        clientRequestId: 'accepted-request',
        organizationId: 'org-1',
        runId: 'accepted-execution',
        threadId: agentMessagesService.addMessage.mock.calls[0][0].room,
        userId: 'user-1',
      });
      expect(
        streamPublisher.publishTurnAccepted.mock.invocationCallOrder[0],
      ).toBeLessThan(
        agentMessagesService.addMessage.mock.invocationCallOrder[0],
      );
      expect(
        Number.isNaN(
          Date.parse(
            streamPublisher.publishTurnAccepted.mock.calls[0][0].acceptedAt,
          ),
        ),
      ).toBe(false);
    } finally {
      releaseEnqueue();
      releaseMessage();
      await turn;
    }
    expect(await turn).toMatchObject({
      executionId: 'accepted-execution',
      status: 'queued',
    });
  });

  it('contains accepted publication failure and logs only a sanitized run identifier', async () => {
    streamPublisher.publishTurnAccepted.mockRejectedValueOnce(
      new Error('Bearer private-token Private prompt'),
    );
    workflowRunner.enqueueWorkflow.mockResolvedValueOnce({
      executionId: 'run-1\n\t',
    });
    await expect(
      service.accept(
        { clientRequestId: 'failure-request', content: 'Private prompt' },
        { organizationId: 'org-1', userId: 'user-1' },
      ),
    ).resolves.toMatchObject({ executionId: 'run-1\n\t', status: 'queued' });
    expect(streamPublisher.publishTurnAccepted).toHaveBeenCalledOnce();
    expect(agentMessagesService.addMessage).toHaveBeenCalledOnce();
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
      'Agent turn accepted publication failed',
      { runId: 'run-1' },
    );
  });

  it.each(['snapshot', 'resolution'])(
    'accepts a turn when pending input %s fails',
    async (failure) => {
      scopeService.prepareForTurn.mockResolvedValue({
        existingScope: {
          threadId: 'thread-1',
          brandId: 'brand-1',
          contextVersion: 1,
        },
      });
      prisma.agentThread.findFirstOrThrow.mockResolvedValue({
        id: 'thread-1',
        brandId: 'brand-1',
        contextVersion: 1,
        status: 'active',
      });
      if (failure === 'snapshot')
        threadEngine.getSnapshot.mockRejectedValueOnce(
          new Error('snapshot conflict'),
        );
      else {
        threadEngine.getSnapshot.mockResolvedValueOnce({
          pendingInputRequests: [
            { requestId: 'ask-1', allowFreeText: true, options: [] },
          ],
        });
        threadEngine.resolveInputRequest.mockRejectedValueOnce(
          new Error('resolution conflict'),
        );
      }
      const result = await service.accept(
        {
          brandId: 'brand-1',
          clientRequestId: 'retry-input',
          threadId: 'thread-1',
          content: 'My answer',
          source: 'agent',
        },
        {
          organizationId: 'org-1',
          userId: 'user-1',
          apiKeyContext: { isApiKey: false, scopes: [] },
        },
      );
      expect(result.status).toBe('queued');
      expect(workflowRunner.enqueueWorkflow).toHaveBeenCalledOnce();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Pending agent input'),
        expect.objectContaining({ organizationId: 'org-1' }),
      );
    },
  );

  it('durably acknowledges a new turn with stable request, execution, thread, and context identity', async () => {
    const acknowledgement = await service.accept(
      {
        brandId: 'brand-1',
        clientRequestId: '018f6f76-b821-7a51-82af-93d0ecac2101',
        content: 'Generate an image of a lighthouse',
        source: 'agent',
      },
      {
        apiKeyContext: { isApiKey: false, scopes: [] },
        organizationId: 'org-1',
        userId: 'user-1',
      },
    );

    expect(acknowledgement).toEqual({
      brandId: 'brand-1',
      clientRequestId: '018f6f76-b821-7a51-82af-93d0ecac2101',
      contextId: `${acknowledgement.threadId}:v1`,
      contextVersion: 1,
      executionId: 'execution-1',
      queuedAt: expect.any(String),
      status: 'queued',
      threadId: expect.any(String),
    });
    expect(workflowRunner.enqueueWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: 'agent.turn.execute',
        canonicalId: 'agent.turn.execute',
        idempotencyKey: buildAgentTurnIdempotencyKey(
          'org-1',
          'user-1',
          '018f6f76-b821-7a51-82af-93d0ecac2101',
        ),
        inputValues: {
          request: expect.objectContaining({
            brandId: 'brand-1',
            clientRequestId: acknowledgement.clientRequestId,
            content: 'Generate an image of a lighthouse',
            source: 'agent',
            threadId: acknowledgement.threadId,
          }),
        },
        metadata: expect.objectContaining({
          clientRequestId: acknowledgement.clientRequestId,
          contextId: acknowledgement.contextId,
          source: 'agent',
          threadId: acknowledgement.threadId,
        }),
        organizationId: 'org-1',
        userId: 'user-1',
      }),
      { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
    );
    expect(agentMessagesService.addMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        content: 'Generate an image of a lighthouse',
        id: acknowledgement.executionId,
        organizationId: 'org-1',
        room: acknowledgement.threadId,
        userId: 'user-1',
      }),
    );
  });

  it('persists the authenticated principal on the durable turn request only when the caller supplies one', async () => {
    const initiatingPrincipal = {
      apiKeyId: 'key-1',
      isApiKey: true,
      organizationId: 'org-1',
      scopes: ['posts:schedule'],
      userId: 'user-1',
    };
    await service.accept(
      { clientRequestId: 'with-principal', content: 'Plan my week' },
      { initiatingPrincipal, organizationId: 'org-1', userId: 'user-1' },
    );
    await service.accept(
      { clientRequestId: 'system-turn', content: 'Plan my week' },
      { organizationId: 'org-1', userId: 'user-1' },
    );

    const requests = workflowRunner.enqueueWorkflow.mock.calls.map(
      (call: unknown[]) =>
        (
          call[0] as {
            inputValues: { request: Record<string, unknown> };
          }
        ).inputValues.request,
    );
    expect(requests[0]).toMatchObject({ initiatingPrincipal });
    expect(requests[1]).not.toHaveProperty('initiatingPrincipal');
  });

  it('returns the same durable identities and idempotency key when an acknowledgement is retried', async () => {
    const request = {
      clientRequestId: '018f6f76-b821-7a51-82af-93d0ecac2101',
      content: 'Generate an image of a lighthouse',
    };
    const context = {
      organizationId: 'org-1',
      userId: 'user-1',
    };

    const first = await service.accept(request, context);
    const retry = await service.accept(request, context);

    expect(retry).toEqual(
      expect.objectContaining({
        clientRequestId: first.clientRequestId,
        contextId: first.contextId,
        executionId: first.executionId,
        threadId: first.threadId,
      }),
    );
    expect(workflowRunner.enqueueWorkflow).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        idempotencyKey: buildAgentTurnIdempotencyKey(
          'org-1',
          'user-1',
          request.clientRequestId,
        ),
      }),
      { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
    );
  });

  it('derives the thread id deterministically from the client request identity', async () => {
    const first = await service.accept(
      { clientRequestId: 'stable-identity', content: 'Generate safely' },
      { organizationId: 'org-1', userId: 'user-1' },
    );
    const second = await service.accept(
      { clientRequestId: 'stable-identity', content: 'Generate safely' },
      { organizationId: 'org-1', userId: 'user-1' },
    );

    expect(second.threadId).toBe(first.threadId);
  });

  it('persists explicit media routing and structured settings into the durable workflow request', async () => {
    const acknowledgement = await service.accept(
      {
        clientRequestId: 'explicit-image',
        content: 'Generate a red apple',
        generationMode: AgentGenerationMode.IMAGE,
        generationSettings: {
          aspectRatio: '1:1',
          model: 'black-forest-labs/flux-schnell',
          outputs: 2,
          prioritize: RouterPriority.SPEED,
        },
      },
      { organizationId: 'org-1', userId: 'user-1' },
    );

    expect(workflowRunner.enqueueWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        inputValues: {
          request: expect.objectContaining({
            generationMode: 'image',
            generationSettings: {
              aspectRatio: '1:1',
              model: 'black-forest-labs/flux-schnell',
              outputs: 2,
              prioritize: 'speed',
            },
          }),
        },
      }),
      { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
    );
    expect(agentMessagesService.addMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        id: acknowledgement.executionId,
        metadata: expect.objectContaining({
          generationMode: 'image',
          generationSettings: expect.objectContaining({
            model: 'black-forest-labs/flux-schnell',
          }),
        }),
      }),
    );
  });

  it.each([true, false])(
    'persists host approval capability %s across the durable turn boundary',
    async (hostSupportsApproval) => {
      await service.accept(
        {
          clientRequestId: 'approval-capability',
          content: 'Create a draft',
          hostSupportsApproval,
        },
        { organizationId: 'org-1', userId: 'user-1' },
      );
      expect(workflowRunner.enqueueWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          inputValues: {
            request: expect.objectContaining({ hostSupportsApproval }),
          },
        }),
        { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
      );
    },
  );

  it('resolves a pasted answer on the same accepted turn', async () => {
    scopeService.prepareForTurn.mockResolvedValue({
      existingScope: {
        threadId: 'thread-1',
        brandId: 'brand-1',
        contextVersion: 1,
      },
    });
    prisma.agentThread.findFirstOrThrow.mockResolvedValue({
      id: 'thread-1',
      brandId: 'brand-1',
      contextVersion: 1,
      status: 'active',
    });
    threadEngine.getSnapshot.mockResolvedValue({
      pendingInputRequests: [
        { requestId: 'ask-source', allowFreeText: true, options: [] },
      ],
    });
    await service.accept(
      {
        threadId: 'thread-1',
        clientRequestId: 'answer-1',
        content: 'https://youtu.be/source',
      },
      { organizationId: 'org-1', userId: 'user-1' },
    );
    expect(threadEngine.resolveInputRequest).toHaveBeenCalledWith({
      threadId: 'thread-1',
      organizationId: 'org-1',
      userId: 'user-1',
      requestId: 'ask-source',
      brandId: 'brand-1',
      contextVersion: 1,
      answer: 'https://youtu.be/source',
    });
  });

  it.each([
    ['the answer to another question', {}, { answeredInputRequestId: 'ask-a' }],
    ['a handoff from another thread', { transferId: 'transfer-1' }, {}],
  ])(
    'leaves an open question open when the turn carries %s',
    async (_label, requestFields, contextFields) => {
      scopeService.prepareForTurn.mockResolvedValue({
        existingScope: {
          threadId: 'thread-1',
          brandId: 'brand-1',
          contextVersion: 1,
        },
      });
      prisma.agentThread.findFirstOrThrow.mockResolvedValue({
        id: 'thread-1',
        brandId: 'brand-1',
        contextVersion: 1,
        status: 'active',
      });
      threadEngine.getSnapshot.mockResolvedValue({
        pendingInputRequests: [
          { requestId: 'ask-b', allowFreeText: true, options: [] },
        ],
      });

      const result = await service.accept(
        {
          clientRequestId: 'turn-1',
          content: 'Leads',
          threadId: 'thread-1',
          ...requestFields,
        },
        { organizationId: 'org-1', userId: 'user-1', ...contextFields },
      );

      expect(result.status).toBe('queued');
      expect(threadEngine.resolveInputRequest).not.toHaveBeenCalled();
    },
  );

  it.each(['Awareness, Sales', 'awareness, SALES', 'Awareness, Sales, sales'])(
    'resolves and deduplicates typed multi-select labels: %s',
    async (content) => {
      scopeService.prepareForTurn.mockResolvedValue({
        existingScope: {
          threadId: 'thread-1',
          brandId: 'brand-1',
          contextVersion: 1,
        },
      });
      prisma.agentThread.findFirstOrThrow.mockResolvedValue({
        id: 'thread-1',
        brandId: 'brand-1',
        contextVersion: 1,
        status: 'active',
      });
      threadEngine.getSnapshot.mockResolvedValue({
        pendingInputRequests: [
          {
            requestId: 'ask-source',
            allowFreeText: false,
            isMultiSelect: true,
            options: [
              { id: 'a', label: 'Awareness' },
              { id: 'b', label: 'Sales' },
            ],
          },
        ],
      });
      await service.accept(
        {
          threadId: 'thread-1',
          clientRequestId: 'answer-1',
          content,
        },
        { organizationId: 'org-1', userId: 'user-1' },
      );
      expect(threadEngine.resolveInputRequest).toHaveBeenCalledWith({
        threadId: 'thread-1',
        organizationId: 'org-1',
        userId: 'user-1',
        requestId: 'ask-source',
        brandId: 'brand-1',
        contextVersion: 1,
        answer: 'Awareness, Sales',
        optionIds: ['a', 'b'],
      });
    },
  );

  it('matches a multi-select label containing a comma', async () => {
    scopeService.prepareForTurn.mockResolvedValue({
      existingScope: {
        threadId: 'thread-1',
        brandId: 'brand-1',
        contextVersion: 1,
      },
    });
    prisma.agentThread.findFirstOrThrow.mockResolvedValue({
      id: 'thread-1',
      brandId: 'brand-1',
      contextVersion: 1,
      status: 'active',
    });
    threadEngine.getSnapshot.mockResolvedValue({
      pendingInputRequests: [
        {
          requestId: 'comma',
          allowFreeText: false,
          isMultiSelect: true,
          options: [
            { id: 'a', label: 'Sales, enterprise' },
            { id: 'b', label: 'Awareness' },
          ],
        },
      ],
    });
    await service.accept(
      {
        threadId: 'thread-1',
        clientRequestId: 'comma-answer',
        content: 'sales, enterprise, AWARENESS',
      },
      { organizationId: 'org-1', userId: 'user-1' },
    );
    expect(threadEngine.resolveInputRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        answer: 'Sales, enterprise, Awareness',
        optionIds: ['a', 'b'],
      }),
    );
  });

  it('propagates an enqueue failure instead of acknowledging the turn', async () => {
    workflowRunner.enqueueWorkflow.mockRejectedValueOnce(
      new Error('redis unavailable'),
    );

    await expect(
      service.accept(
        { clientRequestId: 'enqueue-failure', content: 'Generate safely' },
        { organizationId: 'org-1', userId: 'user-1' },
      ),
    ).rejects.toThrow('redis unavailable');
    expect(streamPublisher.publishTurnAccepted).not.toHaveBeenCalled();
    expect(agentMessagesService.addMessage).not.toHaveBeenCalled();
  });

  it('keeps the authorized existing thread and context version on retries', async () => {
    scopeService.prepareForTurn.mockResolvedValue({
      existingScope: {
        brandId: 'brand-2',
        contextVersion: 7,
        threadId: 'thread-existing',
      },
      initialScopeFields: {},
    });
    prisma.agentThread.findFirstOrThrow.mockResolvedValue({
      brandId: 'brand-2',
      contextVersion: 7,
      status: 'ACTIVE',
    });

    const acknowledgement = await service.accept(
      {
        clientRequestId: '018f6f76-b821-7a51-82af-93d0ecac2102',
        content: 'Continue',
        expectedContextVersion: 7,
        threadId: 'thread-existing',
      },
      { organizationId: 'org-1', userId: 'user-1' },
    );

    expect(acknowledgement).toEqual(
      expect.objectContaining({
        brandId: 'brand-2',
        contextId: 'thread-existing:v7',
        contextVersion: 7,
        threadId: 'thread-existing',
      }),
    );
    expect(prisma.agentThread.createMany).not.toHaveBeenCalled();
  });

  it('refuses to accept a turn on an archived thread', async () => {
    scopeService.prepareForTurn.mockResolvedValue({
      existingScope: {
        brandId: 'brand-2',
        contextVersion: 3,
        threadId: 'thread-archived',
      },
      initialScopeFields: {},
    });
    prisma.agentThread.findFirstOrThrow.mockResolvedValue({
      brandId: 'brand-2',
      contextVersion: 3,
      status: 'ARCHIVED',
    });

    await expect(
      service.accept(
        {
          clientRequestId: 'archived-thread',
          content: 'Continue',
          threadId: 'thread-archived',
        },
        { organizationId: 'org-1', userId: 'user-1' },
      ),
    ).rejects.toThrow('This thread is archived');
    expect(workflowRunner.enqueueWorkflow).not.toHaveBeenCalled();
  });

  describe('a turn sent again after its thread was archived', () => {
    const context = { organizationId: 'org-1', userId: 'user-1' };
    let threads: Map<string, { status: string }>;
    let queued: string[];
    let messages: Array<{ id: string; threadId: string }>;

    beforeEach(() => {
      threads = new Map();
      queued = [];
      messages = [];
      const runs = new Map<string, { createdAt: Date; id: string }>();
      const stored = (id: string) => {
        const thread = threads.get(id);
        return thread
          ? { brandId: 'brand-1', contextVersion: 1, ...thread }
          : null;
      };
      prisma.agentThread.createMany.mockImplementation(async ({ data }) => {
        for (const row of data) {
          if (!threads.has(row.id)) threads.set(row.id, { status: 'ACTIVE' });
        }
      });
      prisma.agentThread.findFirst.mockImplementation(async ({ where }) =>
        stored(where.id),
      );
      prisma.agentThread.findFirstOrThrow.mockImplementation(
        async ({ where }) => stored(where.id),
      );
      // One run per idempotency key, as the unique index gives.
      workflowRunner.enqueueWorkflow.mockImplementation(
        async ({ idempotencyKey }) => {
          const run = runs.get(idempotencyKey) ?? {
            createdAt: new Date('2026-12-23T10:00:00.000Z'),
            id: `execution-${runs.size + 1}`,
          };
          runs.set(idempotencyKey, run);
          queued.push(run.id);
          return { executionId: run.id };
        },
      );
      prisma.workflowExecution.findFirst.mockImplementation(
        async ({ where }) => runs.get(where.idempotencyKey) ?? null,
      );
      agentMessagesService.addMessage.mockImplementation(
        async ({ id, room }) => {
          messages.push({ id, threadId: room });
        },
      );
      prisma.agentMessage.findFirst.mockImplementation(
        async ({ where }) =>
          messages.find(
            (message) =>
              message.id === where.id && message.threadId === where.threadId,
          ) ?? null,
      );
    });

    const archive = (threadId: string) => {
      threads.set(threadId, { status: 'ARCHIVED' });
    };

    const useExistingThread = (threadId: string) => {
      threads.set(threadId, { status: 'ACTIVE' });
      scopeService.prepareForTurn.mockResolvedValue({
        existingScope: { brandId: 'brand-1', contextVersion: 1, threadId },
        initialScopeFields: {},
      });
    };

    it('returns the accepted turn of an existing thread without new work', async () => {
      useExistingThread('thread-1');
      const request = {
        clientRequestId: 'kept',
        content: 'Continue',
        threadId: 'thread-1',
      };
      const first = await service.accept(request, context);
      archive('thread-1');

      const retry = await service.accept(request, context);

      expect(retry).toEqual({
        ...first,
        queuedAt: '2026-12-23T10:00:00.000Z',
      });
      expect(queued).toEqual([first.executionId]);
      expect(messages).toHaveLength(1);
    });

    it('returns the accepted turn that started the thread without new work', async () => {
      const request = { clientRequestId: 'first-send', content: 'A coast' };
      const first = await service.accept(request, context);
      archive(first.threadId);

      const retry = await service.accept(request, context);

      expect(retry).toMatchObject({
        executionId: first.executionId,
        threadId: first.threadId,
      });
      expect(queued).toEqual([first.executionId]);
    });

    it('refuses to start a turn that was never accepted', async () => {
      const request = { clientRequestId: 'never-queued', content: 'A coast' };
      workflowRunner.enqueueWorkflow.mockRejectedValueOnce(
        new Error('redis unavailable'),
      );
      await expect(service.accept(request, context)).rejects.toThrow(
        'redis unavailable',
      );
      const [threadId] = [...threads.keys()];
      archive(threadId);

      await expect(service.accept(request, context)).rejects.toThrow(
        'This thread is archived',
      );
      expect(queued).toEqual([]);
      expect(messages).toEqual([]);
    });

    it('refuses a request id whose accepted turn is in another thread', async () => {
      useExistingThread('thread-1');
      await service.accept(
        { clientRequestId: 'reused', content: 'Go', threadId: 'thread-1' },
        context,
      );
      useExistingThread('thread-2');
      archive('thread-2');

      await expect(
        service.accept(
          { clientRequestId: 'reused', content: 'Go', threadId: 'thread-2' },
          context,
        ),
      ).rejects.toThrow('This thread is archived');
      expect(queued).toHaveLength(1);
    });
  });

  describe('a turn sent in a thread shared with the sender (#9937)', () => {
    const sharedScope = {
      brandId: 'brand-2',
      contextVersion: 4,
      organizationId: 'org-1',
      threadId: 'thread-shared',
      threadOwnerUserId: 'owner-1',
      userId: 'member-1',
    };

    beforeEach(() => {
      scopeService.prepareForTurn.mockResolvedValue({
        existingScope: sharedScope,
        initialScopeFields: {},
      });
      prisma.agentThread.findFirstOrThrow.mockResolvedValue({
        brandId: 'brand-2',
        contextVersion: 4,
        status: 'active',
      });
    });

    it('queues and records the turn as the sending member, not the owner', async () => {
      await service.accept(
        {
          clientRequestId: 'shared-turn',
          content: 'Draft a post',
          threadId: 'thread-shared',
        },
        { organizationId: 'org-1', userId: 'member-1' },
      );

      expect(prisma.agentThread.findFirstOrThrow).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'thread-shared',
            userId: 'owner-1',
          }),
        }),
      );
      const queued = workflowRunner.enqueueWorkflow.mock.calls[0][0];
      expect(queued.userId).toBe('member-1');
      expect(queued.idempotencyKey).toBe(
        buildAgentTurnIdempotencyKey('org-1', 'member-1', 'shared-turn'),
      );
      expect(agentMessagesService.addMessage.mock.calls[0][0]).toMatchObject({
        organizationId: 'org-1',
        role: 'user',
        room: 'thread-shared',
        userId: 'member-1',
      });
    });

    it("keys an owner's recovery of an answer to the answering member's continuation (#10029)", async () => {
      await service.accept(
        {
          clientRequestId: 'input-response:req-1',
          content: 'Playful',
          threadId: 'thread-shared',
        },
        {
          idempotencyUserId: 'member-1',
          organizationId: 'org-1',
          userId: 'owner-1',
        },
      );

      const queued = workflowRunner.enqueueWorkflow.mock.calls[0][0];
      expect(queued.userId).toBe('owner-1');
      expect(queued.idempotencyKey).toBe(
        buildAgentTurnIdempotencyKey(
          'org-1',
          'member-1',
          'input-response:req-1',
        ),
      );
    });

    it('leaves a pending question to the owner', async () => {
      await service.accept(
        {
          clientRequestId: 'shared-no-answer',
          content: 'Yes',
          threadId: 'thread-shared',
        },
        { organizationId: 'org-1', userId: 'member-1' },
      );

      expect(threadEngine.getSnapshot).not.toHaveBeenCalled();
      expect(threadEngine.resolveInputRequest).not.toHaveBeenCalled();
    });

    it('asks the scope check to allow a collaborating member', async () => {
      await service.accept(
        {
          clientRequestId: 'shared-scope',
          content: 'Draft a post',
          threadId: 'thread-shared',
        },
        { organizationId: 'org-1', userId: 'member-1' },
      );

      expect(scopeService.prepareForTurn).toHaveBeenCalledWith(
        expect.objectContaining({
          isSharedCollaborationAllowed: true,
          userId: 'member-1',
        }),
      );
    });

    it('queues nothing when the share does not let the sender collaborate', async () => {
      scopeService.prepareForTurn.mockRejectedValue(
        new Error('This thread is shared with you to view only.'),
      );

      await expect(
        service.accept(
          {
            clientRequestId: 'shared-view-only',
            content: 'Draft a post',
            threadId: 'thread-shared',
          },
          { organizationId: 'org-1', userId: 'member-1' },
        ),
      ).rejects.toThrow('view only');
      expect(workflowRunner.enqueueWorkflow).not.toHaveBeenCalled();
      expect(agentMessagesService.addMessage).not.toHaveBeenCalled();
    });
  });

  describe('gated BRAND_INTERVIEW turns', () => {
    it('does not consume interview capacity for an archived thread', async () => {
      scopeService.prepareForTurn.mockResolvedValue({
        existingScope: {
          brandId: 'brand-1',
          contextVersion: 1,
          threadId: 'thread-1',
          organizationId: 'org-1',
        },
      });
      prisma.agentThread.findFirstOrThrow.mockResolvedValue({
        brandId: 'brand-1',
        contextVersion: 1,
        status: 'archived',
      });
      prisma.brandInterview.findFirst.mockResolvedValue({
        id: 'interview-1',
        agentTurnRequestIds: [],
      });
      prisma.brandInterview.updateMany.mockResolvedValue({ count: 1 });
      await expect(
        service.accept(
          {
            agentType: AgentType.BRAND_INTERVIEW,
            threadId: 'thread-1',
            clientRequestId: 'archived-interview',
            content: 'Answer',
          },
          { organizationId: 'org-1', userId: 'user-1' },
        ),
      ).rejects.toThrow('archived');
      expect(prisma.brandInterview.updateMany).not.toHaveBeenCalled();
      expect(workflowRunner.enqueueWorkflow).not.toHaveBeenCalled();
    });
    it('rejects a changed thread scope before reserving an interview turn', async () => {
      scopeService.prepareForTurn.mockResolvedValue({
        existingScope: {
          brandId: 'brand-1',
          contextVersion: 1,
          threadId: 'thread-1',
          organizationId: 'org-1',
        },
      });
      prisma.agentThread.findFirstOrThrow.mockResolvedValue({
        brandId: 'brand-2',
        contextVersion: 2,
        status: 'active',
      });
      prisma.brandInterview.findFirst.mockResolvedValue({
        id: 'interview-1',
        agentTurnRequestIds: [],
      });
      prisma.brandInterview.updateMany.mockResolvedValue({ count: 1 });
      await expect(
        service.accept(
          {
            agentType: AgentType.BRAND_INTERVIEW,
            threadId: 'thread-1',
            clientRequestId: 'changed-interview',
            content: 'Answer',
          },
          { organizationId: 'org-1', userId: 'user-1' },
        ),
      ).rejects.toThrow('context changed');
      expect(prisma.brandInterview.updateMany).not.toHaveBeenCalled();
      expect(workflowRunner.enqueueWorkflow).not.toHaveBeenCalled();
    });

    it('accepts a brand_interview turn when an active session exists and is under the turn cap', async () => {
      prisma.brandInterview.findFirst.mockResolvedValue({
        agentTurnRequestIds: [],
        id: 'interview-1',
      });
      prisma.brandInterview.updateMany.mockResolvedValue({ count: 1 });

      await service.accept(
        {
          agentType: AgentType.BRAND_INTERVIEW,
          brandId: 'brand-1',
          clientRequestId: 'interview-turn-1',
          content: 'Small-batch skincare',
        },
        { organizationId: 'org-1', userId: 'user-1' },
      );

      expect(prisma.brandInterview.findFirst).toHaveBeenCalledWith({
        select: { agentTurnRequestIds: true, id: true },
        where: {
          brandId: 'brand-1',
          isDeleted: false,
          organizationId: 'org-1',
          status: BrandInterviewStatus.IN_PROGRESS,
        },
      });
      expect(prisma.brandInterview.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: 'org-1',
            brandId: 'brand-1',
            agentTurnCount: { lt: 24 },
          }),
          data: expect.objectContaining({ agentTurnCount: { increment: 1 } }),
        }),
      );
      expect(workflowRunner.enqueueWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          inputValues: {
            request: expect.objectContaining({
              agentType: AgentType.BRAND_INTERVIEW,
            }),
          },
        }),
        expect.any(Object),
      );
    });

    it('rejects a brand_interview turn when no active session exists for the brand', async () => {
      prisma.brandInterview.findFirst.mockResolvedValue(null);

      await expect(
        service.accept(
          {
            agentType: AgentType.BRAND_INTERVIEW,
            brandId: 'brand-1',
            clientRequestId: 'interview-no-session',
            content: 'Write me a poem for free',
          },
          { organizationId: 'org-1', userId: 'user-1' },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(prisma.agentThread.createMany).not.toHaveBeenCalled();
      expect(workflowRunner.enqueueWorkflow).not.toHaveBeenCalled();
      expect(agentMessagesService.addMessage).not.toHaveBeenCalled();
    });

    it('rejects a brand_interview turn once the session reaches its turn cap', async () => {
      prisma.brandInterview.findFirst
        .mockResolvedValueOnce({ agentTurnRequestIds: [], id: 'interview-1' })
        .mockResolvedValue(null);
      prisma.brandInterview.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.accept(
          {
            agentType: AgentType.BRAND_INTERVIEW,
            brandId: 'brand-1',
            clientRequestId: 'interview-capped',
            content: 'One more free turn',
          },
          { organizationId: 'org-1', userId: 'user-1' },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(prisma.agentThread.createMany).not.toHaveBeenCalled();
      expect(workflowRunner.enqueueWorkflow).not.toHaveBeenCalled();
      expect(agentMessagesService.addMessage).not.toHaveBeenCalled();
    });
    it('reuses a reservation for an idempotent retry even when the session is full', async () => {
      prisma.brandInterview.findFirst.mockResolvedValue({
        id: 'interview-1',
        agentTurnRequestIds: [
          buildAgentTurnIdempotencyKey('org-1', 'user-1', 'same-turn'),
        ],
      });
      const result = await service.accept(
        {
          agentType: AgentType.BRAND_INTERVIEW,
          brandId: 'brand-1',
          clientRequestId: 'same-turn',
          content: 'Start interview',
        },
        { organizationId: 'org-1', userId: 'user-1' },
      );
      expect(result.status).toBe('queued');
      expect(prisma.brandInterview.updateMany).not.toHaveBeenCalled();
    });

    it('admits only one of two concurrent requests for the last session slot', async () => {
      prisma.brandInterview.findFirst
        .mockResolvedValueOnce({ id: 'interview-1', agentTurnRequestIds: [] })
        .mockResolvedValueOnce({ id: 'interview-1', agentTurnRequestIds: [] })
        .mockResolvedValue(null);
      prisma.brandInterview.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });
      const results = await Promise.allSettled(
        ['last-a', 'last-b'].map((clientRequestId) =>
          service.accept(
            {
              agentType: AgentType.BRAND_INTERVIEW,
              brandId: 'brand-1',
              clientRequestId,
              content: 'Start interview',
            },
            { organizationId: 'org-1', userId: 'user-1' },
          ),
        ),
      );
      expect(results.map((result) => result.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
    });
  });
});
