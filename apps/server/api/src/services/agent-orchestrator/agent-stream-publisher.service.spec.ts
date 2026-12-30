import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AgentStreamPublisherService } from '@api/services/agent-orchestrator/agent-stream-publisher.service';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { testId } from '@helpers/testing/test-id.helper';

vi.mock('@libs/media/media-url.util', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  signCdnUrl: (url: string) => `${url}?signed`,
}));

const CHANNEL = 'agent-chat';

// #2517 default fallbacks — must mirror DEFAULT_COALESCE_WINDOW_MS /
// DEFAULT_COALESCE_MAX_BYTES in agent-stream-publisher.service.ts, since
// mockConfigService.get() resolves to `undefined` unless a test overrides it.
const DEFAULT_COALESCE_WINDOW_MS = 50;
const DEFAULT_COALESCE_MAX_BYTES = 2048;

type PublisherDependencies = ConstructorParameters<
  typeof AgentStreamPublisherService
>;
type PublishDoneInput = Parameters<
  AgentStreamPublisherService['publishDone']
>[0];
type PublishErrorInput = Parameters<
  AgentStreamPublisherService['publishError']
>[0];
type PublishReasoningInput = Parameters<
  AgentStreamPublisherService['publishReasoning']
>[0];
type PublishStreamStartInput = Parameters<
  AgentStreamPublisherService['publishStreamStart']
>[0];
type PublishToolCompleteInput = Parameters<
  AgentStreamPublisherService['publishToolComplete']
>[0];
type PublishToolStartInput = Parameters<
  AgentStreamPublisherService['publishToolStart']
>[0];
type PublishUIBlocksInput = Parameters<
  AgentStreamPublisherService['publishUIBlocks']
>[0];

const mockRedisService = {
  publish: vi.fn(),
  publishBatch: vi.fn(),
};

const mockLoggerService = {
  debug: vi.fn(),
  error: vi.fn(),
  log: vi.fn(),
  warn: vi.fn(),
};

const mockAgentThreadsService = {
  findOne: vi.fn(),
  findOneSelect: delegateFindOneSelect(),
};

const mockAgentThreadEngineService = {
  appendEvent: vi.fn().mockResolvedValue(undefined),
};

const mockConfigService = {
  get: vi.fn<(key: string) => string | undefined>(),
};

