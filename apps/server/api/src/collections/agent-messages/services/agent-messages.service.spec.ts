import {
  type AddMessageDto,
  AgentMessagesService,
} from '@api/collections/agent-messages/services/agent-messages.service';
import { encodeAgentMessageCursor } from '@api/collections/agent-messages/utils/agent-message-cursor.util';
import { AgentArtifactReferenceService } from '@api/index';
import { guardTenant } from '@api/shared/testing/guard-tenant';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { AgentMessageRole, IngredientStatus } from '@genfeedai/contracts';
import { WorkflowExecutionStatus } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { getFullBrandLimit } from '@libs/prisma/brand-limit.context';
import { planBrandLimit } from '@libs/prisma/brand-limit.extension';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { HttpStatus } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const ORG = 'org-1';
const OTHER_ORG = 'org-2';
const BRAND = 'brand-1';
const OTHER_BRAND = 'brand-2';
const AUTHOR = 'user-1';
const THREAD = 'thread-1';
const ID_IN_USE = 'Agent message id is already in use';

/** A time within one day; a later number is a later moment. */
const at = (minute: number): Date => new Date(Date.UTC(2026, 5, 1, 0, minute));

/**
 * One organization with two brands and a thread. The messages and the links to
 * posts and media are the real services on in-memory tables, behind the tenant
 * guard and the brand limit of the hosted product.
 */
function createWorld() {
  const failures = new Map<string, Error>();
  /** The queries that have to be part of a transaction. */
  const transactional = new Set<string>();
  const tables = createInMemoryTables({
    defaults: {
      agentMessage: {
        artifactReferenceEligibleReadCount: 0,
        artifactReferences: [],
        artifactVersionPinIds: [],
        isLegacyArtifactReferenceEligible: false,
        legacyArtifactReferenceReadCount: 0,
      },
    },
    relations: {
      ingredient: {
        metadata: { from: 'metadataId', table: 'metadata', to: 'id' },
        prompt: { from: 'promptId', table: 'prompt', to: 'id' },
        sources: {
          from: 'id',
          isMany: true,
          table: 'ingredientSource',
          to: 'targetId',
        },
      },
      post: {
        children: { from: 'id', isMany: true, table: 'post', to: 'parentId' },
        ingredientLinks: {
          from: 'id',
          isMany: true,
          table: 'postIngredient',
          to: 'postId',
        },
      },
      postIngredient: {
        ingredient: { from: 'ingredientId', table: 'ingredient', to: 'id' },
      },
    },
    unique: { agentMessage: ['id'] },
  });
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      onQuery: (statement, args, isInTransaction) => {
        guardTenant(statement, args);
        if (transactional.has(statement) && !isInTransaction)
          throw new Error(`${statement} outside a transaction`);
        const failure = failures.get(statement);
        if (failure) throw failure;
        const limit = getFullBrandLimit();
        if (!limit) return;
        const [table, operation] = statement.split('.');
        const model = table.charAt(0).toUpperCase() + table.slice(1);
        Object.assign(args, planBrandLimit(model, operation, args, limit).args);
      },
    }) as object,
  );
  const logger = createMockLogger();
  const service = new AgentMessagesService(
    prisma,
    logger,
    new AgentArtifactReferenceService(prisma, logger),
  );
  const as = <T>(organizationId: string, work: () => Promise<T>): Promise<T> =>
    runWithTenantContext({ organizationId }, work);
  const inOrg = <T>(work: () => Promise<T>): Promise<T> => as(ORG, work);

  for (const [id, organizationId, brandId] of [
    ['post-1', ORG, BRAND],
    ['post-2', ORG, BRAND],
    ['post-of-brand-2', ORG, OTHER_BRAND],
    ['post-of-org-2', OTHER_ORG, 'brand-of-org-2'],
  ])
    tables.insert('post', { brandId, id, organizationId, platform: 'twitter' });
  for (const [id, organizationId, brandId] of [
    ['image-1', ORG, BRAND],
    ['image-of-brand-2', ORG, OTHER_BRAND],
    ['image-without-brand', ORG, null],
    ['image-of-org-2', OTHER_ORG, 'brand-of-org-2'],
  ])
    tables.insert('ingredient', {
      brandId,
      id,
      organizationId,
      status: IngredientStatus.GENERATED,
    });
  tables.insert('contentVersionPin', {
    brandId: BRAND,
    contentDigest: 'digest',
    createdByUserId: AUTHOR,
    id: 'pin-1',
    idempotencyKey: 'key-1',
    organizationId: ORG,
    provenance: {},
    recordId: 'post-2',
    recordKind: 'post',
  });

  return {
    add: (message: Partial<AddMessageDto> = {}) =>
      inOrg(() =>
        service.addMessage({
          brandId: BRAND,
          content: 'Hello',
          organizationId: ORG,
          role: AgentMessageRole.ASSISTANT,
          room: THREAD,
          userId: AUTHOR,
          ...message,
        }),
      ),
    as,
    failures,
    inOrg,
    messages: (threadId: string = THREAD): Row[] =>
      tables.table('agentMessage').filter((row) => row.threadId === threadId),
    prisma,
    row: (name: string, id: string): Row => {
      const found = tables.table(name).find((row) => row.id === id);
      if (!found) throw new Error(`No ${name} ${id}`);
      return found;
    },
    seed: (name: string, columns: Row): Row => tables.insert(name, columns),
    /** A stored message of the thread. */
    seedMessage: (id: string, columns: Row = {}): Row =>
      tables.insert('agentMessage', {
        brandId: BRAND,
        content: id,
        id,
        organizationId: ORG,
        role: AgentMessageRole.USER,
        threadId: THREAD,
        userId: AUTHOR,
        ...columns,
      }),
    service,
    transactional,
  };
}

