vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import type { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { AgentMessageRole, AgentThreadStatus } from '@genfeedai/contracts';
import { AGENT_EXTERNAL_RUNTIME_KEYS } from '@genfeedai/contracts/constants';
import type { IAgentExternalTurnInput } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const baseInput: IAgentExternalTurnInput = {
  assistantMessage: 'Here is a launch post in your brand voice.',
  completedAt: '2026-09-25T10:00:05.000Z',
  model: 'claude-sonnet',
  runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CLAUDE_CLI,
  sessionId: '6f1c1d1e-7a4b-4c1b-9a8a-0d8a2c1f5e11',
  startedAt: '2026-09-25T10:00:00.000Z',
  toolCalls: [
    {
      argsSummary: '{"brandId":"brand-1"}',
      durationMs: 120,
      name: 'get_brand_context',
      resultSummary: 'Brand voice: playful',
      status: 'completed',
    },
  ],
  usage: { costUsd: 0.01, inputTokens: 1200, outputTokens: 300 },
  userMessage: 'Write a launch post',
};

describe('AgentThreadsService.appendExternalTurn', () => {
  let addMessage: ReturnType<typeof vi.fn>;
  let findFirst: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let prisma: Record<string, unknown>;
  let service: AgentThreadsService;

  beforeEach(() => {
    addMessage = vi
      .fn()
      .mockImplementation(async (dto: { role: AgentMessageRole }) => ({
        id: dto.role === AgentMessageRole.USER ? 'msg-user' : 'msg-assistant',
      }));
    findFirst = vi.fn().mockResolvedValue({
      brandId: 'brand-1',
      config: { sessionIngredientIds: ['ing-1'] },
      id: 'thread-1',
      organizationId: 'org-1',
      status: AgentThreadStatus.ACTIVE,
      userId: 'user-1',
    });
    update = vi.fn().mockImplementation(async (args: { data: object }) => ({
      id: 'thread-1',
      ...args.data,
    }));
    prisma = {
      agentThread: { findFirst, update },
    };

    service = new AgentThreadsService(
      asPrismaService(prisma),
      createMockLogger(),
      { addMessage } as unknown as AgentMessagesService,
    );
  });

  it('scopes the thread lookup to the organization, owner, and live rows', async () => {
    await service.appendExternalTurn('thread-1', 'org-1', 'user-1', baseInput);

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'thread-1',
          isDeleted: false,
          organizationId: 'org-1',
          userId: 'user-1',
        }),
      }),
    );
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'thread-1',
          isDeleted: false,
          organizationId: 'org-1',
        }),
      }),
    );
  });

  it('rejects threads owned by another user or organization', async () => {
    findFirst.mockResolvedValue(null);

    await expect(
      service.appendExternalTurn('thread-1', 'org-2', 'user-2', baseInput),
    ).rejects.toThrow();
    expect(addMessage).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects archived threads', async () => {
    findFirst.mockResolvedValue({
      config: {},
      id: 'thread-1',
      organizationId: 'org-1',
      status: AgentThreadStatus.ARCHIVED,
      userId: 'user-1',
    });

    await expect(
      service.appendExternalTurn('thread-1', 'org-1', 'user-1', baseInput),
    ).rejects.toThrow(/archived/);
    expect(addMessage).not.toHaveBeenCalled();
  });

  it('writes the user and assistant messages with renderable tool calls', async () => {
    await service.appendExternalTurn('thread-1', 'org-1', 'user-1', baseInput);

    expect(addMessage).toHaveBeenCalledTimes(2);
    expect(addMessage.mock.calls[0]?.[0]).toMatchObject({
      brandId: 'brand-1',
      content: 'Write a launch post',
      organizationId: 'org-1',
      role: AgentMessageRole.USER,
      room: 'thread-1',
      userId: 'user-1',
    });
    expect(addMessage.mock.calls[1]?.[0]).toMatchObject({
      content: 'Here is a launch post in your brand voice.',
      metadata: {
        externalRuntime: {
          billing: 'user-subscription',
          runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CLAUDE_CLI,
          sessionId: baseInput.sessionId,
        },
        toolCalls: [
          {
            arguments: { summary: '{"brandId":"brand-1"}' },
            name: 'get_brand_context',
            resultSummary: 'Brand voice: playful',
            status: 'completed',
          },
        ],
      },
      role: AgentMessageRole.ASSISTANT,
      toolCalls: [
        {
          durationMs: 120,
          parameters: { summary: '{"brandId":"brand-1"}' },
          status: 'completed',
          toolName: 'get_brand_context',
        },
      ],
    });
  });

  it('saves the cards of the turn on the assistant message only', async () => {
    const uiActions = [
      { id: 'card-1', title: 'Image', type: 'ingredient_card' },
    ] as never;

    await service.appendExternalTurn(
      'thread-1',
      'org-1',
      'user-1',
      baseInput,
      uiActions,
    );

    expect(addMessage.mock.calls[0]?.[0].metadata).not.toHaveProperty(
      'uiActions',
    );
    expect(addMessage.mock.calls[1]?.[0].metadata.uiActions).toEqual(uiActions);
  });

  it('adds no card list to a turn that had no cards', async () => {
    await service.appendExternalTurn('thread-1', 'org-1', 'user-1', baseInput);

    expect(addMessage.mock.calls[1]?.[0].metadata).not.toHaveProperty(
      'uiActions',
    );
  });

  it('stores the CLI session for resume without dropping other config', async () => {
    const result = await service.appendExternalTurn(
      'thread-1',
      'org-1',
      'user-1',
      baseInput,
    );

    expect(update.mock.calls[0]?.[0].data).toEqual({
      config: {
        externalRuntime: {
          runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CLAUDE_CLI,
          sessionId: baseInput.sessionId,
          updatedAt: baseInput.completedAt,
        },
        sessionIngredientIds: ['ing-1'],
      },
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CLAUDE_CLI,
    });
    expect(result.userMessage).toEqual({ id: 'msg-user' });
    expect(result.assistantMessage).toEqual({ id: 'msg-assistant' });
  });

  it('gives a turn sent twice the same message ids, one set per thread', async () => {
    const input = { ...baseInput, turnId: 'turn-1' };
    await service.appendExternalTurn('thread-1', 'org-1', 'user-1', input);
    await service.appendExternalTurn('thread-1', 'org-1', 'user-1', input);
    await service.appendExternalTurn('thread-2', 'org-1', 'user-1', input);

    const ids = addMessage.mock.calls.map(([dto]) => dto.id);
    expect(ids.slice(2, 4)).toEqual(ids.slice(0, 2));
    expect(new Set(ids).size).toBe(4);
  });

  it('sets no id for an older Desktop that sends no turn id', async () => {
    await service.appendExternalTurn('thread-1', 'org-1', 'user-1', baseInput);

    expect(addMessage.mock.calls[0]?.[0]).not.toHaveProperty('id');
  });

  it.each([
    ['stopped', 'Half a post', 'Half a post\n\n_Stopped before it finished._'],
    ['stopped', '', '_Stopped before it finished._'],
    ['failed', '', '_The local agent failed before it finished._'],
    ['completed', 'Done', 'Done'],
  ] as const)(
    'stores a %s turn with the reply "%s"',
    async (outcome, assistantMessage, content) => {
      await service.appendExternalTurn('thread-1', 'org-1', 'user-1', {
        ...baseInput,
        assistantMessage,
        outcome,
      });

      expect(addMessage.mock.calls[1]?.[0].content).toBe(content);
    },
  );

  it('keeps the earlier CLI session when a turn stops before it has one', async () => {
    const { sessionId, ...withoutSession } = baseInput;
    findFirst.mockResolvedValue({
      config: {
        externalRuntime: {
          runtimeKey: baseInput.runtimeKey,
          sessionId,
          updatedAt: baseInput.startedAt,
        },
      },
      id: 'thread-1',
      organizationId: 'org-1',
      status: AgentThreadStatus.ACTIVE,
      userId: 'user-1',
    });

    await service.appendExternalTurn('thread-1', 'org-1', 'user-1', {
      ...withoutSession,
      outcome: 'stopped',
    });

    expect(
      update.mock.calls[0]?.[0].data.config.externalRuntime.sessionId,
    ).toBe(sessionId);
  });

  it('stores a turn that lost its hold without changing the thread', async () => {
    const updateUnderHold = vi.fn().mockResolvedValue(false);
    const { thread } = await service.appendExternalTurn(
      'thread-1',
      'org-1',
      'user-1',
      baseInput,
      [],
      updateUnderHold,
    );

    expect(addMessage).toHaveBeenCalledTimes(2);
    expect(update).not.toHaveBeenCalled();
    expect(thread.config).toEqual({ sessionIngredientIds: ['ing-1'] });
  });

  it('records which computer made the CLI session', async () => {
    findFirst.mockResolvedValue({
      config: {},
      executionDeviceId: 'device-1',
      id: 'thread-1',
      organizationId: 'org-1',
      status: AgentThreadStatus.ACTIVE,
      userId: 'user-1',
    });
    const updateUnderHold = vi.fn().mockResolvedValue(true);
    await service.appendExternalTurn(
      'thread-1',
      'org-1',
      'user-1',
      baseInput,
      [],
      updateUnderHold,
    );

    expect(updateUnderHold.mock.calls[0]?.[0].config.externalRuntime).toEqual({
      deviceId: 'device-1',
      runtimeKey: baseInput.runtimeKey,
      sessionId: baseInput.sessionId,
      updatedAt: baseInput.completedAt,
    });
  });

  it('never touches credits or billing state', async () => {
    const touchedModels: string[] = [];
    const trackingPrisma = new Proxy(prisma, {
      get(target, property: string) {
        touchedModels.push(property);
        return target[property];
      },
    });
    const trackedService = new AgentThreadsService(
      asPrismaService(trackingPrisma),
      createMockLogger(),
      { addMessage } as unknown as AgentMessagesService,
    );

    await trackedService.appendExternalTurn(
      'thread-1',
      'org-1',
      'user-1',
      baseInput,
    );

    expect(
      touchedModels.filter((model) => /credit|billing|usage/i.test(model)),
    ).toEqual([]);
  });
});