describe('AgentStreamPublisherService', () => {
  let service: AgentStreamPublisherService;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRedisService.publish.mockReset();
    mockAgentThreadsService.findOne.mockReset();
    mockAgentThreadEngineService.appendEvent.mockReset();
    mockAgentThreadEngineService.appendEvent.mockResolvedValue(undefined);
    vi.useFakeTimers();
    mockConfigService.get.mockReturnValue(undefined);
    mockRedisService.publish.mockResolvedValue(undefined);
    mockRedisService.publishBatch.mockResolvedValue(undefined);
    service = new AgentStreamPublisherService(
      mockRedisService as unknown as PublisherDependencies[0],
      mockLoggerService as unknown as PublisherDependencies[1],
      mockAgentThreadsService as unknown as PublisherDependencies[2],
      mockAgentThreadEngineService as unknown as PublisherDependencies[3],
      mockConfigService as unknown as PublisherDependencies[4],
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('persists and streams button-only multi-select settings', async () => {
    const organizationId = testId('org');
    const threadId = testId('thread');
    const userId = testId('user');
    mockAgentThreadsService.findOne.mockResolvedValue({ organizationId });
    await service.publishInputRequest({
      inputRequestId: 'req-1',
      threadId,
      userId,
      allowFreeText: false,
      isMultiSelect: true,
      maxSelections: 2,
      title: 'Goals',
      prompt: 'Choose goals',
      options: [{ id: 'a', label: 'Awareness' }],
    });
    expect(mockAgentThreadEngineService.appendEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'input.requested',
        organizationId,
        threadId,
        userId,
        payload: expect.objectContaining({
          allowFreeText: false,
          isMultiSelect: true,
          maxSelections: 2,
        }),
      }),
    );
    expect(mockRedisService.publish).toHaveBeenCalledWith(
      CHANNEL,
      expect.objectContaining({
        type: 'agent:input_request',
        data: expect.objectContaining({
          threadId,
          userId,
          allowFreeText: false,
          isMultiSelect: true,
          maxSelections: 2,
        }),
      }),
    );
  });

  it('persists interrupted work separately from a clean cancellation', async () => {
    const organizationId = testId('org');
    const threadId = testId('thread');
    const userId = testId('user');
    mockAgentThreadsService.findOne.mockResolvedValue({ organizationId });
    await service.publishWorkEvent({
      event: 'interrupted',
      label: 'Work interrupted',
      status: 'cancelled',
      runId: 'run-in-flight',
      threadId,
      userId,
    });
    expect(mockAgentThreadEngineService.appendEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'run.interrupted',
        runId: 'run-in-flight',
        threadId,
        organizationId,
      }),
    );
  });

  describe('publishStreamStart', () => {
    it('should publish to agent-chat with type agent:stream_start', async () => {
      const data = {
        organizationId: 'org-1',
        runId: 'run-1',
        sessionId: 'sess-1',
        userId: 'user-1',
      };
      await service.publishStreamStart(
        data as unknown as PublishStreamStartInput,
      );

      expect(mockRedisService.publish).toHaveBeenCalledOnce();
      const [channel, payload] = mockRedisService.publish.mock.calls[0];
      expect(channel).toBe(CHANNEL);
      expect(payload.type).toBe('agent:stream_start');
      expect(payload.data).toMatchObject(data);
      expect(typeof payload.data.timestamp).toBe('string');
    });
  });

  describe('publishToken', () => {
    it('should not publish immediately for a token below the byte threshold', async () => {
      await service.publishToken({
        runId: 'run-1',
        threadId: 'thread-1',
        token: 'hello',
        userId: 'user-1',
      });

      expect(mockRedisService.publish).not.toHaveBeenCalled();
      expect(mockRedisService.publishBatch).not.toHaveBeenCalled();
    });

    it('should coalesce multiple tokens within the window into a single publish, concatenated in order', async () => {
      await service.publishToken({
        runId: 'run-1',
        threadId: 'thread-1',
        token: 'hel',
        userId: 'user-1',
      });
      await service.publishToken({
        runId: 'run-1',
        threadId: 'thread-1',
        token: 'lo ',
        userId: 'user-1',
      });
      await service.publishToken({
        runId: 'run-1',
        threadId: 'thread-1',
        token: 'world',
        userId: 'user-1',
      });

      expect(mockRedisService.publish).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(DEFAULT_COALESCE_WINDOW_MS);

      expect(mockRedisService.publish).toHaveBeenCalledOnce();
      const [channel, payload] = mockRedisService.publish.mock.calls[0];
      expect(channel).toBe(CHANNEL);
      expect(payload.type).toBe('agent:token');
      expect(payload.data.token).toBe('hello world');
      expect(payload.data.threadId).toBe('thread-1');
      expect(payload.data.runId).toBe('run-1');
      expect(payload.data.userId).toBe('user-1');
      expect(typeof payload.data.timestamp).toBe('string');
    });

    it('should use the coalesce window from ConfigService when provided', async () => {
      mockConfigService.get.mockImplementation((key: string) =>
        key === 'AGENT_STREAM_COALESCE_WINDOW_MS' ? '25' : undefined,
      );

      await service.publishToken({
        runId: 'run-1',
        threadId: 'thread-1',
        token: 'hi',
        userId: 'user-1',
      });

      await vi.advanceTimersByTimeAsync(24);
      expect(mockRedisService.publish).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(mockRedisService.publish).toHaveBeenCalledOnce();
    });

    it('should flush immediately once the buffered byte threshold is reached, without waiting for the timer', async () => {
      const largeToken = 'a'.repeat(DEFAULT_COALESCE_MAX_BYTES);

      await service.publishToken({
        runId: 'run-1',
        threadId: 'thread-1',
        token: largeToken,
        userId: 'user-1',
      });

      // Flushed synchronously inside publishToken's await — no timer advance needed.
      expect(mockRedisService.publish).toHaveBeenCalledOnce();
      const [, payload] = mockRedisService.publish.mock.calls[0];
      expect(payload.data.token).toBe(largeToken);
    });

    it('should use the byte threshold from ConfigService when provided', async () => {
      mockConfigService.get.mockImplementation((key: string) =>
        key === 'AGENT_STREAM_COALESCE_MAX_BYTES' ? '4' : undefined,
      );

      await service.publishToken({
        runId: 'run-1',
        threadId: 'thread-1',
        token: 'abcd',
        userId: 'user-1',
      });

      expect(mockRedisService.publish).toHaveBeenCalledOnce();
    });

    it('should not re-flush a buffer already cleared by the byte-threshold flush when its timer fires', async () => {
      const largeToken = 'a'.repeat(DEFAULT_COALESCE_MAX_BYTES);

      await service.publishToken({
        runId: 'run-1',
        threadId: 'thread-1',
        token: largeToken,
        userId: 'user-1',
      });
      expect(mockRedisService.publish).toHaveBeenCalledOnce();

      await vi.advanceTimersByTimeAsync(DEFAULT_COALESCE_WINDOW_MS);

      expect(mockRedisService.publish).toHaveBeenCalledOnce();
    });

    it('should buffer separate runs on the same thread independently', async () => {
      await service.publishToken({
        runId: 'run-a',
        threadId: 'thread-1',
        token: 'from-a',
        userId: 'user-1',
      });
      await service.publishToken({
        runId: 'run-b',
        threadId: 'thread-1',
        token: 'from-b',
        userId: 'user-1',
      });

      await vi.advanceTimersByTimeAsync(DEFAULT_COALESCE_WINDOW_MS);

      expect(mockRedisService.publish).toHaveBeenCalledTimes(2);
      const tokens = mockRedisService.publish.mock.calls.map(
        ([, payload]) => payload.data.token,
      );
      expect(tokens).toEqual(expect.arrayContaining(['from-a', 'from-b']));
    });
  });

  describe('publishTurnAccepted', () => {
    const data = {
      acceptedAt: '2026-09-24T10:00:00.000Z',
      clientRequestId: 'client-request-1',
      organizationId: testId('org'),
      runId: 'run-1',
      threadId: testId('thread'),
      userId: 'opaque-user-id',
    };

    beforeEach(() => {
      mockAgentThreadsService.findOne.mockResolvedValue({
        organizationId: data.organizationId,
      });
    });

    it('authorizes an opaque user and emits only the accepted envelope without persistence', async () => {
      await service.publishTurnAccepted(data);
      expect(mockAgentThreadsService.findOne).toHaveBeenCalledExactlyOnceWith({
        id: data.threadId,
        isDeleted: false,
        organizationId: data.organizationId,
        userId: data.userId,
      });
      expect(mockRedisService.publish).toHaveBeenCalledExactlyOnceWith(
        CHANNEL,
        {
          data,
          type: 'agent:turn_accepted',
        },
      );
      expect(
        mockAgentThreadsService.findOne.mock.invocationCallOrder[0],
      ).toBeLessThan(mockRedisService.publish.mock.invocationCallOrder[0]);
      expect(mockAgentThreadEngineService.appendEvent).not.toHaveBeenCalled();
    });

    it.each([
      { threadId: 'invalid' },
      { organizationId: 'invalid' },
      { userId: '' },
      { userId: ' \n\t' },
    ])(
      'rejects invalid scope %j before lookup or publication',
      async (invalid) => {
        await expect(
          service.publishTurnAccepted({ ...data, ...invalid }),
        ).rejects.toThrow();
        expect(mockAgentThreadsService.findOne).not.toHaveBeenCalled();
        expect(mockRedisService.publish).not.toHaveBeenCalled();
        expect(mockAgentThreadEngineService.appendEvent).not.toHaveBeenCalled();
      },
    );

    it.each([
      'foreign organization',
      'foreign user',
      'deleted thread',
      'missing thread',
    ])('rejects %s when scoped authorization finds no thread', async () => {
      mockAgentThreadsService.findOne.mockResolvedValueOnce(null);
      await expect(service.publishTurnAccepted(data)).rejects.toThrow();
      expect(mockAgentThreadsService.findOne).toHaveBeenCalledExactlyOnceWith({
        id: data.threadId,
        isDeleted: false,
        organizationId: data.organizationId,
        userId: data.userId,
      });
      expect(mockRedisService.publish).not.toHaveBeenCalled();
      expect(mockAgentThreadEngineService.appendEvent).not.toHaveBeenCalled();
    });

    describe('for a member sending in a thread shared with them (#9937)', () => {
      const hasAccess = vi.fn();
      const withShares = () =>
        new AgentStreamPublisherService(
          mockRedisService as unknown as PublisherDependencies[0],
          mockLoggerService as unknown as PublisherDependencies[1],
          mockAgentThreadsService as unknown as PublisherDependencies[2],
          mockAgentThreadEngineService as unknown as PublisherDependencies[3],
          mockConfigService as unknown as PublisherDependencies[4],
          undefined,
          { hasAccess } as never,
        );

      beforeEach(() => {
        hasAccess.mockReset();
        // The member does not own the thread: the owner-scoped lookup is empty.
        mockAgentThreadsService.findOne.mockResolvedValue(null);
      });

      it('signals as the member while their collaborate share is live', async () => {
        hasAccess.mockResolvedValue(true);

        await withShares().publishTurnAccepted(data);

        expect(hasAccess).toHaveBeenCalledExactlyOnceWith(
          { organizationId: data.organizationId, userId: data.userId },
          data.threadId,
          'collaborate',
        );
        expect(mockRedisService.publish).toHaveBeenCalledExactlyOnceWith(
          CHANNEL,
          { data, type: 'agent:turn_accepted' },
        );
      });

      it('publishes nothing once the share is gone', async () => {
        hasAccess.mockResolvedValue(false);

        await expect(withShares().publishTurnAccepted(data)).rejects.toThrow();
        expect(mockRedisService.publish).not.toHaveBeenCalled();
      });
    });

    it('fails closed without the threads service', async () => {
      const withoutThreads = new AgentStreamPublisherService(
        mockRedisService as unknown as PublisherDependencies[0],
        mockLoggerService as unknown as PublisherDependencies[1],
      );
      await expect(withoutThreads.publishTurnAccepted(data)).rejects.toThrow();
      expect(mockRedisService.publish).not.toHaveBeenCalled();
    });

    it('does not publish when authorization throws', async () => {
      mockAgentThreadsService.findOne.mockRejectedValueOnce(
        new Error('Access denied'),
      );
      await expect(service.publishTurnAccepted(data)).rejects.toThrow(
        'Access denied',
      );
      expect(mockRedisService.publish).not.toHaveBeenCalled();
      expect(mockAgentThreadEngineService.appendEvent).not.toHaveBeenCalled();
    });

    it('propagates transport failure for the acceptance helper to contain', async () => {
      mockRedisService.publish.mockRejectedValueOnce(
        new Error('Redis unavailable'),
      );
      await expect(service.publishTurnAccepted(data)).rejects.toThrow(
        'Redis unavailable',
      );
      expect(mockAgentThreadEngineService.appendEvent).not.toHaveBeenCalled();
    });
  });

  describe('publishTurnPhase', () => {
    const data = {
      organizationId: testId('org'),
      phase: 'preparing' as const,
      runId: 'run-1',
      threadId: testId('thread'),
      timestamp: '2026-09-24T10:00:00.000Z',
      userId: testId('user'),
    };

    beforeEach(() => {
      mockAgentThreadsService.findOne.mockResolvedValue({
        organizationId: data.organizationId,
      });
      mockAgentThreadEngineService.appendEvent.mockResolvedValue(undefined);
    });

    it('authorizes both scoped transient phases before live fan-out without appending events', async () => {
      for (const phase of ['preparing', 'waiting_for_lane'] as const) {
        await service.publishTurnPhase({ ...data, phase });
      }
      expect(mockAgentThreadEngineService.appendEvent).not.toHaveBeenCalled();
      expect(mockAgentThreadsService.findOne).toHaveBeenCalledTimes(2);
      for (const [index, phase] of [
        'preparing',
        'waiting_for_lane',
      ].entries()) {
        const label =
          index === 0
            ? 'Agent preparing response'
            : 'Agent acquiring execution lane';
        expect(mockAgentThreadsService.findOne.mock.calls[index]).toEqual([
          {
            id: data.threadId,
            isDeleted: false,
            organizationId: data.organizationId,
            userId: data.userId,
          },
        ]);
        expect(mockRedisService.publish.mock.calls[index]).toEqual([
          CHANNEL,
          {
            data: {
              ...data,
              event: 'started',
              label,
              phase,
              status: 'running',
            },
            type: 'agent:work_event',
          },
        ]);
        expect(
          mockAgentThreadsService.findOne.mock.invocationCallOrder[index],
        ).toBeLessThan(
          mockRedisService.publish.mock.invocationCallOrder[index],
        );
      }
    });

    it('never persists repeated phases', async () => {
      for (const phase of ['preparing', 'waiting_for_lane'] as const) {
        await service.publishTurnPhase({ ...data, phase });
        await service.publishTurnPhase({
          ...data,
          phase,
          timestamp: '2026-09-24T10:00:01.000Z',
        });
      }
      expect(mockAgentThreadsService.findOne).toHaveBeenCalledTimes(4);
      expect(mockRedisService.publish).toHaveBeenCalledTimes(4);
      expect(mockAgentThreadEngineService.appendEvent).not.toHaveBeenCalled();
    });

    it.each([
      { threadId: 'invalid-thread' },
      { organizationId: 'invalid-organization' },
      { userId: '' },
      { userId: ' \t\n' },
    ])(
      'rejects invalid scope before lookup or fan-out: %j',
      async (invalidScope) => {
        await expect(
          service.publishTurnPhase({ ...data, ...invalidScope }),
        ).rejects.toThrow();
        expect(mockAgentThreadsService.findOne).not.toHaveBeenCalled();
        expect(mockRedisService.publish).not.toHaveBeenCalled();
        expect(mockAgentThreadEngineService.appendEvent).not.toHaveBeenCalled();
      },
    );

    it('does not fan out when scoped authorization rejects', async () => {
      mockAgentThreadsService.findOne.mockRejectedValueOnce(
        new Error('Access denied'),
      );
      await expect(service.publishTurnPhase(data)).rejects.toThrow(
        'Access denied',
      );
      expect(mockRedisService.publish).not.toHaveBeenCalled();
      expect(mockAgentThreadEngineService.appendEvent).not.toHaveBeenCalled();
    });

    it.each([
      'foreign organization',
      'foreign user',
      'deleted thread',
      'absent thread',
    ])('does not fan out when authorization finds no matching %s', async () => {
      mockAgentThreadsService.findOne.mockResolvedValueOnce(null);
      await expect(service.publishTurnPhase(data)).rejects.toThrow();
      expect(mockAgentThreadsService.findOne).toHaveBeenCalledExactlyOnceWith({
        id: data.threadId,
        isDeleted: false,
        organizationId: data.organizationId,
        userId: data.userId,
      });
      expect(mockRedisService.publish).not.toHaveBeenCalled();
      expect(mockAgentThreadEngineService.appendEvent).not.toHaveBeenCalled();
    });

    it('authorizes a valid opaque user identifier without entity-id validation', async () => {
      await service.publishTurnPhase({ ...data, userId: 'opaque-user-id' });
      expect(mockAgentThreadsService.findOne).toHaveBeenCalledExactlyOnceWith({
        id: data.threadId,
        isDeleted: false,
        organizationId: data.organizationId,
        userId: 'opaque-user-id',
      });
      expect(mockRedisService.publish).toHaveBeenCalledOnce();
      expect(mockAgentThreadEngineService.appendEvent).not.toHaveBeenCalled();
    });

    it('fails closed when the authorizing threads service is unavailable', async () => {
      const withoutThreads = new AgentStreamPublisherService(
        mockRedisService as unknown as PublisherDependencies[0],
        mockLoggerService as unknown as PublisherDependencies[1],
        undefined,
        mockAgentThreadEngineService as unknown as PublisherDependencies[3],
      );
      await expect(withoutThreads.publishTurnPhase(data)).rejects.toThrow();
      expect(mockRedisService.publish).not.toHaveBeenCalled();
      expect(mockAgentThreadEngineService.appendEvent).not.toHaveBeenCalled();
    });

    it('propagates transport failures to the best-effort effects wrapper', async () => {
      mockRedisService.publish.mockRejectedValueOnce(
        new Error('Redis unavailable'),
      );
      await expect(service.publishTurnPhase(data)).rejects.toThrow(
        'Redis unavailable',
      );
      expect(mockAgentThreadEngineService.appendEvent).not.toHaveBeenCalled();
    });

    it('publishes another run phases while the active run durable tool append is blocked', async () => {
      let releaseAppend!: () => void;
      let enteredAppend!: () => void;
      const appendBlocked = new Promise<void>((resolve) => {
        releaseAppend = resolve;
      });
      const appendEntered = new Promise<void>((resolve) => {
        enteredAppend = resolve;
      });
      let activeAppendCompleted = false;
      mockAgentThreadEngineService.appendEvent.mockImplementationOnce(
        async () => {
          enteredAppend();
          await appendBlocked;
          activeAppendCompleted = true;
        },
      );
      const activeTool = service.publishToolStart({
        parameters: {},
        runId: 'active-run',
        threadId: data.threadId,
        toolCallId: 'active-tool',
        toolName: 'search',
        userId: data.userId,
      });
      await appendEntered;
      try {
        for (const phase of ['preparing', 'waiting_for_lane'] as const) {
          await service.publishTurnPhase({
            ...data,
            phase,
            runId: 'queued-run',
          });
        }
        expect(activeAppendCompleted).toBe(false);
        expect(mockAgentThreadEngineService.appendEvent).toHaveBeenCalledOnce();
        expect(
          mockRedisService.publish.mock.calls.map(([, envelope]) => ({
            type: envelope.type,
            phase: envelope.data.phase,
            runId: envelope.data.runId,
          })),
        ).toEqual([
          { type: 'agent:work_event', phase: 'preparing', runId: 'queued-run' },
          {
            type: 'agent:work_event',
            phase: 'waiting_for_lane',
            runId: 'queued-run',
          },
        ]);
      } finally {
        releaseAppend();
        await activeTool;
      }
      expect(activeAppendCompleted).toBe(true);
      expect(
        mockAgentThreadEngineService.appendEvent,
      ).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          commandId: 'tool-start:active-tool',
          organizationId: data.organizationId,
          runId: 'active-run',
          threadId: data.threadId,
          type: 'tool.started',
          userId: data.userId,
        }),
      );
      expect(mockRedisService.publish).toHaveBeenLastCalledWith(
        CHANNEL,
        expect.objectContaining({
          type: 'agent:tool_start',
          data: expect.objectContaining({
            runId: 'active-run',
            toolCallId: 'active-tool',
          }),
        }),
      );
    });
  });

  describe('publishReasoning', () => {
    it('should publish with type agent:reasoning', async () => {
      const data = {
        reasoning: 'thinking...',
        runId: 'run-1',
        sessionId: 'sess-1',
      };
      await service.publishReasoning(data as unknown as PublishReasoningInput);

      const [channel, payload] = mockRedisService.publish.mock.calls[0];
      expect(channel).toBe(CHANNEL);
      expect(payload.type).toBe('agent:reasoning');
      expect(payload.data).toMatchObject(data);
      expect(typeof payload.data.timestamp).toBe('string');
    });
  });

  describe('publishToolStart', () => {
    it('should publish with type agent:tool_start', async () => {
      const data = { runId: 'run-1', sessionId: 'sess-1', toolName: 'search' };
      await service.publishToolStart(data as unknown as PublishToolStartInput);

      const [channel, payload] = mockRedisService.publish.mock.calls[0];
      expect(channel).toBe(CHANNEL);
      expect(payload.type).toBe('agent:tool_start');
      expect(payload.data).toMatchObject(data);
      expect(typeof payload.data.timestamp).toBe('string');
    });

    it('persists a thread event when the thread is valid', async () => {
      const organizationId = testId('org');
      const threadId = testId('thread');
      const userId = testId('user');

      mockAgentThreadsService.findOne.mockResolvedValue({
        organizationId,
      });

      await service.publishToolStart({
        runId: 'run-1',
        threadId,
        toolName: 'search',
        userId,
      } as unknown as PublishToolStartInput);

      expect(mockAgentThreadEngineService.appendEvent).toHaveBeenCalledOnce();
      expect(mockAgentThreadEngineService.appendEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: { origin: 'stream-publisher' },
          organizationId,
          runId: 'run-1',
          threadId,
          type: 'tool.started',
          userId,
        }),
      );
    });
  });

  describe('publishToolComplete', () => {
    it('should publish with type agent:tool_complete', async () => {
      const data = {
        result: 'done',
        runId: 'run-1',
        sessionId: 'sess-1',
        toolName: 'search',
      };
      await service.publishToolComplete(
        data as unknown as PublishToolCompleteInput,
      );

      const [channel, payload] = mockRedisService.publish.mock.calls[0];
      expect(channel).toBe(CHANNEL);
      expect(payload.type).toBe('agent:tool_complete');
      expect(payload.data).toMatchObject(data);
      expect(typeof payload.data.timestamp).toBe('string');
    });
  });

  describe('shared thread audience (#9938)', () => {
    const audienceThreadId = 'b'.repeat(24);
    const audienceOrganizationId = 'a'.repeat(24);
    const resolve = vi.fn();
    let shared: AgentStreamPublisherService;

    beforeEach(() => {
      resolve.mockReset().mockResolvedValue({
        organizationId: audienceOrganizationId,
        ownerUserId: 'user-owner',
        recipientUserIds: ['user-owner', 'user-teammate'],
      });
      shared = new AgentStreamPublisherService(
        mockRedisService as unknown as PublisherDependencies[0],
        mockLoggerService as unknown as PublisherDependencies[1],
        mockAgentThreadsService as unknown as PublisherDependencies[2],
        mockAgentThreadEngineService as unknown as PublisherDependencies[3],
        mockConfigService as unknown as PublisherDependencies[4],
        undefined,
        undefined,
        { resolve } as unknown as PublisherDependencies[7],
      );
    });

    it('names everyone with access, and the thread organization, on a thread event', async () => {
      await shared.publishToolStart({
        parameters: {},
        threadId: audienceThreadId,
        toolCallId: 'tool-1',
        toolName: 'search',
        userId: 'user-owner',
      } as unknown as PublishToolStartInput);

      const [, message] = mockRedisService.publish.mock.calls.at(-1) ?? [];
      expect(message.type).toBe('agent:tool_start');
      expect(message.data).toMatchObject({
        organizationId: audienceOrganizationId,
        recipientUserIds: ['user-owner', 'user-teammate'],
        threadId: audienceThreadId,
      });
    });

    it('names everyone with access on the final event and the tokens flushed with it', async () => {
      await shared.publishToken({
        runId: 'run-1',
        threadId: audienceThreadId,
        token: 'last words',
        userId: 'user-owner',
      });
      await shared.publishDone({
        runId: 'run-1',
        threadId: audienceThreadId,
        userId: 'user-owner',
      } as unknown as PublishDoneInput);

      const [entries] = mockRedisService.publishBatch.mock.calls[0];
      expect(
        entries.map(
          (entry: { message: { data: { recipientUserIds: string[] } } }) =>
            entry.message.data.recipientUserIds,
        ),
      ).toEqual([
        ['user-owner', 'user-teammate'],
        ['user-owner', 'user-teammate'],
      ]);
    });

    it('names everyone with access on a coalesced token flush', async () => {
      await shared.publishToken({
        runId: 'run-1',
        threadId: audienceThreadId,
        token: 'hello',
        userId: 'user-owner',
      });
      await vi.advanceTimersByTimeAsync(DEFAULT_COALESCE_WINDOW_MS + 1);

      const [, message] = mockRedisService.publish.mock.calls.at(-1) ?? [];
      expect(message.type).toBe('agent:token');
      expect(message.data.recipientUserIds).toEqual([
        'user-owner',
        'user-teammate',
      ]);
    });

    it('leaves an event without a thread for its sender alone', async () => {
      await shared.publishRunStart({
        label: 'Run',
        organizationId: audienceOrganizationId,
        runId: 'run-1',
        timestamp: '2026-11-11T10:00:00.000Z',
        userId: 'user-owner',
      });

      const [, message] = mockRedisService.publish.mock.calls.at(-1) ?? [];
      expect(message.data).not.toHaveProperty('recipientUserIds');
      expect(resolve).not.toHaveBeenCalled();
    });

    it('still publishes to the sender when the audience cannot be resolved', async () => {
      resolve.mockResolvedValue(null);

      await shared.publishReasoning({
        content: 'thinking',
        threadId: audienceThreadId,
        userId: 'user-owner',
      });

      const [, message] = mockRedisService.publish.mock.calls.at(-1) ?? [];
      expect(message.data).not.toHaveProperty('recipientUserIds');
      expect(message.data.userId).toBe('user-owner');
    });
  });

  describe('publishDone', () => {
    it('should publish a single-entry batch with type agent:done when nothing is buffered', async () => {
      const data = {
        runId: 'run-1',
        sessionId: 'sess-1',
        threadId: 'thread-1',
      };
      await service.publishDone(data as unknown as PublishDoneInput);

      expect(mockRedisService.publishBatch).toHaveBeenCalledOnce();
      const [entries] = mockRedisService.publishBatch.mock.calls[0];
      expect(entries).toHaveLength(1);
      expect(entries[0].channel).toBe(CHANNEL);
      expect(entries[0].message.type).toBe('agent:done');
      expect(entries[0].message.data).toMatchObject(data);
      expect(typeof entries[0].message.data.timestamp).toBe('string');
    });

    it('should synchronously flush buffered-but-unpublished tokens before agent:done, with no trailing text lost', async () => {
      await service.publishToken({
        runId: 'run-1',
        threadId: 'thread-1',
        token: 'trail',
        userId: 'user-1',
      });
      await service.publishToken({
        runId: 'run-1',
        threadId: 'thread-1',
        token: 'ing',
        userId: 'user-1',
      });

      // Not yet flushed — the coalescing window has not elapsed and we have
      // not advanced fake timers.
      expect(mockRedisService.publish).not.toHaveBeenCalled();

      await service.publishDone({
        runId: 'run-1',
        sessionId: 'sess-1',
        threadId: 'thread-1',
      } as unknown as PublishDoneInput);

      expect(mockRedisService.publishBatch).toHaveBeenCalledOnce();
      const [entries] = mockRedisService.publishBatch.mock.calls[0];
      expect(entries).toHaveLength(2);
      expect(entries[0].message.type).toBe('agent:token');
      expect(entries[0].message.data.token).toBe('trailing');
      expect(entries[1].message.type).toBe('agent:done');

      // The pending timer must be cleared by the flush — advancing further
      // must not trigger a second, stale publish.
      await vi.advanceTimersByTimeAsync(DEFAULT_COALESCE_WINDOW_MS * 2);
      expect(mockRedisService.publish).not.toHaveBeenCalled();
      expect(mockRedisService.publishBatch).toHaveBeenCalledOnce();
    });

    it('should not include a flush entry for a different run on the same thread', async () => {
      await service.publishToken({
        runId: 'other-run',
        threadId: 'thread-1',
        token: 'unrelated',
        userId: 'user-1',
      });

      await service.publishDone({
        runId: 'run-1',
        threadId: 'thread-1',
      } as unknown as PublishDoneInput);

      const [entries] = mockRedisService.publishBatch.mock.calls[0];
      expect(entries).toHaveLength(1);
      expect(entries[0].message.type).toBe('agent:done');
    });
    it('tags agent:done with the sequence of the run completion it recorded', async () => {
      const organizationId = testId('org');
      const threadId = testId('thread');
      mockAgentThreadsService.findOne.mockResolvedValue({ organizationId });
      mockAgentThreadEngineService.appendEvent
        .mockResolvedValueOnce({ sequence: 7 })
        .mockResolvedValueOnce({ sequence: 8 });

      await service.publishDone({
        fullContent: 'Done.',
        metadata: {},
        runId: 'run-1',
        threadId,
        toolCalls: [],
        userId: testId('user'),
      } as unknown as PublishDoneInput);

      const [entries] = mockRedisService.publishBatch.mock.calls[0];
      expect(entries[0].message.data).toMatchObject({ sequence: 8 });
    });
  });

  describe('publishRecordedRunSettled', () => {
    it('announces a recorded run on the turn channel without recording it again', async () => {
      const threadId = testId('thread');
      mockAgentThreadsService.findOne.mockResolvedValue({
        organizationId: testId('org'),
      });

      await service.publishRecordedRunSettled({
        data: {
          creditsRemaining: 90,
          creditsUsed: 0,
          fullContent: 'Approved action completed.',
          metadata: {},
          runId: 'exec-1',
          sequence: 12,
          threadId,
          toolCalls: [],
          uiAction: { action: 'confirm_mutation', sourceId: 'card-1' },
          userId: testId('user'),
        },
        type: 'agent:done',
      });

      expect(mockAgentThreadEngineService.appendEvent).not.toHaveBeenCalled();
      expect(mockRedisService.publish).toHaveBeenCalledWith(CHANNEL, {
        data: expect.objectContaining({
          runId: 'exec-1',
          sequence: 12,
          uiAction: { action: 'confirm_mutation', sourceId: 'card-1' },
        }),
        type: 'agent:done',
      });
    });
  });

  describe('publishError', () => {
    it('should publish a single-entry batch with type agent:error when nothing is buffered', async () => {
      const data = {
        error: 'something failed',
        runId: 'run-1',
        sessionId: 'sess-1',
        threadId: 'thread-1',
      };
      await service.publishError(data as unknown as PublishErrorInput);

      expect(mockRedisService.publishBatch).toHaveBeenCalledOnce();
      const [entries] = mockRedisService.publishBatch.mock.calls[0];
      expect(entries).toHaveLength(1);
      expect(entries[0].channel).toBe(CHANNEL);
      expect(entries[0].message.type).toBe('agent:error');
      expect(entries[0].message.data).toMatchObject(data);
      expect(typeof entries[0].message.data.timestamp).toBe('string');
    });

    it('should synchronously flush buffered-but-unpublished tokens before agent:error', async () => {
      await service.publishToken({
        runId: 'run-1',
        threadId: 'thread-1',
        token: 'partial',
        userId: 'user-1',
      });

      await service.publishError({
        error: 'boom',
        runId: 'run-1',
        threadId: 'thread-1',
      } as unknown as PublishErrorInput);

      expect(mockRedisService.publishBatch).toHaveBeenCalledOnce();
      const [entries] = mockRedisService.publishBatch.mock.calls[0];
      expect(entries).toHaveLength(2);
      expect(entries[0].message.type).toBe('agent:token');
      expect(entries[0].message.data.token).toBe('partial');
      expect(entries[1].message.type).toBe('agent:error');
    });
  });

  describe('publishUIBlocks', () => {
    it('should publish with type agent:ui_blocks', async () => {
      const data = { blocks: [], runId: 'run-1', sessionId: 'sess-1' };
      await service.publishUIBlocks(data as unknown as PublishUIBlocksInput);

      const [channel, payload] = mockRedisService.publish.mock.calls[0];
      expect(channel).toBe(CHANNEL);
      expect(payload.type).toBe('agent:ui_blocks');
      expect(payload.data).toMatchObject(data);
      expect(typeof payload.data.timestamp).toBe('string');
    });
  });

  describe('publishRunStart', () => {
    it('should publish with type agent:run_start and pass data as-is', async () => {
      const data = {
        label: 'My Run',
        organizationId: 'org-1',
        runId: 'run-1',
        timestamp: new Date().toISOString(),
        userId: 'user-1',
      };
      await service.publishRunStart(data);

      const [channel, payload] = mockRedisService.publish.mock.calls[0];
      expect(channel).toBe(CHANNEL);
      expect(payload.type).toBe('agent:run_start');
      expect(payload.data).toEqual(data);
    });
  });

  describe('publishRunProgress', () => {
    it('should publish with type agent:run_progress', async () => {
      const data = {
        organizationId: 'org-1',
        progress: 50,
        runId: 'run-1',
        timestamp: new Date().toISOString(),
        toolName: 'search',
        userId: 'user-1',
      };
      await service.publishRunProgress(data);

      const [channel, payload] = mockRedisService.publish.mock.calls[0];
      expect(channel).toBe(CHANNEL);
      expect(payload.type).toBe('agent:run_progress');
      expect(payload.data).toEqual(data);
    });

    it('should publish without optional toolName', async () => {
      const data = {
        organizationId: 'org-1',
        progress: 100,
        runId: 'run-1',
        timestamp: new Date().toISOString(),
        userId: 'user-1',
      };
      await service.publishRunProgress(data);

      const [, payload] = mockRedisService.publish.mock.calls[0];
      expect(payload.type).toBe('agent:run_progress');
      expect(payload.data.toolName).toBeUndefined();
    });
  });

  describe('publishRunComplete', () => {
    it('should publish with type agent:run_complete for completed status', async () => {
      const data = {
        creditsUsed: 5,
        organizationId: 'org-1',
        runId: 'run-1',
        status: 'completed' as const,
        timestamp: new Date().toISOString(),
        userId: 'user-1',
      };
      await service.publishRunComplete(data);

      const [channel, payload] = mockRedisService.publish.mock.calls[0];
      expect(channel).toBe(CHANNEL);
      expect(payload.type).toBe('agent:run_complete');
      expect(payload.data).toEqual(data);
    });

    it('should publish with failed status and error message', async () => {
      const data = {
        error: 'Out of credits',
        organizationId: 'org-1',
        runId: 'run-1',
        status: 'failed' as const,
        timestamp: new Date().toISOString(),
        userId: 'user-1',
      };
      await service.publishRunComplete(data);

      const [, payload] = mockRedisService.publish.mock.calls[0];
      expect(payload.type).toBe('agent:run_complete');
      expect(payload.data.status).toBe('failed');
      expect(payload.data.error).toBe('Out of credits');
    });
  });

  describe('timestamp injection', () => {
    it('should inject a valid ISO timestamp on a flushed token batch', async () => {
      const before = Date.now();
      await service.publishToken({
        runId: 'run-1',
        threadId: 'thread-1',
        token: 'hi',
        userId: 'user-1',
      });

      await vi.advanceTimersByTimeAsync(DEFAULT_COALESCE_WINDOW_MS);
      const after = Date.now();

      const { timestamp } = mockRedisService.publish.mock.calls[0][1].data;
      const ts = new Date(timestamp).getTime();
      expect(ts).toBeGreaterThanOrEqual(before);
      expect(ts).toBeLessThanOrEqual(after);
    });
  });

  describe('error propagation', () => {
    it('should propagate errors from redisService.publish on an immediate byte-threshold flush', async () => {
      mockRedisService.publish.mockRejectedValueOnce(new Error('Redis down'));
      const largeToken = 'a'.repeat(DEFAULT_COALESCE_MAX_BYTES);

      await expect(
        service.publishToken({
          runId: 'run-1',
          threadId: 'thread-1',
          token: largeToken,
          userId: 'user-1',
        }),
      ).rejects.toThrow('Redis down');
    });

    it('should log and swallow errors from a timer-triggered flush instead of throwing', async () => {
      mockRedisService.publish.mockRejectedValueOnce(new Error('Redis down'));

      await service.publishToken({
        runId: 'run-1',
        threadId: 'thread-1',
        token: 'hi',
        userId: 'user-1',
      });

      await expect(
        vi.advanceTimersByTimeAsync(DEFAULT_COALESCE_WINDOW_MS),
      ).resolves.not.toThrow();

      expect(mockLoggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('coalesced token flush failed'),
        expect.objectContaining({ error: 'Redis down' }),
      );
    });

    it('should propagate errors from redisService.publishBatch on publishDone', async () => {
      mockRedisService.publishBatch.mockRejectedValueOnce(
        new Error('Redis down'),
      );

      await expect(
        service.publishDone({
          runId: 'run-1',
          threadId: 'thread-1',
        } as unknown as PublishDoneInput),
      ).rejects.toThrow('Redis down');
    });
  });
});

