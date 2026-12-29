vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import type { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import type { AgentRoomDocument } from '@api/collections/agent-threads/schemas/agent-thread.schema';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AgentThreadStatus } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

// The list reads are SQL, proved in agent-threads.list.postgres.spec.ts. Here
// they answer from rows, so these tests cover what the service makes of them.
const listReads = vi.hoisted(() => ({
  readAgentRunCandidateThreadIds: vi.fn(),
  readLatestThreadExecutions: vi.fn(),
  readThreadAssetCandidates: vi.fn(),
  readThreadListSnapshots: vi.fn(),
}));

vi.mock(
  '@api/collections/agent-threads/utils/agent-thread-list-reads.util',
  () => listReads,
);

const snapshotsByThreadId = (
  rows: { data: Record<string, unknown>; threadId: string }[],
) =>
  new Map(rows.map(({ data, threadId }) => [threadId, { ...data, threadId }]));

const executionsByThreadId = (
  rows: {
    createdAt?: Date;
    id: string;
    status: string;
    threadId: string;
  }[],
) => new Map(rows.map(({ threadId, ...row }) => [threadId, row]));

type AgentThreadDelegate = {
  count: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  findFirst: ReturnType<typeof vi.fn>;
  findMany: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  updateMany: ReturnType<typeof vi.fn>;
};

type FindManyArgs = {
  orderBy?: Array<Record<string, unknown>>;
  skip?: number;
  take?: number;
  where?: Record<string, unknown>;
};

const FIRST_PAGE = { limit: 50, page: 1, skip: 0 };

