vi.mock('@api/shared/modules/prisma/prisma.service', () => ({
  PrismaService: class {},
}));
vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});
vi.mock(
  '@api/collections/agent-threads/services/agent-threads.service',
  () => ({
    AgentThreadsService: class {},
  }),
);
vi.mock(
  '@api/collections/agent-memories/services/agent-memories.service',
  () => ({
    AgentMemoriesService: class {},
  }),
);

import { AgentMemoriesService } from '@api/collections/agent-memories/services/agent-memories.service';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AgentRuntimeSessionService } from '@api/services/agent-threading/services/agent-runtime-session.service';
import { AgentThreadProjectorService } from '@api/services/agent-threading/services/agent-thread-projector.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { LoggerService } from '@libs/logger/logger.service';
import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { AgentThreadEngineService } from './agent-thread-engine.service';

// Valid 24-char hex strings for ObjectId validation.
const orgId = 'a'.repeat(24);
const threadId = 'b'.repeat(24);
const userId = 'c'.repeat(24);
const commandId = 'cmd-abc';

const mockThread = {
  id: threadId,
  source: 'discord',
  status: 'active',
  title: 'Test thread',
};

const mockEventRow = {
  id: 'event-id-1',
  commandId,
  isDeleted: false,
  organizationId: orgId,
  runId: 'run-1',
  sequence: 1,
  threadId,
  type: 'work.started',
  data: { occurredAt: new Date().toISOString(), payload: {}, metadata: {} },
  createdAt: new Date(),
  updatedAt: new Date(),
};