describe('authorized media stream projection', () => {
  it('does not broadcast provider originals in typed media cards and tool records', async () => {
    const id = testId('ingredient');
    const threadId = testId('thread');
    const organizationId = testId('org');
    const userId = testId('user');
    const redis = { publish: vi.fn().mockResolvedValue(undefined) };
    const issuer = {
      projectIngredients: vi.fn().mockResolvedValue([
        {
          ingredientId: id,
          metadataId: null,
          grant: {
            id,
            purpose: 'preview',
            state: 'PENDING',
            url: null,
            expiresAt: null,
          },
        },
      ]),
      projectAssets: vi.fn().mockResolvedValue([]),
    };
    const threads = {
      findOne: vi.fn().mockResolvedValue({ organizationId, userId }),
      findOneSelect: delegateFindOneSelect(),
    };
    const scope = {
      brandId: undefined,
      organizationId,
      participantUserIds: [userId],
      userId,
    };
    const threadAccess = {
      resolveMediaScope: vi.fn().mockResolvedValue(scope),
    };
    const publisher = new AgentStreamPublisherService(
      redis as never,
      mockLoggerService as never,
      threads as never,
      undefined,
      { isAuthorizedMediaDeliveryEnabled: true } as never,
      issuer as never,
      threadAccess as never,
    );
    await publisher.publishUIBlocks({
      threadId,
      userId,
      operation: 'append' as never,
      blocks: [
        {
          type: 'content_preview_card',
          assetKind: 'image',
          assetId: id,
          images: ['https://provider.test/original'],
        },
      ] as never,
    });
    expect(threadAccess.resolveMediaScope).toHaveBeenCalledWith(
      { organizationId, userId },
      threadId,
    );
    expect(JSON.stringify(redis.publish.mock.calls)).not.toContain(
      'provider.test',
    );
    expect(issuer.projectIngredients).toHaveBeenCalledWith(scope, [id]);
  });

  it('signs stored profile pictures on a live card that carries no media record', async () => {
    const avatarUrl =
      'https://cdn.example/ingredients/social-avatars/outlier-creator-1-abc';
    const publisher = new AgentStreamPublisherService(
      { publish: vi.fn() } as never,
      mockLoggerService as never,
      undefined,
      undefined,
      { isAuthorizedMediaDeliveryEnabled: true, mediaUrlConfig: {} } as never,
    );

    const projected = await publisher.projectMediaPayload({
      author: { avatarUrl },
      threadId: testId('thread'),
      userId: testId('user'),
    });

    expect(projected.author.avatarUrl).toBe(`${avatarUrl}?signed`);
  });

  it('signs no media for a member whose access to the thread is gone (#9962)', async () => {
    const id = testId('ingredient');
    const threadId = testId('thread');
    const organizationId = testId('org');
    const userId = testId('user');
    const redis = { publish: vi.fn().mockResolvedValue(undefined) };
    const issuer = {
      projectIngredients: vi.fn(),
      projectAssets: vi.fn(),
    };
    const threads = {
      findOne: vi.fn().mockResolvedValue({ organizationId, userId }),
      findOneSelect: delegateFindOneSelect(),
    };
    const threadAccess = {
      resolveMediaScope: vi
        .fn()
        .mockRejectedValue(new NotFoundException('Thread', threadId)),
    };
    const publisher = new AgentStreamPublisherService(
      redis as never,
      mockLoggerService as never,
      threads as never,
      undefined,
      { isAuthorizedMediaDeliveryEnabled: true } as never,
      issuer as never,
      threadAccess as never,
    );
    await publisher.publishUIBlocks({
      threadId,
      userId,
      operation: 'append' as never,
      blocks: [
        {
          type: 'content_preview_card',
          assetKind: 'image',
          assetId: id,
          images: ['https://provider.test/original'],
        },
      ] as never,
    });
    expect(issuer.projectIngredients).not.toHaveBeenCalled();
    expect(JSON.stringify(redis.publish.mock.calls)).not.toContain(
      'provider.test',
    );
  });
});
