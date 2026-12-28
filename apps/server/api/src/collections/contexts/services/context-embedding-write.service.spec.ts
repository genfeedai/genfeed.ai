import {
  AUTHOR,
  BRAND,
  createAgentMemoriesWorld,
  ORG,
  OTHER_ORG,
  TEAMMATE,
} from '@api/collections/agent-memories/services/agent-memories.world.testing';
import type { ContextEmbeddingWriteInput } from '@api/collections/contexts/interfaces/context-embedding-write.interface';
import type { ContextEmbeddingWriteService } from '@api/collections/contexts/services/context-embedding-write.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { KnowledgeMemoryScope, MemberRole } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { BadRequestException, ForbiddenException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

const LIBRARY = 'library-1';
const NOW = new Date('2026-07-08T12:00:00.000Z');
const QUEUE_WARNING =
  'Context embedding transport unavailable; durable intent remains due';

describe('ContextEmbeddingWriteService', () => {
  let world: ReturnType<typeof createAgentMemoriesWorld>;
  let library: Row;
  type Principal = ContextEmbeddingWriteInput['principal'];
  type Actor = Extract<Principal, { origin: 'ACTOR' }>['actor'];

  const write = (
    dto: Partial<ContextEmbeddingWriteInput['dto']> = {},
    input: Partial<ContextEmbeddingWriteInput> = {},
  ) =>
    world.as(ORG, () =>
      world.writer.write({
        contextBaseId: LIBRARY,
        dto: { content: 'Short hooks win', ...dto },
        organizationId: ORG,
        principal: { actor: world.actor(), origin: 'ACTOR' },
        ...input,
      }),
    );
  const inTransaction = <Result>(
    work: (tx: Prisma.TransactionClient) => Promise<Result>,
  ): Promise<Result> =>
    world.as(ORG, () => world.prisma.$transaction((tx) => work(tx)));
  const seedEntry = (id: string, columns: Row = {}): Row =>
    world.seed('contextEntry', {
      contextBaseId: LIBRARY,
      data: { content: id },
      embeddingGeneration: 0,
      embeddingStoredGeneration: null,
      id,
      knowledgeEmbeddingManifestId: null,
      organizationId: ORG,
      ...columns,
    });
  const makeUser = (): void => {
    world.seed('role', { id: 'user', key: MemberRole.USER });
    for (const member of world.rows('member')) member.roleId = 'user';
  };
  /** Nothing was added to the library. */
  const expectNothingStored = (): void => {
    expect(world.rows('contextEntry')).toEqual([]);
    expect(world.rows('contextEmbeddingJob')).toEqual([]);
    expect(library.data).toEqual({});
    expect(world.queued).toEqual([]);
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    vi.stubEnv('GENFEED_CLOUD', '1');
    world = createAgentMemoriesWorld();
    library = world.seed('contextBase', {
      createdById: AUTHOR,
      data: {},
      id: LIBRARY,
      organizationId: ORG,
      sourceBrandId: null,
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe('adding an entry', () => {
    it('stores it with the job that embeds it, counts it and queues the job', async () => {
      const entry = await write({
        metadata: { kind: ' winner ', source: 'upload' },
        relevanceWeight: 0.4,
      });

      expect(world.rows('contextEntry')).toEqual([
        expect.objectContaining({
          contextBaseId: LIBRARY,
          data: {
            content: 'Short hooks win',
            kind: 'winner',
            metadata: { kind: ' winner ', source: 'upload' },
            relevanceWeight: 0.4,
          },
          embeddingGeneration: 1,
          embeddingStoredGeneration: 0,
          id: entry.id,
          organizationId: ORG,
        }),
      ]);
      const [job] = world.rows('contextEmbeddingJob');
      expect(job).toMatchObject({
        actorIsApiKey: false,
        actorScopes: [],
        actorUserId: AUTHOR,
        contentHash: world.writer.contentHash('Short hooks win'),
        contextEntryId: entry.id,
        generation: 1,
        modelIdentifier: 'embedding-model',
        organizationId: ORG,
        origin: 'ACTOR',
      });
      expect(library.data).toEqual({ entryCount: 1 });
      expect(world.queued).toEqual([
        { generation: 1, jobId: job.id, organizationId: ORG },
      ]);
    });

    it('weighs it like any other when nothing else is asked', async () => {
      await write();

      expect(world.rows('contextEntry')[0].data).toEqual({
        content: 'Short hooks win',
        metadata: {},
        relevanceWeight: 1,
      });
    });

    it.each(['contextEntry.create', 'contextEmbeddingJob.create'])(
      'stores and queues nothing when %s fails',
      async (statement) => {
        world.failures.set(statement, new Error('Database is away'));

        await expect(write()).rejects.toThrow('Database is away');

        expectNothingStored();
      },
    );

    it('keeps the entry and its job when the queue is away', async () => {
      world.queue.isDown = true;

      await write();

      expect(world.rows('contextEntry')).toHaveLength(1);
      expect(world.rows('contextEmbeddingJob')).toMatchObject([
        { status: 'PENDING' },
      ]);
      expect(world.warnings).toEqual([QUEUE_WARNING]);
    });

    it('needs text and somebody who adds it', async () => {
      await expect(write({ content: ' ' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        write({}, { principal: undefined as unknown as Principal }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expectNothingStored();
    });

    it.each<[string, () => void]>([
      ['was deleted', () => Object.assign(library, { isDeleted: true })],
      [
        'belongs to another organization',
        () => Object.assign(library, { organizationId: OTHER_ORG }),
      ],
      [
        'names two brands',
        () =>
          Object.assign(library, {
            data: { brandId: 'brand-2' },
            sourceBrandId: BRAND,
          }),
      ],
      [
        'belongs to a brand that was deleted',
        () => {
          library.sourceBrandId = BRAND;
          world.row('brand', BRAND).isDeleted = true;
        },
      ],
    ])('is refused for a library that %s', async (_name, arrange) => {
      arrange();

      await expect(write()).rejects.toBeInstanceOf(ForbiddenException);

      expect(world.rows('contextEntry')).toEqual([]);
      expect(world.rows('contextEmbeddingJob')).toEqual([]);
    });

    it('lets only its owner add to a private library', async () => {
      library.data = { knowledgeScope: KnowledgeMemoryScope.PERSONAL };
      const as = (userId: string) =>
        write(
          {},
          { principal: { actor: world.actor(userId), origin: 'ACTOR' } },
        );

      await expect(as(TEAMMATE)).rejects.toBeInstanceOf(ForbiddenException);
      library.createdById = null;
      await expect(as(AUTHOR)).rejects.toBeInstanceOf(ForbiddenException);
      library.createdById = AUTHOR;
      await as(AUTHOR);

      expect(world.rows('contextEntry')).toHaveLength(1);
    });
  });

  describe('adding what a memory says', () => {
    const remember = (payload: Row = {}) =>
      world.as(ORG, () =>
        world.memories.createMemory(AUTHOR, ORG, {
          content: 'Short hooks win',
          ...payload,
        }),
      );
    const derive = (sourceMemoryId: string, dto = {}) =>
      write(dto, { principal: { origin: 'DERIVED_MEMORY', sourceMemoryId } });

    it('links the entry and its job to the memory and its revision', async () => {
      const memory = await remember();

      await derive(memory.id);

      const source = { sourceSnapshotHash: 'hash of Short hooks win' };
      expect(world.rows('contextEntry')).toMatchObject([
        {
          ...source,
          sourceAgentMemoryId: memory.id,
          sourceAgentMemoryRevisionId: memory.currentRevisionId,
        },
      ]);
      expect(world.rows('contextEmbeddingJob')).toMatchObject([
        { ...source, origin: 'DERIVED_MEMORY', sourceMemoryId: memory.id },
      ]);
    });

    it.each<[string, (memory: Row) => void]>([
      ['says something else by now', (memory) => (memory.content = 'Changed')],
      ['was deleted', (memory) => (memory.isDeleted = true)],
      ['is about a brand', (memory) => (memory.brandId = BRAND)],
      ['has an unknown scope', (memory) => (memory.scope = 'everyone')],
      ['has no author any more', (memory) => (memory.userId = 'user-9')],
    ])('is refused when the memory %s', async (_name, change) => {
      const { id } = await remember();
      change(world.row('agentMemory', id));

      await expect(derive(id)).rejects.toBeInstanceOf(ForbiddenException);

      expectNothingStored();
    });

    it("keeps a colleague's memory out of a private library", async () => {
      const { id } = await remember();
      Object.assign(library, {
        createdById: TEAMMATE,
        data: { knowledgeScope: KnowledgeMemoryScope.PERSONAL },
      });

      await expect(derive(id)).rejects.toBeInstanceOf(ForbiddenException);

      expect(world.rows('contextEntry')).toEqual([]);
    });

    it('replaces the entries of a corrected memory', async () => {
      const { id } = await remember();
      await derive(id, {
        metadata: { source: 'agent', tags: ['old'] },
        relevanceWeight: 0.3,
      });
      await write({ content: 'Unrelated' });
      world.row('agentMemory', id).content = 'Long hooks win';

      const jobs = await inTransaction((tx) =>
        world.writer.replaceMemoryDerivatives(tx, {
          actor: world.actor(),
          content: 'Long hooks win',
          memoryId: id,
          modelIdentifier: 'embedding-model',
          organizationId: ORG,
          tags: ['new'],
        }),
      );

      expect(world.live('contextEntry').map(({ data }) => data)).toEqual([
        expect.objectContaining({ content: 'Unrelated' }),
        {
          content: 'Long hooks win',
          metadata: { source: 'agent', tags: ['new'] },
          relevanceWeight: 0.3,
        },
      ]);
      expect(world.live('contextEntry')[1]).toMatchObject({
        sourceAgentMemoryId: id,
        sourceSnapshotHash: 'hash of Long hooks win',
      });
      expect(
        world.rows('contextEmbeddingJob').map(({ status }) => status),
      ).toEqual(['CANCELLED', 'PENDING', 'PENDING']);
      expect(jobs.map((job) => job.id)).toEqual([
        world.rows('contextEmbeddingJob')[2].id,
      ]);
      expect(library.data).toEqual({ entryCount: 2 });
    });

    it('adds nothing for a corrected memory that was never in a library', async () => {
      const { id } = await remember();

      await expect(
        inTransaction((tx) =>
          world.writer.replaceMemoryDerivatives(tx, {
            actor: world.actor(),
            content: 'Long hooks win',
            memoryId: id,
            modelIdentifier: 'embedding-model',
            organizationId: ORG,
          }),
        ),
      ).resolves.toEqual([]);

      expectNothingStored();
    });
  });

  describe('with an API key', () => {
    let key: Row;
    const viaKey = (): Actor => ({
      ...world.actor(),
      apiKeyId: 'key-1',
      isApiKey: true,
      scopes: ['memory:write'],
    });
    const add = () =>
      write({}, { principal: { actor: viaKey(), origin: 'ACTOR' } });

    beforeEach(() => {
      key = world.seed('apiKey', {
        expiresAt: null,
        id: 'key-1',
        isRevoked: false,
        metadata: null,
        organizationId: ORG,
        scopes: ['memory:write', 'memory:read'],
        userId: AUTHOR,
      });
    });

    it('records the key and what it was allowed to do', async () => {
      await add();

      expect(world.rows('contextEmbeddingJob')).toMatchObject([
        {
          actorApiKeyId: 'key-1',
          actorIsApiKey: true,
          actorScopes: ['memory:write'],
          actorUserId: AUTHOR,
        },
      ]);
    });

    it.each<[string, () => void]>([
      ['was revoked', () => Object.assign(key, { isRevoked: true })],
      ['has expired', () => Object.assign(key, { expiresAt: NOW })],
      ['may no longer write', () => Object.assign(key, { scopes: [] })],
      [
        'belongs to somebody else',
        () => Object.assign(key, { userId: TEAMMATE }),
      ],
      [
        'is for another organization',
        () => Object.assign(key, { organizationId: OTHER_ORG }),
      ],
    ])('is refused when the key %s', async (_name, arrange) => {
      arrange();

      await expect(add()).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        world.as(ORG, () =>
          world.writer.assertCaptureAuthority(
            { actor: viaKey(), origin: 'ACTOR' },
            ORG,
          ),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expectNothingStored();
    });
  });

  describe('adding the chunks of a source', () => {
    const add = (contents: string[]) =>
      inTransaction((tx) =>
        world.writer.writeKnowledgeChunksInTransaction(tx, {
          actor: world.actor(),
          chunks: contents.map((content) => ({
            content,
            metadata: { page: content },
          })),
          contextBaseId: LIBRARY,
          generation: 3,
          manifestId: 'manifest-1',
          modelIdentifier: 'embedding-model',
          organizationId: ORG,
          sourceId: 'source-1',
          versionId: 'version-1',
        }),
      );

    it('gives every chunk its own job, in the order of the chunks', async () => {
      const contents = Array.from({ length: 200 }, (_, index) => `#${index}`);

      const jobs = await add(contents);

      expect(
        jobs.map(({ contentHash, contextEntryId, generation }) => ({
          contentHash,
          content: (world.row('contextEntry', contextEntryId).data as Row)
            .content,
          generation,
        })),
      ).toEqual(
        contents.map((content) => ({
          content,
          contentHash: world.writer.contentHash(content),
          generation: 3,
        })),
      );
      expect(world.rows('contextEntry')[7]).toMatchObject({
        data: { content: '#7', metadata: { page: '#7' }, relevanceWeight: 1 },
        embeddingGeneration: 3,
        embeddingStoredGeneration: 0,
        knowledgeChunkIndex: 7,
        knowledgeEmbeddingManifestId: 'manifest-1',
        knowledgeSourceId: 'source-1',
        knowledgeSourceVersionId: 'version-1',
        organizationId: ORG,
      });
      expect(library.data).toEqual({ entryCount: 200 });
    });

    it('stores nothing without chunks, with a blank one, or for a user who is gone', async () => {
      await expect(add([])).resolves.toEqual([]);
      await expect(add(['kept', ' '])).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      world.row('user', AUTHOR).isDeleted = true;
      await expect(add(['kept'])).rejects.toBeInstanceOf(ForbiddenException);

      expectNothingStored();
    });

    it('queues the jobs one by one and says when the queue is away', async () => {
      const jobs = await add(['a', 'b']);

      await world.writer.enqueueJobs(jobs);
      world.queue.isDown = true;
      await world.writer.enqueueJobs(jobs);

      expect(world.queued.map(({ jobId }) => jobId)).toEqual(
        jobs.map(({ id }) => id),
      );
      expect(world.warnings).toEqual([QUEUE_WARNING, QUEUE_WARNING]);
    });
  });

  describe('embedding what was stored before', () => {
    const backfill = (
      input: Parameters<ContextEmbeddingWriteService['backfill']>[3] = {
        maxEntries: 10,
      },
    ) =>
      world.as(ORG, () =>
        world.writer.backfill(LIBRARY, ORG, world.actor(), input),
      );

    it('works through the library page by page', async () => {
      for (const id of ['c', 'a', 'b']) seedEntry(id);
      seedEntry('done', { embeddingStoredGeneration: 0 });
      seedEntry('elsewhere', { contextBaseId: 'library-2' });

      const first = await backfill({ maxEntries: 2 });

      expect(first.admission).toEqual({
        admitted: 2,
        nextCursor: 'b',
        skipped: 0,
      });
      expect(world.rows('contextEmbeddingJob')).toEqual(
        ['a', 'b'].map((id) =>
          expect.objectContaining({
            actorUserId: AUTHOR,
            admissionOperation: 'HISTORICAL_BACKFILL',
            contentHash: world.writer.contentHash(id),
            contextEntryId: id,
            generation: 1,
          }),
        ),
      );
      expect(world.row('contextEntry', 'a').embeddingGeneration).toBe(1);
      expect(world.queued).toHaveLength(2);

      const second = await backfill({ cursor: 'b', maxEntries: 2 });

      expect(second.admission).toEqual({
        admitted: 1,
        nextCursor: null,
        skipped: 0,
      });
      expect(world.queued).toHaveLength(3);
    });

    it.each<[string, () => void]>([
      [
        'is being embedded already',
        () =>
          world.seed('contextEmbeddingJob', {
            contextEntryId: 'a',
            generation: 9,
            organizationId: ORG,
            status: 'PROCESSING',
          }),
      ],
      ['has a source out of date', () => world.hooks.ineligible.add('a')],
      [
        'has no text',
        () =>
          Object.assign(world.row('contextEntry', 'a'), {
            data: { content: ' ' },
          }),
      ],
      [
        'comes from a memory that is gone',
        () =>
          Object.assign(world.row('contextEntry', 'a'), {
            sourceAgentMemoryId: 'memory-9',
          }),
      ],
      [
        "comes from a colleague's private memory",
        () => {
          world.seed('agentMemory', {
            content: 'a',
            id: 'memory-1',
            organizationId: ORG,
            scope: KnowledgeMemoryScope.PERSONAL,
            userId: TEAMMATE,
          });
          world.row('contextEntry', 'a').sourceAgentMemoryId = 'memory-1';
        },
      ],
      [
        'changes at the same moment',
        () => {
          world.hooks.onQuery = (statement) => {
            if (statement === 'contextEntry.updateMany')
              world.row('contextEntry', 'a').embeddingGeneration = 5;
          };
        },
      ],
    ])('skips an entry that %s', async (_name, arrange) => {
      seedEntry('a');
      arrange();
      const jobs = world.rows('contextEmbeddingJob').length;

      const { admission } = await backfill();

      expect(admission).toEqual({ admitted: 0, nextCursor: null, skipped: 1 });
      expect(world.rows('contextEmbeddingJob')).toHaveLength(jobs);
      expect(world.queued).toEqual([]);
    });

    it('is for admins', async () => {
      seedEntry('a');
      makeUser();

      await expect(backfill()).rejects.toBeInstanceOf(ForbiddenException);

      expect(world.rows('contextEmbeddingJob')).toEqual([]);
    });

    it.each([
      { maxEntries: 0 },
      { maxEntries: 201 },
      { maxEntries: 1.5 },
      { cursor: ' ', maxEntries: 1 },
      { cursor: 'x'.repeat(201), maxEntries: 1 },
    ])('refuses the bounds %o', async (input) => {
      await expect(backfill(input)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('keeps the jobs when the queue is away', async () => {
      seedEntry('a');
      world.queue.isDown = true;

      const { admission } = await backfill();

      expect(admission.admitted).toBe(1);
      expect(world.rows('contextEmbeddingJob')).toHaveLength(1);
      expect(world.warnings).toEqual([QUEUE_WARNING]);
    });
  });
});