const mockSnapshotRow = {
  id: 'snapshot-id-1',
  isDeleted: false,
  organizationId: orgId,
  threadId,
  data: {
    lastSequence: 1,
    memorySummaryRefs: [],
    pendingApprovals: [],
    pendingInputRequests: [],
    source: 'discord',
    threadStatus: 'active',
    timeline: [],
    title: 'Test thread',
  },
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe('AgentThreadEngineService', () => {
  let service: AgentThreadEngineService;
  type MockPrismaModel = Record<string, ReturnType<typeof vi.fn>>;
  type MockPrisma = {
    $transaction: ReturnType<typeof vi.fn>;
    agentThreadEvent: MockPrismaModel;
    agentThreadSnapshot: MockPrismaModel;
    $queryRaw: ReturnType<typeof vi.fn>;
  };
  let mockPrisma: MockPrisma;
  let agentThreadsService: vi.Mocked<Pick<AgentThreadsService, 'findOne'>>;
  let agentMemoriesService: vi.Mocked<
    Pick<AgentMemoriesService, 'createMemory'>
  >;
  let runtimeSessionService: vi.Mocked<
    Pick<AgentRuntimeSessionService, 'upsertBinding' | 'markCancelled'>
  >;
  let projectorService: vi.Mocked<
    Pick<AgentThreadProjectorService, 'applyEvent'>
  >;
  let loggerService: vi.Mocked<Pick<LoggerService, 'log' | 'error' | 'warn'>>;

  beforeEach(async () => {
    mockPrisma = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      agentThreadEvent: {
        create: vi.fn().mockResolvedValue(mockEventRow),
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([mockEventRow]),
      },
      agentThreadSnapshot: {
        create: vi.fn().mockResolvedValue(mockSnapshotRow),
        findFirst: vi.fn().mockResolvedValue(null),
        findUnique: vi.fn().mockResolvedValue(mockSnapshotRow),
        update: vi.fn().mockResolvedValue(mockSnapshotRow),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      $transaction: vi.fn(async (callback) => callback(mockPrisma)),
    };

    agentThreadsService = { findOne: vi.fn().mockResolvedValue(mockThread) };
    agentMemoriesService = {
      createMemory: vi.fn().mockResolvedValue({ id: 'mem-id-1' }),
    };
    runtimeSessionService = {
      markCancelled: vi.fn().mockResolvedValue(undefined),
      upsertBinding: vi.fn().mockResolvedValue(undefined),
    };
    projectorService = {
      applyEvent: vi.fn().mockReturnValue({ timeline: [] }),
    };
    loggerService = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AgentThreadEngineService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: AgentThreadsService, useValue: agentThreadsService },
        { provide: AgentMemoriesService, useValue: agentMemoriesService },
        {
          provide: AgentRuntimeSessionService,
          useValue: runtimeSessionService,
        },
        { provide: AgentThreadProjectorService, useValue: projectorService },
        { provide: LoggerService, useValue: loggerService },
      ],
    }).compile();

    service = module.get<AgentThreadEngineService>(AgentThreadEngineService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  // appendEvent
  describe('appendEvent', () => {
    const params = {
      commandId,
      organizationId: orgId,
      threadId,
      type: 'work.started' as const,
      userId,
    };

    it('creates a new event when none exists', async () => {
      mockPrisma.agentThreadSnapshot.findFirst.mockResolvedValue(null);
      mockPrisma.agentThreadSnapshot.create.mockResolvedValue(mockSnapshotRow);

      const result = await service.appendEvent(params);
      expect(mockPrisma.agentThreadEvent.create).toHaveBeenCalled();
      expect(result).toBeDefined();
      expect(result.type).toBe('work.started');
      expect(result).toEqual(
        expect.objectContaining({
          id: mockEventRow.id,
          organizationId: orgId,
          threadId,
        }),
      );
      expect(result).not.toHaveProperty('_id');
      expect(result).not.toHaveProperty('organization');
      expect(result).not.toHaveProperty('thread');
    });

    it('returns existing event when duplicate commandId+type found', async () => {
      mockPrisma.agentThreadEvent.findFirst.mockResolvedValue(mockEventRow);

      const result = await service.appendEvent(params);
      expect(mockPrisma.agentThreadEvent.create).not.toHaveBeenCalled();
      expect(result.commandId).toBe(commandId);
    });

    it('throws BadRequestException for invalid threadId', async () => {
      await expect(
        service.appendEvent({ ...params, threadId: 'not-an-objectid' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException for invalid organizationId', async () => {
      await expect(
        service.appendEvent({ ...params, organizationId: 'bad-id' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException when thread not found', async () => {
      agentThreadsService.findOne.mockResolvedValue(null);
      await expect(service.appendEvent(params)).rejects.toThrow(
        NotFoundException,
      );
    });

    describe('in a thread shared with the sending member (#9937)', () => {
      const memberId = 'd'.repeat(24);
      const hasAccess = vi.fn();
      let sharedService: AgentThreadEngineService;

      beforeEach(() => {
        hasAccess.mockReset();
        mockPrisma.agentThreadSnapshot.findFirst.mockResolvedValue(null);
        mockPrisma.agentThreadSnapshot.create.mockResolvedValue(
          mockSnapshotRow,
        );
        // Only the owner's own lookup finds the thread.
        agentThreadsService.findOne.mockImplementation(((query: {
          userId?: string;
        }) =>
          Promise.resolve(
            query.userId === memberId ? null : mockThread,
          )) as never);
        sharedService = new AgentThreadEngineService(
          mockPrisma as never,
          agentThreadsService as never,
          agentMemoriesService as never,
          runtimeSessionService as never,
          projectorService as never,
          loggerService as never,
          undefined,
          undefined,
          { hasAccess } as never,
        );
      });

      it('records the event as the member when their share lets them collaborate', async () => {
        hasAccess.mockResolvedValue(true);

        const result = await sharedService.appendEvent({
          ...params,
          userId: memberId,
        });

        expect(result.type).toBe('work.started');
        expect(hasAccess).toHaveBeenCalledWith(
          { organizationId: orgId, userId: memberId },
          threadId,
          'collaborate',
        );
        expect(mockPrisma.agentThreadEvent.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              data: expect.objectContaining({ userId: memberId }),
            }),
          }),
        );
      });

      it('records nothing for a member without a live collaborate share', async () => {
        hasAccess.mockResolvedValue(false);

        await expect(
          sharedService.appendEvent({ ...params, userId: memberId }),
        ).rejects.toThrow(NotFoundException);
        expect(mockPrisma.agentThreadEvent.create).not.toHaveBeenCalled();
      });

      it('never asks the share check for the owner', async () => {
        await sharedService.appendEvent(params);

        expect(hasAccess).not.toHaveBeenCalled();
      });
    });

    it('throws NotFoundException when snapshot allocation fails', async () => {
      mockPrisma.agentThreadSnapshot.findFirst.mockResolvedValue(null);
      mockPrisma.agentThreadSnapshot.create.mockResolvedValue(null);
      await expect(service.appendEvent(params)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('calls runtimeSessionService.upsertBinding for work.started event', async () => {
      mockPrisma.agentThreadSnapshot.findFirst.mockResolvedValue(null);
      mockPrisma.agentThreadSnapshot.create.mockResolvedValue(mockSnapshotRow);
      mockPrisma.agentThreadSnapshot.findUnique.mockResolvedValue(
        mockSnapshotRow,
      );

      await service.appendEvent({
        ...params,
        runId: 'run-2',
        type: 'work.started',
      });
      expect(runtimeSessionService.upsertBinding).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'running', threadId }),
      );
    });
  });

  // listEvents
  describe('listEvents', () => {
    it('returns sorted events', async () => {
      const result = await service.listEvents(
        threadId,
        orgId,
        undefined,
        userId,
      );
      expect(mockPrisma.agentThreadEvent.findMany).toHaveBeenCalled();
      expect(Array.isArray(result)).toBe(true);
    });

    it('applies afterSequence filter when provided', async () => {
      await service.listEvents(threadId, orgId, 5, userId);
      expect(mockPrisma.agentThreadEvent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            sequence: expect.objectContaining({ gt: 5 }),
          }),
        }),
      );
    });

    it('reads no more events than the page asks for', async () => {
      mockPrisma.agentThreadEvent.findMany.mockImplementationOnce(
        async ({ take }: { take?: number }) =>
          [1, 2, 3].map((sequence) => ({ sequence, data: {} })).slice(0, take),
      );

      const result = await service.listEvents(
        threadId,
        orgId,
        undefined,
        userId,
        2,
      );

      expect(result.map((event) => event.sequence)).toEqual([1, 2]);
    });

    it('throws BadRequestException for invalid threadId', async () => {
      await expect(
        service.listEvents('bad', orgId, undefined, userId),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // getSnapshot
  describe('getRunTerminalSequence', () => {
    it('reads the latest terminal event of that run only, tenant scoped', async () => {
      mockPrisma.agentThreadEvent.findFirst.mockResolvedValue({ sequence: 7 });

      await expect(
        service.getRunTerminalSequence(threadId, orgId, 'exec-1'),
      ).resolves.toBe(7);
      expect(mockPrisma.agentThreadEvent.findFirst).toHaveBeenCalledWith({
        orderBy: { sequence: 'desc' },
        select: { sequence: true },
        where: expect.objectContaining({
          isDeleted: false,
          organizationId: orgId,
          runId: 'exec-1',
          threadId,
          type: {
            in: expect.arrayContaining(['run.completed', 'run.failed']),
          },
        }),
      });
    });

    it('is undefined for a run that recorded no terminal event', async () => {
      mockPrisma.agentThreadEvent.findFirst.mockResolvedValue(null);

      await expect(
        service.getRunTerminalSequence(threadId, orgId, 'exec-1'),
      ).resolves.toBeUndefined();
    });
  });

  describe('getSnapshot', () => {
    it('accepts an opaque Better Auth user id when scoping thread access', async () => {
      const legacyUserId = 'Ia5LDdyqVLQPVNE2oKjknCVuP2ti8LoQ';
      mockPrisma.agentThreadSnapshot.findFirst.mockResolvedValue(
        mockSnapshotRow,
      );

      await service.getSnapshot(threadId, orgId, legacyUserId);

      expect(agentThreadsService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          id: threadId,
          isDeleted: false,
          organizationId: orgId,
          userId: legacyUserId,
        }),
      );
    });

    it('creates snapshot when none exists', async () => {
      mockPrisma.agentThreadSnapshot.findFirst.mockResolvedValue(null);
      mockPrisma.agentThreadSnapshot.create.mockResolvedValue(mockSnapshotRow);
      const result = await service.getSnapshot(threadId, orgId, userId);
      expect(mockPrisma.agentThreadSnapshot.create).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('returns existing snapshot', async () => {
      mockPrisma.agentThreadSnapshot.findFirst.mockResolvedValue(
        mockSnapshotRow,
      );
      const result = await service.getSnapshot(threadId, orgId, userId);
      expect(mockPrisma.agentThreadSnapshot.create).not.toHaveBeenCalled();
      expect(result).toBeDefined();
      expect(result).toEqual(
        expect.objectContaining({
          id: mockSnapshotRow.id,
          organizationId: orgId,
          threadId,
        }),
      );
      expect(result).not.toHaveProperty('_id');
      expect(result).not.toHaveProperty('organization');
      expect(result).not.toHaveProperty('thread');
    });
  });

  // resolveInputRequest
  describe('resolveInputRequest', () => {
    const pendingRequest = {
      requestId: 'req-1',
      status: 'pending',
      prompt: 'What is your answer?',
      options: [],
    };

    describe('in a thread shared with the answering member (#9964)', () => {
      const memberId = 'd'.repeat(24);
      const hasAccess = vi.fn();
      let sharedService: AgentThreadEngineService;

      beforeEach(() => {
        hasAccess.mockReset();
        mockPrisma.agentThreadSnapshot.findFirst
          .mockResolvedValueOnce({
            ...mockSnapshotRow,
            data: {
              ...mockSnapshotRow.data,
              inputRequests: [pendingRequest],
            },
          })
          .mockResolvedValue(null);
        mockPrisma.agentThreadSnapshot.create.mockResolvedValue(
          mockSnapshotRow,
        );
        // Only the owner's own lookup finds the thread.
        agentThreadsService.findOne.mockImplementation(((query: {
          userId?: string;
        }) =>
          Promise.resolve(
            query.userId === memberId ? null : mockThread,
          )) as never);
        sharedService = new AgentThreadEngineService(
          mockPrisma as never,
          agentThreadsService as never,
          agentMemoriesService as never,
          runtimeSessionService as never,
          projectorService as never,
          loggerService as never,
          undefined,
          undefined,
          { hasAccess } as never,
        );
      });

      it('resolves the question as the member and records who answered', async () => {
        hasAccess.mockResolvedValue(true);

        const result = await sharedService.resolveInputRequest({
          answer: 'Use hybrid',
          organizationId: orgId,
          requestId: 'req-1',
          threadId,
          userId: memberId,
        });

        expect(result.status).toBe('resolved');
        expect(mockPrisma.agentThreadSnapshot.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              data: expect.objectContaining({
                inputRequests: [
                  expect.objectContaining({
                    answer: 'Use hybrid',
                    resolvedByUserId: memberId,
                  }),
                ],
              }),
            }),
          }),
        );
        expect(mockPrisma.agentThreadEvent.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              data: expect.objectContaining({ userId: memberId }),
            }),
          }),
        );
      });

      it('resolves nothing for a member without a live collaborate share', async () => {
        hasAccess.mockResolvedValue(false);

        await expect(
          sharedService.resolveInputRequest({
            answer: 'Use hybrid',
            organizationId: orgId,
            requestId: 'req-1',
            threadId,
            userId: memberId,
          }),
        ).rejects.toThrow(NotFoundException);
        expect(
          mockPrisma.agentThreadSnapshot.updateMany,
        ).not.toHaveBeenCalled();
        expect(mockPrisma.agentThreadEvent.create).not.toHaveBeenCalled();
      });
    });

    it('accepts valid multi-select ids when free text is disabled and persists the ids', async () => {
      const row = {
        ...mockSnapshotRow,
        data: {
          ...mockSnapshotRow.data,
          inputRequests: [
            {
              ...pendingRequest,
              allowFreeText: false,
              isMultiSelect: true,
              maxSelections: 2,
              options: [
                { id: 'a', label: 'Awareness' },
                { id: 'b', label: 'Sales' },
              ],
            },
          ],
        },
      };
      mockPrisma.agentThreadSnapshot.findFirst
        .mockResolvedValueOnce(row)
        .mockResolvedValueOnce(null);
      mockPrisma.agentThreadSnapshot.create.mockResolvedValue(mockSnapshotRow);
      const result = await service.resolveInputRequest({
        answer: 'Awareness, Sales',
        optionIds: ['a', 'b'],
        organizationId: orgId,
        requestId: 'req-1',
        threadId,
        userId: orgId,
      });
      expect(result.status).toBe('resolved');
      expect(mockPrisma.agentThreadSnapshot.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            data: expect.objectContaining({
              inputRequests: [
                expect.objectContaining({
                  answer: 'Awareness, Sales',
                  optionIds: ['a', 'b'],
                }),
              ],
            }),
          }),
        }),
      );
    });

    it.each([
      {
        optionIds: ['unknown'],
        answer: 'Unknown',
        isMultiSelect: true,
        maxSelections: 2,
      },
      {
        optionIds: ['a', 'a'],
        answer: 'Awareness, Awareness',
        isMultiSelect: true,
        maxSelections: 2,
      },
      {
        optionIds: ['a', 'b'],
        answer: 'Awareness, Sales',
        isMultiSelect: true,
        maxSelections: 1,
      },
      {
        optionIds: ['a', 'b'],
        answer: 'Awareness, Sales',
        isMultiSelect: false,
        maxSelections: 2,
      },
      {
        optionIds: ['a'],
        answer: 'Forged answer',
        isMultiSelect: true,
        maxSelections: 2,
      },
    ])(
      'rejects invalid or excessive selection %j',
      async ({ optionIds, answer, isMultiSelect, maxSelections }) => {
        mockPrisma.agentThreadSnapshot.findFirst.mockResolvedValue({
          ...mockSnapshotRow,
          data: {
            ...mockSnapshotRow.data,
            inputRequests: [
              {
                ...pendingRequest,
                allowFreeText: false,
                isMultiSelect,
                maxSelections,
                options: [
                  { id: 'a', label: 'Awareness' },
                  { id: 'b', label: 'Sales' },
                ],
              },
            ],
          },
        });
        await expect(
          service.resolveInputRequest({
            answer,
            optionIds,
            organizationId: orgId,
            requestId: 'req-1',
            threadId,
            userId: orgId,
          }),
        ).rejects.toThrow(BadRequestException);
        expect(
          mockPrisma.agentThreadSnapshot.updateMany,
        ).not.toHaveBeenCalled();
      },
    );

    it('resolves a pending input request', async () => {
      const snapshotWithRequest = {
        ...mockSnapshotRow,
        data: { ...mockSnapshotRow.data, inputRequests: [pendingRequest] },
      };
      mockPrisma.agentThreadSnapshot.findFirst
        .mockResolvedValueOnce(snapshotWithRequest) // resolveInputRequest
        .mockResolvedValueOnce(null); // appendEvent's snapshot lookup
      mockPrisma.agentThreadSnapshot.create.mockResolvedValue(mockSnapshotRow);
      mockPrisma.agentThreadSnapshot.update.mockResolvedValue({
        ...snapshotWithRequest,
        data: {
          ...snapshotWithRequest.data,
          inputRequests: [
            { ...pendingRequest, status: 'resolved', answer: '42' },
          ],
        },
      });

      const result = await service.resolveInputRequest({
        answer: '42',
        organizationId: orgId,
        requestId: 'req-1',
        threadId,
        userId: orgId,
      });
      expect(result.status).toBe('resolved');
      expect(result).toEqual(
        expect.objectContaining({
          id: `${mockSnapshotRow.id}:req-1`,
          organizationId: orgId,
          threadId,
        }),
      );
      expect(result).not.toHaveProperty('_id');
      expect(result).not.toHaveProperty('organization');
      expect(result).not.toHaveProperty('thread');
      expect(mockPrisma.agentThreadSnapshot.updateMany).toHaveBeenCalled();
    });

    it('claims one answer without overwriting a concurrent answer or newer snapshot', async () => {
      const row = {
        ...mockSnapshotRow,
        data: { ...mockSnapshotRow.data, inputRequests: [pendingRequest] },
      };
      mockPrisma.agentThreadSnapshot.findFirst.mockImplementation(async () =>
        structuredClone(row),
      );
      mockPrisma.agentThreadSnapshot.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });
      const append = vi
        .spyOn(service, 'appendEvent')
        .mockResolvedValue(mockEventRow as never);
      const outcomes = await Promise.allSettled(
        ['first', 'second'].map((answer) =>
          service.resolveInputRequest({
            answer,
            organizationId: orgId,
            requestId: 'req-1',
            threadId,
            userId,
          }),
        ),
      );
      expect(outcomes.map((outcome) => outcome.status)).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(append).toHaveBeenCalledOnce();
      expect(mockPrisma.agentThreadSnapshot.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: row.id,
            organizationId: orgId,
            isDeleted: false,
            updatedAt: row.updatedAt,
            data: { equals: row.data },
          }),
        }),
      );
    });

    it('retries an identical resolved answer without rewriting the snapshot', async () => {
      const resolvedAt = '2026-09-08T10:00:00.000Z';
      mockPrisma.agentThreadSnapshot.findFirst.mockResolvedValue({
        ...mockSnapshotRow,
        data: {
          ...mockSnapshotRow.data,
          inputRequests: [
            {
              ...pendingRequest,
              status: 'resolved',
              answer: 'same',
              optionIds: ['saved'],
              resolvedAt,
            },
          ],
        },
      });
      const append = vi
        .spyOn(service, 'appendEvent')
        .mockResolvedValue(mockEventRow as never);
      const resolved = await service.resolveInputRequest({
        answer: 'same',
        organizationId: orgId,
        requestId: 'req-1',
        threadId,
        userId,
      });
      expect(resolved.resolvedAt).toBe(resolvedAt);
      expect(mockPrisma.agentThreadSnapshot.updateMany).not.toHaveBeenCalled();
      expect(append).toHaveBeenCalledOnce();
      expect(append.mock.calls[0]?.[0].payload).toMatchObject({
        answer: 'same',
        optionIds: ['saved'],
      });
    });

    it('throws NotFoundException when snapshot not found', async () => {
      mockPrisma.agentThreadSnapshot.findFirst.mockResolvedValue(null);
      await expect(
        service.resolveInputRequest({
          answer: 'x',
          organizationId: orgId,
          requestId: 'missing',
          threadId,
          userId: orgId,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when request not in pending state', async () => {
      const snapshotWithoutRequest = {
        ...mockSnapshotRow,
        data: { ...mockSnapshotRow.data, inputRequests: [] },
      };
      mockPrisma.agentThreadSnapshot.findFirst.mockResolvedValue(
        snapshotWithoutRequest,
      );
      await expect(
        service.resolveInputRequest({
          answer: 'x',
          organizationId: orgId,
          requestId: 'missing',
          threadId,
          userId: orgId,
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // recordProfileSnapshot
  describe('recordProfileSnapshot', () => {
    it('persists the profile snapshot without relation aliases', async () => {
      mockPrisma.agentThreadSnapshot.findFirst.mockResolvedValue(
        mockSnapshotRow,
      );
      mockPrisma.agentThreadSnapshot.update.mockResolvedValue({
        ...mockSnapshotRow,
        data: {
          ...mockSnapshotRow.data,
          profileSnapshot: { agentType: 'default' },
        },
      });

      const result = await service.recordProfileSnapshot(
        threadId,
        orgId,
        userId,
        { agentType: 'default' },
      );

      expect(result).toBeDefined();
      expect(result).toEqual(
        expect.objectContaining({
          id: mockSnapshotRow.id,
          organizationId: orgId,
          threadId,
        }),
      );
      expect(result).not.toHaveProperty('_id');
      expect(result).not.toHaveProperty('organization');
      expect(result).not.toHaveProperty('thread');
      expect(mockPrisma.agentThreadSnapshot.update).toHaveBeenCalled();
    });
  });

  // recordMemoryFlush
  describe('recordMemoryFlush', () => {
    it('creates memory and appends event', async () => {
      mockPrisma.agentThreadSnapshot.findFirst.mockResolvedValue(null);
      mockPrisma.agentThreadSnapshot.create.mockResolvedValue(mockSnapshotRow);

      const result = await service.recordMemoryFlush(
        threadId,
        orgId,
        orgId,
        'Summary of session',
        ['tag-1'],
      );
      expect(agentMemoriesService.createMemory).toHaveBeenCalled();
      expect(result).toBe('mem-id-1');
    });
  });
});