describe('AgentThreadsService Prisma row contract', () => {
  let brandDelegate: { findMany: ReturnType<typeof vi.fn> };
  let memoryDelegate: { findMany: ReturnType<typeof vi.fn> };
  let delegate: AgentThreadDelegate;
  let service: AgentThreadsService;

  beforeEach(() => {
    brandDelegate = { findMany: vi.fn().mockResolvedValue([]) };
    delegate = {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(({ data }) => Promise.resolve({ id: 'branch', ...data })),
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    };
    memoryDelegate = { findMany: vi.fn().mockResolvedValue([]) };
    // The database picks the candidates (proved by the PostgreSQL spec); here
    // every thread the delegate holds is one.
    listReads.readAgentRunCandidateThreadIds.mockReset();
    listReads.readAgentRunCandidateThreadIds.mockImplementation(async () => {
      const findThreads = delegate.findMany as () => Promise<
        { id: string }[] | undefined
      >;
      return ((await findThreads()) ?? []).map((thread) => thread.id);
    });
    listReads.readLatestThreadExecutions.mockReset();
    listReads.readLatestThreadExecutions.mockResolvedValue(new Map());
    listReads.readThreadAssetCandidates.mockReset();
    listReads.readThreadAssetCandidates.mockResolvedValue(new Map());
    listReads.readThreadListSnapshots.mockReset();
    listReads.readThreadListSnapshots.mockResolvedValue(new Map());

    service = new AgentThreadsService(
      asPrismaService({
        agentMemory: memoryDelegate,
        agentThread: delegate,
        brand: brandDelegate,
      }),
      createMockLogger(),
      {
        copyMessages: vi.fn(),
      } as unknown as AgentMessagesService,
    );
  });

  describe('what the conversation makes each type with', () => {
    const image = { choiceId: 'hd', modelKey: '' };
    const video = { choiceId: 'draft', modelKey: '' };
    const externalRuntime = { runtimeKey: 'claude-cli' };

    it('replaces the picks and keeps the rest of the settings', async () => {
      delegate.findFirst.mockResolvedValue({
        config: { externalRuntime, modelChoices: { image } },
        id: 'thread-1',
      });
      delegate.update.mockResolvedValue({ id: 'thread-1' });

      await service.updateThreadMetadata('thread-1', 'org-1', {
        modelChoices: { video },
      });

      expect(delegate.update.mock.calls[0]?.[0].data).toEqual({
        config: { externalRuntime, modelChoices: { video } },
      });
    });

    it('carries the picks to a branch, without the parent CLI session', async () => {
      delegate.findFirst.mockResolvedValue({
        config: { externalRuntime, modelChoices: { image } },
        id: 'thread-1',
        organizationId: 'org-1',
      });

      const branch = await service.branchThread('thread-1', 'org-1', 'user-1');

      expect(branch.config).toEqual({ modelChoices: { image } });
    });

    it('lists each thread with its own picks', async () => {
      delegate.findMany.mockResolvedValue([
        { config: { modelChoices: { image } }, id: 'thread-1' },
        { config: {}, id: 'thread-2' },
      ]);

      const { docs } = await service.getUserThreads(
        'user-1',
        'org-1',
        undefined,
        undefined,
        undefined,
        FIRST_PAGE,
      );

      expect(docs).toMatchObject([
        { modelChoices: { image } },
        { modelChoices: {} },
      ]);
    });
  });

  it('keeps canonical relation ids required', () => {
    expectTypeOf<
      Pick<AgentRoomDocument, 'organizationId' | 'userId'>
    >().toEqualTypeOf<{
      organizationId: string;
      userId: string;
    }>();
  });

  it('narrows the thread query to a single entry point when source is set', async () => {
    await service.getUserThreads(
      'user-1',
      'org-1',
      AgentThreadStatus.ACTIVE,
      undefined,
      'proactive',
      FIRST_PAGE,
    );

    const call = delegate.findMany.mock.calls[0]?.[0] as FindManyArgs;
    expect(call.where).toEqual(
      expect.objectContaining({
        isDeleted: false,
        organizationId: 'org-1',
        source: 'proactive',
        status: AgentThreadStatus.ACTIVE,
        userId: 'user-1',
      }),
    );
    expect(call.orderBy).toEqual([{ updatedAt: 'desc' }, { id: 'desc' }]);
    // The source filter runs in the database, so the newest thread of that source
    // is on page one however many newer standard threads exist.
    expect(call.take).toBe(50);
    expect(call.skip).toBe(0);
  });

  it('pages threads in the database and reports the total', async () => {
    delegate.findMany.mockResolvedValue([
      { id: 'thread-3', organizationId: 'org-1', userId: 'user-1' },
    ]);
    delegate.count.mockResolvedValue(101);

    const result = await service.getUserThreads(
      'user-1',
      'org-1',
      AgentThreadStatus.ACTIVE,
      'brand-1',
      undefined,
      { limit: 50, page: 3, skip: 100 },
    );

    const call = delegate.findMany.mock.calls[0]?.[0] as FindManyArgs;
    expect(call.skip).toBe(100);
    expect(call.take).toBe(50);
    expect(delegate.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        brandId: 'brand-1',
        isDeleted: false,
        organizationId: 'org-1',
        userId: 'user-1',
      }),
    });
    // Snapshots, executions and brand labels are only looked up for the page.
    expect(listReads.readThreadListSnapshots).toHaveBeenCalledWith(
      expect.anything(),
      'org-1',
      ['thread-3'],
    );
    expect(result).toMatchObject({
      hasNextPage: false,
      hasPrevPage: true,
      limit: 50,
      page: 3,
      totalDocs: 101,
      totalPages: 3,
    });
  });

  it('does not load snapshots when the page is empty', async () => {
    const result = await service.getUserThreads(
      'user-1',
      'org-1',
      undefined,
      undefined,
      undefined,
      FIRST_PAGE,
    );

    expect(result.docs).toEqual([]);
    expect(listReads.readThreadListSnapshots).not.toHaveBeenCalled();
    expect(listReads.readLatestThreadExecutions).not.toHaveBeenCalled();
  });

  it('leaves the thread query unfiltered by source when source is omitted', async () => {
    await service.getUserThreads(
      'user-1',
      'org-1',
      AgentThreadStatus.ACTIVE,
      undefined,
      undefined,
      FIRST_PAGE,
    );

    const call = delegate.findMany.mock.calls[0]?.[0] as FindManyArgs;
    expect(call.where).not.toHaveProperty('source');
  });

  it('returns the canonical delegate update row unchanged', async () => {
    const barePrismaRow = {
      id: 'thread-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    delegate.update.mockResolvedValue(barePrismaRow);

    const result = await service.updateThreadMetadata('thread-1', 'org-1', {
      title: 'Renamed thread',
    });

    expect(delegate.update).toHaveBeenCalledWith({
      data: { title: 'Renamed thread' },
      where: {
        id: 'thread-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
    expect(result).toBe(barePrismaRow);
    expect(result.organizationId).toBe('org-1');
    expect(result.userId).toBe('user-1');
  });

  it('pins only memories of the organization and stores nothing for another one', async () => {
    memoryDelegate.findMany.mockResolvedValue([{ id: 'memory-own' }]);

    await expect(
      service.updateThreadMetadata('thread-1', 'org-1', {
        memoryEntryIds: ['memory-own', 'memory-of-another-org'],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(memoryDelegate.findMany).toHaveBeenCalledWith({
      select: { id: true },
      where: {
        id: { in: ['memory-own', 'memory-of-another-org'] },
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
    expect(delegate.update).not.toHaveBeenCalled();
  });

  it('pins memories that are all in the organization', async () => {
    memoryDelegate.findMany.mockResolvedValue([{ id: 'memory-own' }]);
    delegate.update.mockResolvedValue({ id: 'thread-1' });

    await service.updateThreadMetadata('thread-1', 'org-1', {
      memoryEntryIds: ['memory-own', 'memory-own'],
    });

    expect(delegate.update).toHaveBeenCalledTimes(1);
  });

  it("archives threads of the caller only, even when the brand is another organization's", async () => {
    delegate.updateMany.mockResolvedValue({ count: 0 });

    const archived = await service.archiveAllThreads(
      'user-1',
      'org-1',
      'brand-of-another-org',
    );

    expect(archived).toBe(0);
    expect(delegate.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          brandId: 'brand-of-another-org',
          organizationId: 'org-1',
          status: AgentThreadStatus.ACTIVE,
          userId: 'user-1',
        }),
      }),
    );
  });

  it('attaches brand labels and the latest generated asset to listed threads', async () => {
    delegate.findMany.mockResolvedValue([
      {
        brandId: 'brand-curie',
        id: 'thread-1',
        organizationId: 'org-1',
        title: 'Curie shoot',
        userId: 'user-1',
      },
    ]);
    listReads.readThreadListSnapshots.mockResolvedValue(
      snapshotsByThreadId([
        {
          data: {
            lastAssistantMessage: {
              content: 'Three portraits are ready',
              createdAt: '2026-08-19T12:00:00.000Z',
              metadata: {},
            },
          },
          threadId: 'thread-1',
        },
      ]),
    );
    listReads.readLatestThreadExecutions.mockResolvedValue(
      executionsByThreadId([
        { id: 'execution-1', status: 'COMPLETED', threadId: 'thread-1' },
      ]),
    );
    listReads.readThreadAssetCandidates.mockResolvedValue(
      new Map([
        [
          'thread-1',
          {
            assets: [
              {
                createdAt: '2026-08-19T11:30:00.000Z',
                durationSeconds: 24,
                kind: 'video',
                url: 'https://cdn.test/reel',
              },
              {
                createdAt: '2026-08-19T11:00:00.000Z',
                kind: 'image',
                thumbnailUrl: 'https://cdn.test/portrait.webp',
                url: 'https://cdn.test/portrait.png',
              },
            ],
            count: 9,
          },
        ],
      ]),
    );
    brandDelegate.findMany.mockResolvedValue([
      { id: 'brand-curie', label: 'Curie' },
    ]);

    const result = await service.getUserThreads(
      'user-1',
      'org-1',
      AgentThreadStatus.ACTIVE,
      undefined,
      undefined,
      FIRST_PAGE,
    );

    expect(result.docs[0]).toEqual(
      expect.objectContaining({
        brandLabel: 'Curie',
        generatedAssets: {
          count: 9,
          latest: [
            {
              durationSeconds: 24,
              kind: 'video',
              url: 'https://cdn.test/reel',
            },
            {
              kind: 'image',
              thumbnailUrl: 'https://cdn.test/portrait.webp',
              url: 'https://cdn.test/portrait.png',
            },
          ],
        },
        lastAssistantPreview: 'Three portraits are ready',
        lastGeneratedAssetThumbnailUrl: 'https://cdn.test/portrait.webp',
        lastGeneratedAssetUrl: 'https://cdn.test/portrait.png',
      }),
    );
  });

  it('falls back to the latest meaningful timeline response for list previews', async () => {
    delegate.findMany.mockResolvedValue([
      {
        id: 'thread-1',
        organizationId: 'org-1',
        title: 'Publish-ready post',
        userId: 'user-1',
      },
    ]);
    listReads.readThreadListSnapshots.mockResolvedValue(
      snapshotsByThreadId([
        {
          data: {
            lastAssistantMessage: {
              content: '   ',
              createdAt: '2026-08-19T12:05:00.000Z',
              metadata: {},
            },
            timeline: [
              {
                createdAt: '2026-08-19T12:00:00.000Z',
                detail: 'Your publish-ready draft is complete.',
                kind: 'assistant',
              },
              {
                createdAt: '2026-08-19T12:05:00.000Z',
                detail: '   ',
                kind: 'assistant',
              },
            ],
          },
          threadId: 'thread-1',
        },
      ]),
    );

    const result = await service.getUserThreads(
      'user-1',
      'org-1',
      AgentThreadStatus.ACTIVE,
      undefined,
      undefined,
      FIRST_PAGE,
    );

    expect(result.docs[0]).toEqual(
      expect.objectContaining({
        lastActivityAt: '2026-08-19T12:00:00.000Z',
        lastAssistantPreview: 'Your publish-ready draft is complete.',
      }),
    );
  });

  it('never projects a terminal workflow execution as running', async () => {
    delegate.findMany.mockResolvedValue([
      {
        id: 'thread-1',
        organizationId: 'org-1',
        title: 'Finished turn',
        userId: 'user-1',
      },
    ]);
    listReads.readThreadListSnapshots.mockResolvedValue(
      snapshotsByThreadId([
        {
          data: {
            activeRun: {
              runId: 'run-1',
              status: 'running',
            },
          },
          threadId: 'thread-1',
        },
      ]),
    );
    listReads.readLatestThreadExecutions.mockResolvedValue(
      executionsByThreadId([
        { id: 'execution-1', status: 'COMPLETED', threadId: 'thread-1' },
      ]),
    );

    const result = await service.getUserThreads(
      'user-1',
      'org-1',
      AgentThreadStatus.ACTIVE,
      undefined,
      undefined,
      FIRST_PAGE,
    );

    expect(result.docs[0]).toEqual(
      expect.objectContaining({
        runStatus: 'completed',
        runtimeState: 'completed',
      }),
    );
  });

  it('lists awaiting and failed runs without idle threads', async () => {
    delegate.findMany.mockResolvedValue([
      {
        id: 'thread-wait',
        lastActivityAt: new Date().toISOString(),
        organizationId: 'org-1',
        title: 'Waiting',
        userId: 'user-1',
      },
      {
        id: 'thread-idle',
        organizationId: 'org-1',
        title: 'Idle',
        userId: 'user-1',
      },
    ]);
    listReads.readThreadListSnapshots.mockResolvedValue(
      snapshotsByThreadId([
        {
          data: {
            activeRun: { runId: 'run-wait', status: 'running' },
            pendingInputRequests: [
              {
                prompt: 'Pick a format',
                requestId: 'input-1',
                title: 'Format',
              },
            ],
          },
          threadId: 'thread-wait',
        },
        {
          data: { activeRun: { runId: 'run-idle', status: 'completed' } },
          threadId: 'thread-idle',
        },
      ]),
    );

    const runs = await service.listAgentRuns('user-1', 'org-1', undefined, 50);

    expect(runs).toEqual([
      expect.objectContaining({
        id: 'run-wait',
        inputRequestId: 'input-1',
        runtimeState: 'awaiting_input',
        threadId: 'thread-wait',
      }),
    ]);
  });
  it('keeps candidate order across batches and stops at the limit', async () => {
    const ids = Array.from({ length: 120 }, (_, index) => `thread-${index}`);
    listReads.readAgentRunCandidateThreadIds.mockResolvedValue(ids);
    delegate.findMany.mockImplementation(
      async (args: { where: { id: { in: string[] } } }) =>
        args.where.id.in.map((id) => ({
          id,
          organizationId: 'org-1',
          userId: 'user-1',
        })),
    );
    listReads.readThreadListSnapshots.mockImplementation(
      async (_prisma: unknown, _organizationId: string, threadIds: string[]) =>
        snapshotsByThreadId(
          threadIds.map((threadId) => ({
            data: {
              activeRun: { runId: `run-${threadId}`, status: 'running' },
            },
            threadId,
          })),
        ),
    );

    const runs = await service.listAgentRuns('user-1', 'org-1', undefined, 60);

    expect(runs.map((run) => run.threadId)).toEqual(ids.slice(0, 60));
    // The candidates are re-read through the same owner and status filters.
    expect(delegate.findMany.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org-1',
          status: AgentThreadStatus.ACTIVE,
          userId: 'user-1',
        }),
      }),
    );
    // Run rows need neither thumbnails nor every thread's brand name.
    expect(listReads.readThreadAssetCandidates).not.toHaveBeenCalled();
  });

  it('labels only the returned runs with their brand', async () => {
    delegate.findMany.mockResolvedValue([
      {
        brandId: 'brand-curie',
        id: 'thread-1',
        organizationId: 'org-1',
        userId: 'user-1',
      },
      {
        brandId: 'brand-idle',
        id: 'thread-idle',
        organizationId: 'org-1',
        userId: 'user-1',
      },
    ]);
    listReads.readThreadListSnapshots.mockResolvedValue(
      snapshotsByThreadId([
        {
          data: { activeRun: { runId: 'run-1', status: 'running' } },
          threadId: 'thread-1',
        },
        {
          data: { activeRun: { runId: 'run-idle', status: 'completed' } },
          threadId: 'thread-idle',
        },
      ]),
    );
    brandDelegate.findMany.mockResolvedValue([
      { id: 'brand-curie', label: 'Curie' },
    ]);

    const runs = await service.listAgentRuns('user-1', 'org-1', undefined, 50);

    expect(runs).toEqual([
      expect.objectContaining({ brandId: 'brand-curie', brandLabel: 'Curie' }),
    ]);
    expect(brandDelegate.findMany).toHaveBeenCalledTimes(1);
    expect(brandDelegate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: { in: ['brand-curie'] } }),
      }),
    );
  });

  it('lists an accepted queued execution before a snapshot exists', async () => {
    delegate.findMany.mockResolvedValue([
      { id: 'thread-queued', organizationId: 'org-1', userId: 'user-1' },
    ]);
    listReads.readLatestThreadExecutions.mockResolvedValue(
      executionsByThreadId([
        {
          id: 'execution-new',
          status: 'PENDING',
          threadId: 'thread-queued',
          createdAt: new Date(),
        },
      ]),
    );
    const runs = await service.listAgentRuns('user-1', 'org-1', undefined, 50);
    expect(runs).toEqual([
      expect.objectContaining({
        id: 'execution-new',
        threadId: 'thread-queued',
        runtimeState: 'running',
      }),
    ]);
  });

  it('does not let the previous failed run hide a newer queued execution', async () => {
    delegate.findMany.mockResolvedValue([
      { id: 'thread-queued', organizationId: 'org-1', userId: 'user-1' },
    ]);
    listReads.readThreadListSnapshots.mockResolvedValue(
      snapshotsByThreadId([
        {
          threadId: 'thread-queued',
          data: { activeRun: { runId: 'execution-old', status: 'failed' } },
        },
      ]),
    );
    listReads.readLatestThreadExecutions.mockResolvedValue(
      executionsByThreadId([
        {
          id: 'execution-new',
          status: 'PENDING',
          threadId: 'thread-queued',
          createdAt: new Date(),
        },
      ]),
    );
    const runs = await service.listAgentRuns('user-1', 'org-1', undefined, 50);
    expect(runs).toEqual([
      expect.objectContaining({ id: 'execution-new', runtimeState: 'running' }),
    ]);
  });
  it.each(['FAILED', 'CANCELLED'])(
    'does not surface stale decisions after durable %s',
    async (status) => {
      delegate.findMany.mockResolvedValue([
        { id: 'thread-stopped', organizationId: 'org-1', userId: 'user-1' },
      ]);
      listReads.readThreadListSnapshots.mockResolvedValue(
        snapshotsByThreadId([
          {
            threadId: 'thread-stopped',
            data: {
              activeRun: { runId: 'execution-stopped', status: 'running' },
              pendingInputRequests: [
                { requestId: 'obsolete', title: 'Old question' },
              ],
              latestProposedPlan: { awaitingApproval: true },
            },
          },
        ]),
      );
      listReads.readLatestThreadExecutions.mockResolvedValue(
        executionsByThreadId([
          {
            id: 'execution-stopped',
            status,
            threadId: 'thread-stopped',
            createdAt: new Date(),
          },
        ]),
      );
      const threads = await service.getUserThreads(
        'user-1',
        'org-1',
        AgentThreadStatus.ACTIVE,
        undefined,
        undefined,
        FIRST_PAGE,
      );
      expect(threads.docs[0]).toMatchObject({
        runtimeState: status.toLowerCase(),
        pendingInputCount: 0,
        attentionState: null,
      });
    },
  );
});
