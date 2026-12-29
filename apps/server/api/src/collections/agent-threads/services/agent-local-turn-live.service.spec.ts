import { AgentLocalTurnLiveDto } from '@api/collections/agent-threads/dto/agent-local-turn.dto';
import { AgentLocalTurnLiveService } from '@api/collections/agent-threads/services/agent-local-turn-live.service';
import type { AgentLocalTurnLiveEvent } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const HELD = { isHeld: true, isStopRequested: false };
const LOST = { isHeld: false, isStopRequested: false };
const turn = {
  fence: 7,
  organizationId: 'org-1',
  threadId: 'thread-1',
  turnId: 'turn-1',
  userId: 'user-1',
};
const run = {
  runId: 'desktop-cli:turn-1',
  threadId: 'thread-1',
  userId: 'user-1',
};
const start = {
  runtimeKey: 'local/claude-cli',
  userMessage: 'Plan my week',
} as const;

describe('AgentLocalTurnLiveService', () => {
  const claims = {
    recordLive: vi.fn(),
    releaseLocal: vi.fn(),
    renew: vi.fn(),
    requestStop: vi.fn(),
    settleCommand: vi.fn(),
  };
  const addMessage = vi.fn();
  /** Every publisher call, in order. */
  let published: [string, Record<string, unknown>][];
  let isPublishFailing: boolean;
  let service: AgentLocalTurnLiveService;

  beforeEach(() => {
    vi.resetAllMocks();
    published = [];
    isPublishFailing = false;
    claims.renew.mockResolvedValue(HELD);
    service = new AgentLocalTurnLiveService(
      claims as never,
      {
        buildExternalTurnUserMessage: async () => ({ id: 'user-message' }),
      } as never,
      { addMessage } as never,
      new Proxy(
        {},
        {
          get:
            (_target, name) =>
            async (...args: Record<string, unknown>[]) => {
              if (isPublishFailing) throw new Error('Redis is down');
              published.push([String(name), args.at(-1) ?? {}]);
            },
        },
      ) as never,
      createMockLogger(),
    );
  });

  it("saves the member's message before it shows the run", async () => {
    claims.recordLive.mockResolvedValue({
      ...HELD,
      added: { offset: 0, text: '' },
    });
    addMessage.mockImplementation(async () => {
      expect(published).toEqual([]);
    });

    expect(
      await service.record(turn, { events: [], sequence: 1, start }),
    ).toEqual(HELD);
    expect(addMessage).toHaveBeenCalledWith({ id: 'user-message' });
    expect(published).toEqual([
      [
        'persistThreadEvent',
        expect.objectContaining({
          commandId: `turn-requested:${run.runId}`,
          payload: expect.objectContaining({ content: 'Plan my week' }),
          runId: run.runId,
          type: 'thread.turn_requested',
        }),
      ],
      [
        'publishStreamStart',
        expect.objectContaining({ ...run, model: 'local/claude-cli' }),
      ],
    ]);
  });

  it('publishes text at its place, around the tool calls', async () => {
    const events: AgentLocalTurnLiveEvent[] = [
      { text: 'Looking', type: 'text' },
      { id: '1', name: 'get_context', type: 'tool-started' },
      {
        id: '1',
        name: 'get_context',
        status: 'completed',
        type: 'tool-finished',
      },
      { text: ' done', type: 'text' },
    ];
    claims.recordLive.mockResolvedValue({
      ...HELD,
      added: { offset: 10, text: 'Looking done' },
    });
    await service.record(turn, { events, sequence: 2 });

    expect(published).toMatchObject([
      [
        'publishAgentChat',
        { data: { ...run, offset: 10, token: 'Looking' }, type: 'agent:token' },
      ],
      ['publishToolStart', { ...run, toolCallId: 'turn-1:1' }],
      [
        'publishToolComplete',
        { ...run, status: 'completed', toolCallId: 'turn-1:1' },
      ],
      [
        'publishAgentChat',
        { data: { ...run, offset: 17, token: ' done' }, type: 'agent:token' },
      ],
    ]);
  });

  it('publishes nothing for a turn that lost the thread or a repeated batch', async () => {
    claims.recordLive.mockResolvedValue({ ...LOST, added: null });
    const events: AgentLocalTurnLiveEvent[] = [{ text: 'late', type: 'text' }];
    expect(await service.record(turn, { events, sequence: 2 })).toEqual(LOST);

    claims.renew.mockResolvedValue(LOST);
    await service.record(turn, { events: [], sequence: 1, start });

    expect(published).toEqual([]);
    expect(addMessage).not.toHaveBeenCalled();
  });

  const input = { assistantMessage: 'x', ...start };

  it('settles a finished run without touching the credit balance', async () => {
    await service.finish(turn, input, { content: 'Done.', metadata: {} });

    expect(published).toEqual([
      ['publishDone', expect.objectContaining({ fullContent: 'Done.' })],
    ]);
    expect(published[0]?.[1]).not.toHaveProperty('creditsRemaining');
  });

  it.each([
    ['stopped', 'cancelled', 'Agent run cancelled'],
    ['failed', 'failed', 'The local agent failed before it finished.'],
  ] as const)('settles a %s run as %s', async (outcome, status, error) => {
    await service.finish(
      turn,
      { ...input, outcome },
      { content: '', metadata: {} },
    );

    expect(published).toEqual([
      ['publishWorkEvent', expect.objectContaining({ ...run, status })],
      ['publishError', { ...run, error }],
    ]);
  });

  it('does not fail a saved turn when it cannot be published', async () => {
    isPublishFailing = true;

    await expect(
      service.finish(turn, input, { content: 'Done.', metadata: {} }),
    ).resolves.toBeUndefined();
  });

  it.each([
    ['asked', true, ['publishAgentChat']],
    ['ended', false, ['publishWorkEvent', 'publishError']],
    ['idle', false, []],
  ] as const)('stops a turn: %s', async (result, isStopping, calls) => {
    claims.requestStop.mockResolvedValue(result);

    expect(await service.stop(turn)).toBe(isStopping);
    expect(published.map(([name]) => name)).toEqual(calls);
  });

  it.each([
    [true, ['publishWorkEvent', 'publishError']],
    [false, []],
  ])(
    'ends the view of a released turn only if it had one: %s',
    async (hadLiveView, calls) => {
      claims.releaseLocal.mockResolvedValue({ hadLiveView, isReleased: true });

      expect(await service.release(turn)).toBe(true);
      expect(published.map(([name]) => name)).toEqual(calls);
    },
  );
});

describe('AgentLocalTurnLiveDto', () => {
  const errors = async (body: object) =>
    (
      await validate(plainToInstance(AgentLocalTurnLiveDto, body), {
        forbidNonWhitelisted: true,
        whitelist: true,
      })
    ).map(({ property }) => property);
  const batch = { events: [], fence: 1, sequence: 1 };

  it('takes each kind of event and the start of a turn', async () => {
    expect(
      await errors({
        ...batch,
        events: [
          { text: 'Hi', type: 'text' },
          { id: '1', name: 'tool', type: 'tool-started' },
          { id: '1', name: 'tool', status: 'failed', type: 'tool-finished' },
        ],
        start,
      }),
    ).toEqual([]);
  });

  it.each([
    ['an unknown kind', { type: 'permission' }],
    ['text that is too long', { text: 'x'.repeat(20_001), type: 'text' }],
    ['an unknown field', { path: '/x', text: 'Hi', type: 'text' }],
    ['a tool without a name', { id: '1', type: 'tool-started' }],
  ])('refuses %s', async (_name, event) => {
    expect(await errors({ ...batch, events: [event] })).toEqual(['events']);
  });
});