const postReference = (recordId: string, brandId: string = BRAND) => ({
  brandId,
  kind: 'post' as const,
  organizationId: ORG,
  recordId,
  serializer: 'post' as const,
});
const imageReference = (recordId: string) => ({
  ...postReference(recordId),
  kind: 'ingredient' as const,
  serializer: 'ingredient' as const,
});
const ids = (rows: ReadonlyArray<{ id?: unknown }>) => rows.map(({ id }) => id);

describe('AgentMessagesService', () => {
  let world: ReturnType<typeof createWorld>;

  beforeEach(() => {
    world = createWorld();
  });

  /** Adds what every read of the thread has to leave out. */
  const seedOutsiders = () => {
    world.seedMessage('m-deleted', { createdAt: at(50), isDeleted: true });
    world.seedMessage('m-elsewhere', {
      createdAt: at(51),
      threadId: 'thread-2',
    });
  };
  const seedForeign = () =>
    world.seedMessage('m-foreign', {
      createdAt: at(52),
      organizationId: OTHER_ORG,
    });
  /** One message without a brand and one of each brand, oldest first. */
  const seedBrands = () => {
    world.seedMessage('m-1', { brandId: null, createdAt: at(1) });
    world.seedMessage('m-2', { createdAt: at(2) });
    world.seedMessage('m-3', { brandId: OTHER_BRAND, createdAt: at(3) });
  };

  describe('adding a message', () => {
    it('stores the message in its thread and returns it', async () => {
      const toolCalls = [{ status: 'completed', toolName: 'generate' }];
      const saved = await world.add({
        metadata: { runId: 'run-1' },
        toolCalls,
      });

      expect(world.messages()).toEqual([saved]);
      expect(saved).toMatchObject({
        artifactReferences: [],
        artifactVersionPinIds: [],
        brandId: BRAND,
        content: 'Hello',
        isDeleted: false,
        isLegacyArtifactReferenceEligible: false,
        metadata: { runId: 'run-1' },
        organizationId: ORG,
        role: AgentMessageRole.ASSISTANT,
        threadId: THREAD,
        toolCalls,
        userId: AUTHOR,
      });
      expect(saved).not.toHaveProperty('room');
    });

    it('links the posts and pinned versions it names, once each, in its own organization and brand', async () => {
      await world.add({
        artifactReferences: [postReference('post-1')],
        metadata: {
          artifactReferences: [
            {
              brandId: 'foreign-brand',
              kind: 'post',
              organizationId: OTHER_ORG,
              recordId: 'post-1',
              serializer: 'asset',
            },
          ],
          artifactVersionPinIds: ['pin-1'],
        },
      });

      expect(world.messages()).toMatchObject([
        {
          artifactReferences: [
            postReference('post-1'),
            postReference('post-2'),
          ],
          artifactVersionPinIds: ['pin-1'],
        },
      ]);
    });

    it.each([
      ['another organization', 'post-of-org-2'],
      ['another brand', 'post-of-brand-2'],
    ])(
      'stores nothing when it links a post of %s',
      async (_whose, recordId) => {
        await expect(
          world.add({ artifactReferences: [postReference(recordId)] }),
        ).rejects.toThrow();
        expect(world.messages()).toEqual([]);
      },
    );

    it('links the media its cards show, and leaves out what is not of its brand', async () => {
      const ingredients = ['image-of-brand-2', 'image-of-org-2', 'image-gone'];
      await world.add({
        artifactReferences: [imageReference('image-1')],
        metadata: {
          uiActions: [
            {
              contentId: 'image-1',
              id: 'card',
              ingredients: ingredients.map((id) => ({ id })),
            },
          ],
        },
      });
      expect(world.messages()[0].artifactReferences).toEqual([
        imageReference('image-1'),
      ]);
    });

    it('links media of any brand in a message without one', async () => {
      await world.add({
        brandId: undefined,
        metadata: { uiActions: [{ contentId: 'image-of-brand-2' }] },
      });
      expect(world.messages()[0].artifactReferences).toEqual([
        { ...imageReference('image-of-brand-2'), brandId: OTHER_BRAND },
      ]);
    });
  });

  describe('adding a message with a chosen id', () => {
    it('stores it once when it is delivered twice', async () => {
      const [first, second] = await Promise.all([
        world.add({ id: 'execution-1' }),
        world.add({ content: 'Again', id: 'execution-1' }),
      ]);
      expect(first).toMatchObject({ content: 'Hello', id: 'execution-1' });
      expect(second).toEqual(first);
      expect(world.messages()).toHaveLength(1);
    });

    it.each([
      ['a deleted message', { isDeleted: true }],
      ['another organization', { organizationId: OTHER_ORG }],
    ])('refuses the id of %s', async (_whose, columns) => {
      world.seedMessage('execution-1', columns);
      await expect(world.add({ id: 'execution-1' })).rejects.toThrow(ID_IN_USE);
      expect(world.messages()).toHaveLength(1);
    });
  });

  describe('adding the reply of a run', () => {
    const seedRun = (columns: Row = {}) =>
      world.seed('workflowExecution', {
        id: 'run-1',
        organizationId: ORG,
        status: WorkflowExecutionStatus.RUNNING,
        updatedAt: at(0),
        ...columns,
      });
    const reply = () => world.add({ activeRunId: 'run-1' });

    it.each([WorkflowExecutionStatus.PENDING, WorkflowExecutionStatus.RUNNING])(
      'stores the reply of a %s run and records its activity',
      async (status) => {
        const run = seedRun({ status });
        // Stop waits for the row of the run until the reply is stored.
        world.transactional.add('agentMessage.create');
        const saved = await reply();
        expect(world.messages()).toEqual([saved]);
        expect(saved).not.toHaveProperty('activeRunId');
        expect(run.status).toBe(status);
        expect(run.updatedAt).not.toEqual(at(0));
      },
    );

    it.each<[string, Row]>([
      ['was stopped', { status: WorkflowExecutionStatus.CANCELLED }],
      ['is over', { status: WorkflowExecutionStatus.COMPLETED }],
      ['was deleted', { isDeleted: true }],
      ['belongs to another organization', { organizationId: OTHER_ORG }],
    ])('stores no reply when the run %s', async (_why, columns) => {
      seedRun(columns);
      await expect(reply()).rejects.toThrow('Agent run cancelled');
      expect(world.messages()).toEqual([]);
    });

    it('records no activity when the reply cannot be stored', async () => {
      const run = seedRun();
      world.failures.set('agentMessage.create', new Error('Database is away'));
      await expect(reply()).rejects.toThrow('Database is away');
      expect(run.updatedAt).toEqual(at(0));
    });
  });

  describe('writing a reply with its settlement', () => {
    const REPLY: AddMessageDto = {
      activeRunId: 'run-1',
      brandId: BRAND,
      content: 'Final answer',
      metadata: { creditsRemaining: 100, runId: 'run-1' },
      organizationId: ORG,
      role: AgentMessageRole.ASSISTANT,
      room: THREAD,
      userId: AUTHOR,
    };
    const settle = async (reply: AddMessageDto = REPLY, balance = 91.25) => {
      const write = await world.inOrg(() =>
        world.service.prepareReplyWrite(reply, 'reservation-1'),
      );
      await world.inOrg(() =>
        world.prisma.$transaction((tx) => write(tx, balance)),
      );
    };

    it('stores the reply under the reservation with the balance that is left', async () => {
      await settle();
      expect(world.messages()).toMatchObject([
        {
          content: 'Final answer',
          id: 'reservation-1',
          metadata: { creditsRemaining: 91.25, runId: 'run-1' },
          organizationId: ORG,
        },
      ]);
      expect(world.messages()[0]).not.toHaveProperty('activeRunId');
    });

    it('writes nothing before the settlement, nor when it links a post it may not', async () => {
      await world.inOrg(() =>
        world.service.prepareReplyWrite(REPLY, 'reservation-1'),
      );
      await expect(
        settle({
          ...REPLY,
          artifactReferences: [postReference('post-of-org-2')],
        }),
      ).rejects.toThrow();
      expect(world.messages()).toEqual([]);
    });

    it('leaves out the draft the run replaced before it answered', async () => {
      world.row('post', 'post-1').isDeleted = true;
      await settle({
        ...REPLY,
        metadata: {
          ...REPLY.metadata,
          artifactReferences: [
            postReference('post-1'),
            postReference('post-2'),
          ],
        },
      });
      expect(world.messages()).toMatchObject([
        {
          artifactReferences: [{ recordId: 'post-2' }],
          content: 'Final answer',
          metadata: { artifactReferences: [{ recordId: 'post-2' }] },
        },
      ]);
    });

    it.each([
      ['another organization', 'post-of-org-2'],
      ['another brand', 'post-of-brand-2'],
    ])('still refuses a deleted post of %s', async (_whose, postId) => {
      world.row('post', postId).isDeleted = true;
      await expect(
        settle({ ...REPLY, artifactReferences: [postReference(postId)] }),
      ).rejects.toThrow();
      expect(world.messages()).toEqual([]);
    });

    it('keeps the first reply when the round is delivered again', async () => {
      await settle();
      await settle({ ...REPLY, content: 'Second answer' }, 80);
      expect(world.messages()).toMatchObject([
        { content: 'Final answer', metadata: { creditsRemaining: 91.25 } },
      ]);
    });

    it.each<[string, Row]>([
      ['another thread', { threadId: 'thread-2' }],
      ['another role', { role: AgentMessageRole.USER }],
      ['another organization', { organizationId: OTHER_ORG }],
      ['a deleted message', { isDeleted: true }],
    ])('refuses a reservation id used by %s', async (_whose, columns) => {
      world.seedMessage('reservation-1', {
        role: AgentMessageRole.ASSISTANT,
        ...columns,
      });
      await expect(settle()).rejects.toThrow(ID_IN_USE);
    });
  });

  describe('opening what a message links to', () => {
    const open = (
      reach?: Parameters<
        AgentMessagesService['resolveMessageArtifactReferences']
      >[4],
      { organizationId = ORG, threadId = THREAD } = {},
    ) =>
      world.as(organizationId, async () => {
        const found = await world.service.resolveMessageArtifactReferences(
          threadId,
          'm-1',
          organizationId,
          { client: 'web', deployment: 'server' },
          reach,
        );
        return found.map(({ reference }) => reference.recordId);
      });
    const seedLinked = (columns: Row = {}) =>
      world.seedMessage('m-1', {
        artifactReferences: [postReference('post-1')],
        ...columns,
      });

    it('returns the linked posts to a reader of every brand', async () => {
      seedLinked();
      expect(await open()).toEqual(['post-1']);
    });

    it.each<[string, Row, Parameters<typeof open>]>([
      ['is in another thread', {}, [{}, { threadId: 'thread-2' }]],
      ['is of another organization', {}, [{}, { organizationId: OTHER_ORG }]],
      ['was deleted', { isDeleted: true }, []],
      [
        'is of a brand the reader may not read',
        {},
        [{ historyBrandIds: [OTHER_BRAND] }],
      ],
    ])('finds no message that %s', async (_why, columns, request) => {
      seedLinked(columns);
      await expect(open(...request)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
      });
    });

    it('shows only the content of the brands the reader sees now', async () => {
      seedLinked({
        artifactReferences: [
          postReference('post-1'),
          postReference('post-of-brand-2', OTHER_BRAND),
          { ...imageReference('image-without-brand'), brandId: undefined },
        ],
        brandId: null,
      });
      const contentOf = (...brandIds: string[]) =>
        open({ contentLimit: { brandIds }, historyBrandIds: brandIds });
      expect(await contentOf(BRAND)).toEqual(['post-1', 'image-without-brand']);
      expect(await contentOf(OTHER_BRAND)).toEqual([
        'post-of-brand-2',
        'image-without-brand',
      ]);
      expect(await contentOf()).toEqual([]);
    });

    it('refuses a link to a record outside the brand of the message', async () => {
      seedLinked({
        artifactReferences: [postReference('post-of-brand-2', OTHER_BRAND)],
      });
      await expect(open()).rejects.toMatchObject({
        status: HttpStatus.FORBIDDEN,
      });
    });
  });

  describe('reading a thread page by page', () => {
    type PageOptions = Parameters<AgentMessagesService['getMessagesPage']>[2];
    const page = (options?: PageOptions) =>
      world.inOrg(() => world.service.getMessagesPage(THREAD, ORG, options));
    const byRoom = async (options?: PageOptions) =>
      ids(
        await world.inOrg(() =>
          world.service.getMessagesByRoom(THREAD, ORG, options),
        ),
      );
    const seedMany = (count: number) => {
      for (let index = 1; index <= count; index += 1)
        world.seedMessage(`m-${String(index).padStart(3, '0')}`, {
          createdAt: at(index),
        });
    };

    it('walks from the newest to the oldest message without losing or repeating one', async () => {
      // Three messages of the same moment, split over two pages.
      world.seedMessage('m-1', { createdAt: at(1) });
      for (const id of ['m-2b', 'm-2c', 'm-2a'])
        world.seedMessage(id, { createdAt: at(2) });
      world.seedMessage('m-3', { createdAt: at(3) });
      seedOutsiders();
      seedForeign();

      const first = await page({ limit: 2 });
      expect(ids(first.docs)).toEqual(['m-3', 'm-2c']);
      expect(first.hasMore).toBe(true);
      expect(first.nextCursor).toBe(
        encodeAgentMessageCursor({
          createdAt: at(2).toISOString(),
          id: 'm-2c',
        }),
      );

      world.seedMessage('m-4', { createdAt: at(4) });
      const second = await page({
        cursor: first.nextCursor ?? undefined,
        limit: 2,
        page: 3,
      });
      expect(ids(second.docs)).toEqual(['m-2b', 'm-2a']);
      const third = await page({
        cursor: second.nextCursor ?? undefined,
        limit: 2,
      });
      expect(ids(third.docs)).toEqual(['m-1']);
      expect(third).toMatchObject({ hasMore: false, nextCursor: null });
    });

    it('says there is no more when the last page is full', async () => {
      seedMany(2);
      expect(await page({ limit: 2 })).toMatchObject({
        docs: [{ id: 'm-002' }, { id: 'm-001' }],
        hasMore: false,
        nextCursor: null,
      });
    });

    it('returns 50 messages unless asked, and never more than 100', async () => {
      seedMany(120);
      const lengths = await Promise.all(
        [undefined, 0, -5, Number.NaN, 2.9, 999].map(
          async (limit) => (await byRoom({ limit })).length,
        ),
      );
      expect(lengths).toEqual([50, 50, 50, 50, 2, 100]);
      expect((await page({ limit: 999 })).docs).toHaveLength(100);
    });

    it('still turns to a numbered page', async () => {
      seedMany(5);
      expect(await byRoom({ limit: 2, page: 2 })).toEqual(['m-003', 'm-002']);
      expect(await byRoom({ limit: 2, page: 0 })).toEqual(['m-005', 'm-004']);
    });

    it('shows messages without a brand and those of the brands the reader sees', async () => {
      seedBrands();
      expect(await byRoom()).toEqual(['m-3', 'm-2', 'm-1']);
      expect(await byRoom({ brandIds: [BRAND] })).toEqual(['m-2', 'm-1']);
      expect(await byRoom({ brandIds: [] })).toEqual(['m-1']);
      const { docs, nextCursor } = await page({ brandIds: [BRAND], limit: 1 });
      expect(ids(docs)).toEqual(['m-2']);
      expect(
        await byRoom({ brandIds: [BRAND], cursor: nextCursor ?? undefined }),
      ).toEqual(['m-1']);
    });

    it('refuses a cursor it cannot read', async () => {
      seedMany(1);
      await expect(byRoom({ cursor: 'not-a-cursor' })).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
      });
    });
  });

  // An agent's turn runs in the background, without a signed-in organization.
  describe('reading the latest messages for the model', () => {
    const recent = (
      ...rest: [limit?: number, organizationId?: string, brandIds?: string[]]
    ) => world.service.getRecentMessages(THREAD, ...rest);

    it('returns the last ones in the order they were written, without tool calls', async () => {
      world.seedMessage('m-1', { createdAt: at(1) });
      world.seedMessage('m-2b', {
        createdAt: at(2),
        metadata: { runId: 'run-1' },
        toolCalls: [{ toolName: 'generate' }],
      });
      world.seedMessage('m-2a', { createdAt: at(2) });
      seedOutsiders();
      seedForeign();

      const messages = await recent(2, ORG);
      expect(ids(messages)).toEqual(['m-2a', 'm-2b']);
      expect(messages[1]).toEqual({
        brandId: BRAND,
        content: 'm-2b',
        createdAt: at(2),
        id: 'm-2b',
        metadata: { runId: 'run-1' },
        organizationId: ORG,
        role: AgentMessageRole.USER,
        threadId: THREAD,
        userId: AUTHOR,
      });
    });

    it('returns 20 messages unless asked, and never more than 100', async () => {
      for (let index = 0; index < 110; index += 1)
        world.seedMessage(`m-${index}`, { createdAt: at(index) });
      expect(await recent(undefined, ORG)).toHaveLength(20);
      expect(await recent(500, ORG)).toHaveLength(100);
    });

    it.each([ORG, undefined])(
      'keeps to the brands the reader sees (organization %s)',
      async (organizationId) => {
        seedBrands();
        seedOutsiders();
        const seen = async (brandIds?: string[]) =>
          ids(await recent(20, organizationId, brandIds));
        expect(await seen()).toEqual(['m-1', 'm-2', 'm-3']);
        expect(await seen([OTHER_BRAND])).toEqual(['m-1', 'm-3']);
      },
    );
  });

  describe('reading and counting for a summary', () => {
    const seedLine = () => {
      for (const id of ['m-3', 'm-1', 'm-4', 'm-2']) world.seedMessage(id);
      seedOutsiders();
    };

    it('reads and counts the whole thread, in order', async () => {
      seedLine();
      expect(ids(await world.service.getAllMessages(THREAD))).toEqual([
        'm-1',
        'm-2',
        'm-3',
        'm-4',
      ]);
      expect(await world.service.countMessages(THREAD)).toBe(4);
      expect(
        await world.service.countMessages(THREAD, {
          excludeMessageId: 'm-2',
        }),
      ).toBe(3);
    });

    it('reads and counts what came after the last summary', async () => {
      seedLine();
      const { service } = world;
      expect(ids(await service.getAllMessagesAfter(THREAD, 'm-1'))).toEqual([
        'm-2',
        'm-3',
        'm-4',
      ]);
      expect(await service.countMessagesAfter(THREAD, 'm-1')).toBe(3);
      // The newest ones, not the first after the summary.
      expect(ids(await service.getMessagesAfter(THREAD, 'm-1', 2))).toEqual([
        'm-3',
        'm-4',
      ]);
    });

    it('reads no more than a bounded number at once', async () => {
      for (let index = 0; index < 510; index += 1)
        world.seedMessage(`m-${index}`);
      const { service } = world;
      const all = (limit?: number) => service.getAllMessages(THREAD, { limit });
      const after = (limit?: number) =>
        service.getAllMessagesAfter(THREAD, 'm-', { limit });
      for (const read of [all, after]) {
        expect(await read()).toHaveLength(500);
        expect(await read(9_999)).toHaveLength(500);
        expect(await read(3)).toHaveLength(3);
      }
      const latest = (limit?: number) =>
        service.getMessagesAfter(THREAD, 'm-', limit);
      expect(await latest()).toHaveLength(5);
      expect(await latest(9_999)).toHaveLength(100);
    });
  });

  describe('branching a thread', () => {
    const copy = (
      cutoff?: Parameters<AgentMessagesService['copyMessages']>[3],
    ) =>
      world.inOrg(() =>
        world.service.copyMessages(THREAD, 'branch', ORG, cutoff),
      );
    const copied = () => world.messages('branch');
    const copiedContent = () =>
      copied()
        .map(({ content }) => content)
        .sort();
    const turn = (turnId: string) => ({
      metadata: { externalRuntime: { turnId } },
      role: AgentMessageRole.ASSISTANT,
    });
    const findCutoff = (turnId: string) =>
      world.inOrg(() => world.service.findBranchCutoff(THREAD, ORG, turnId));

    it('copies a message as it is and leaves the original alone', async () => {
      const columns = {
        artifactReferences: [postReference('post-1')],
        artifactVersionPinIds: ['pin-1'],
        content: 'Made two posts',
        metadata: { runId: 'run-1' },
        role: AgentMessageRole.ASSISTANT,
        toolCalls: [{ result: { imageId: 'image-1' }, toolName: 'generate' }],
      };
      const original = structuredClone(world.seedMessage('m-1', columns));
      await copy();

      expect(world.messages()).toEqual([original]);
      expect(copied()).toMatchObject([
        {
          ...columns,
          artifactReferences: [
            postReference('post-1'),
            postReference('post-2'),
          ],
          brandId: BRAND,
          isDeleted: false,
          isLegacyArtifactReferenceEligible: false,
          organizationId: ORG,
          userId: AUTHOR,
        },
      ]);
      expect(copied()[0].id).not.toBe('m-1');
    });

    it('keeps the messages in their order and at their time', async () => {
      const linked = { artifactReferences: [postReference('post-1')] };
      world.seedMessage('m-1', { createdAt: at(1), ...linked });
      world.seedMessage('m-2', { createdAt: at(2) });
      // Two of the same moment: the second one has nothing to look up.
      world.seedMessage('m-3', { createdAt: at(3), ...linked });
      world.seedMessage('m-4', { createdAt: at(3) });
      await copy();

      const branch = await world.inOrg(() =>
        world.service.getMessagesByRoom('branch', ORG),
      );
      expect(
        branch.map(({ content, createdAt }) => [content, createdAt]),
      ).toEqual([
        ['m-4', at(3)],
        ['m-3', at(3)],
        ['m-2', at(2)],
        ['m-1', at(1)],
      ]);
    });

    it('leaves out only the links that no longer work', async () => {
      world.row('post', 'post-1').isDeleted = true;
      world.row('ingredient', 'image-1').status = IngredientStatus.FAILED;
      world.seedMessage('m-1', {
        artifactReferences: [
          postReference('post-1'),
          imageReference('image-1'),
          postReference('post-2'),
        ],
        artifactVersionPinIds: ['pin-gone', 'pin-1'],
      });
      await copy();
      expect(copied()).toMatchObject([
        {
          artifactReferences: [postReference('post-2')],
          artifactVersionPinIds: ['pin-1'],
          content: 'm-1',
        },
      ]);
    });

    it('stops when a link cannot be looked up', async () => {
      world.seedMessage('m-1', {
        artifactReferences: [postReference('post-1')],
      });
      world.failures.set('post.findFirst', new Error('Database is away'));
      await expect(copy()).rejects.toThrow('Database is away');
      expect(copied()).toEqual([]);
    });

    it('links the media of an old message that only had cards', async () => {
      world.seedMessage('m-1', {
        isLegacyArtifactReferenceEligible: true,
        metadata: { uiActions: [{ contentId: 'image-1' }] },
      });
      await copy();
      expect(copied()).toMatchObject([
        {
          artifactReferences: [imageReference('image-1')],
          isLegacyArtifactReferenceEligible: false,
        },
      ]);
    });

    it('leaves out deleted messages, other threads and other organizations', async () => {
      world.seedMessage('m-1', { brandId: null });
      world.seedMessage('m-2', { brandId: OTHER_BRAND });
      seedOutsiders();
      seedForeign();
      await copy();
      expect(copiedContent()).toEqual(['m-1', 'm-2']);
    });

    it.each([500, 1001])(
      'copies all of a thread of %s messages once',
      async (count) => {
        const contents = Array.from({ length: count }, (_, index) =>
          String(index).padStart(4, '0'),
        );
        for (const content of contents)
          world.seedMessage(`m-${content}`, {
            content,
            createdAt: at(Math.floor(Number(content) / 3)),
          });
        await copy();
        expect(copiedContent()).toEqual(contents);
      },
    );

    it('stops at the reply the branch starts from', async () => {
      world.seedMessage('m-9', { createdAt: at(1) });
      world.seedMessage('m-2', { createdAt: at(2), ...turn('turn-1') });
      world.seedMessage('m-1', { createdAt: at(2) });
      world.seedMessage('m-3', { createdAt: at(2) });
      world.seedMessage('m-0', { createdAt: at(3), ...turn('turn-2') });

      const cutoff = await findCutoff('turn-1');
      expect(cutoff).toEqual({ createdAt: at(2), id: 'm-2' });
      await copy(cutoff);
      expect(copiedContent()).toEqual(['m-1', 'm-2', 'm-9']);
    });

    it.each<[string, Row]>([
      ['of another turn', turn('turn-2')],
      ['by the person', { ...turn('turn-1'), role: AgentMessageRole.USER }],
      ['that was deleted', { ...turn('turn-1'), isDeleted: true }],
      ['in another thread', { ...turn('turn-1'), threadId: 'thread-2' }],
      [
        'of another organization',
        { ...turn('turn-1'), organizationId: OTHER_ORG },
      ],
    ])('does not start from a message %s', async (_which, columns) => {
      world.seedMessage('m-1', columns);
      await expect(findCutoff('turn-1')).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
      });
    });
  });
});
