import { randomUUID } from 'node:crypto';
import { ingestInboundSocialMessage } from '@api/collections/social-inbox/services/ingestion/inbound-message-ingestion';
import { HeldByOtherBrandError } from '@api/collections/social-inbox/services/social-inbox.types';
import { SocialInboxQueryService } from '@api/collections/social-inbox/services/social-inbox-query.service';
import {
  SocialConversationType,
  SocialMessageDirection,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { createBrandLimitExtension } from '@libs/prisma/brand-limit.extension';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

/** A disposable, migrated database, never DATABASE_URL. */
const connectionString = process.env.BRAND_DELETE_SAFETY_TEST_DATABASE_URL;

describe.skipIf(!connectionString)('comment ingestion on PostgreSQL', () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const userId = randomUUID();
  const organizationId = randomUUID();
  const brandA = randomUUID();
  const brandB = randomUUID();
  const account = randomUUID();
  const queueCommentTrigger = vi.fn().mockResolvedValue(undefined);
  const emit = vi.fn();
  const inbox = new SocialInboxQueryService(asPrismaService(prisma));
  /** Like production: holds queries to the brands a limited key names. */
  const limited = prisma.$extends(createBrandLimitExtension());
  const limitedInbox = new SocialInboxQueryService(asPrismaService(limited));
  let id: string;
  let thread: string;

  const receive = (
    brandId?: string,
    accountExternalId?: string,
    client: object = prisma,
    externalConversationId = thread,
  ) =>
    ingestInboundSocialMessage(
      {
        accountExternalId,
        body: 'a question',
        brandId,
        conversationType: SocialConversationType.COMMENT,
        createdAt: new Date(),
        externalConversationId,
        externalMessageId: id,
        externalParentId: id,
        organizationId,
        participantExternalId: 'person',
        participantHandle: 'person',
        platform: 'twitter',
        userId,
      },
      {
        hasWorkflowQueue: () => true,
        isByOrganizationAccount: async () => false,
        prisma: asPrismaService(client),
        queueCommentTrigger,
        realtime: { emit },
      },
    );
  const messages = () =>
    prisma.socialMessage.findMany({
      where: { externalMessageId: id, isDeleted: false, organizationId },
    });
  /** What the all-brands inbox shows of this thread. */
  async function listed() {
    const { docs } = await inbox.listConversations(
      { organizationId, userId },
      { allBrands: true, limit: 100 },
    );
    return docs.filter((doc) => doc.externalConversationId === thread);
  }
  async function storeHidden(
    brandId: string,
    direction: SocialMessageDirection,
    credentialId?: string,
  ) {
    const conversation = await prisma.socialConversation.create({
      data: {
        brandId,
        conversationType: SocialConversationType.COMMENT,
        externalConversationId: thread,
        isInboxVisible: false,
        organizationId,
        platform: 'twitter',
      },
    });
    return prisma.socialMessage.create({
      data: {
        body: 'stored first',
        brandId,
        conversationId: conversation.id,
        credentialId,
        direction,
        externalMessageId: id,
        isInboxVisible: false,
        organizationId,
        platform: 'twitter',
      },
    });
  }

  beforeAll(async () => {
    await prisma.user.create({
      data: { handle: `ingest-${userId}`, id: userId },
    });
    await prisma.organization.create({
      data: {
        id: organizationId,
        label: 'Ingestion',
        slug: `i-${organizationId}`,
        userId,
      },
    });
    for (const brandId of [brandA, brandB])
      await prisma.brand.create({
        data: {
          id: brandId,
          label: 'Ingestion',
          organizationId,
          slug: `i-${brandId}`,
          userId,
        },
      });
  });
  beforeEach(() => {
    vi.clearAllMocks();
    id = randomUUID();
    thread = randomUUID();
  });
  afterAll(() => prisma.$disconnect());

  it('receives a comment once when two brands share the account', async () => {
    const received = await Promise.all(
      [brandA, brandB, undefined, brandA, brandB].map((brandId) =>
        receive(brandId, account),
      ),
    );
    await receive(brandB, account);

    const stored = await messages();
    expect(stored).toHaveLength(1);
    expect(new Set(received.map((message) => message.id))).toEqual(
      new Set([stored[0].id]),
    );
    const threads = await listed();
    expect(threads).toHaveLength(1);
    expect(threads[0]).toMatchObject({ inboundSequence: 1, unreadCount: 1 });
    // The workflow claim is per message, so one message is answered once.
    expect(
      new Set(queueCommentTrigger.mock.calls.map(([, message]) => message.id)),
    ).toEqual(new Set([stored[0].id]));
  });

  it('shows a shared account comment only under the brand that received it', async () => {
    await receive(brandA, account);
    await receive(brandB, account);
    const show = async (brandId: string, query: { allBrands?: boolean }) => {
      const scope = { brandId, organizationId, userId };
      const { docs } = await limitedInbox.listConversations(scope, {
        limit: 100,
        ...query,
      });
      const { unreadCount } = await limitedInbox.countUnreadConversations(
        scope,
        query,
      );
      return {
        hasUnread: unreadCount > 0,
        threads: docs.filter((doc) => doc.externalConversationId === thread)
          .length,
      };
    };

    expect(await show(brandA, {})).toEqual({ hasUnread: true, threads: 1 });
    expect(await show(brandB, {})).toMatchObject({ threads: 0 });
    // The all-brands view shows it to a member working in brand B as well.
    expect(await show(brandB, { allBrands: true })).toEqual({
      hasUnread: true,
      threads: 1,
    });
    // Access limited to brand B never does, whichever view it asks for.
    await runWithBrandLimit([brandB], async () => {
      expect(await show(brandB, {})).toMatchObject({ threads: 0 });
      expect(await show(brandB, { allBrands: true })).toMatchObject({
        threads: 0,
      });
    });
  });

  describe('limited to a brand while another one holds the comment', () => {
    const rowsOfLimitedBrand = async () => {
      const query = {
        orderBy: { id: 'asc' as const },
        where: { brandId: brandB, organizationId },
      };
      return {
        messages: await prisma.socialMessage.findMany(query),
        threads: await prisma.socialConversation.findMany(query),
      };
    };
    const receiveLimited = (client: object = limited, inThread = thread) =>
      runWithBrandLimit([brandB], () =>
        receive(brandB, account, client, inThread),
      );
    /** The other brand stores it after the lookup, before the first write. */
    const racing = (otherThread: string) =>
      limited.$extends({
        query: {
          socialConversation: {
            async create({ args, query }) {
              await receive(brandA, account, prisma, otherThread);
              return query(args);
            },
          },
        },
      });

    it.each([
      ['in the same thread', () => thread],
      // Here nothing refuses the thread, only the comment in it.
      ['in a thread of another name', () => randomUUID()],
    ])('leaves nothing behind when it is held %s', async (_case, inThread) => {
      await receive(brandA, account);
      queueCommentTrigger.mockClear();
      emit.mockClear();
      const before = await rowsOfLimitedBrand();

      await expect(receiveLimited(limited, inThread())).rejects.toThrow(
        HeldByOtherBrandError,
      );

      expect(await rowsOfLimitedBrand()).toEqual(before);
      expect(queueCommentTrigger).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
    });

    it('keeps its own hidden thread and observed comment as they were', async () => {
      await receive(brandA, account, prisma, randomUUID());
      await storeHidden(brandB, SocialMessageDirection.OBSERVED);
      const before = await rowsOfLimitedBrand();

      await expect(receiveLimited()).rejects.toThrow(HeldByOtherBrandError);

      expect(await rowsOfLimitedBrand()).toEqual(before);
    });

    it.each([
      ['the same thread', () => thread],
      ['another thread', () => randomUUID()],
    ])('settles a race the other brand wins in %s', async (_case, inThread) => {
      const before = await rowsOfLimitedBrand();

      await expect(receiveLimited(racing(inThread()))).rejects.toThrow(
        HeldByOtherBrandError,
      );

      expect(await rowsOfLimitedBrand()).toEqual(before);
      expect(await messages()).toEqual([
        expect.objectContaining({ brandId: brandA }),
      ]);
    });
  });

  it('reports a refusal that another brand does not explain', async () => {
    await receive(brandA, account);
    const deleted = {
      data: { isDeleted: true },
      where: { brandId: brandA, organizationId },
    };
    await prisma.socialMessage.updateMany(deleted);
    await prisma.socialConversation.updateMany(deleted);

    // No brand limit: the caller would see any live row.
    await expect(receive(brandB, account)).rejects.toMatchObject({
      code: 'P2002',
    });
    // Its own deleted comment is refused by the key of the brand.
    await expect(
      runWithBrandLimit([brandA], () => receive(brandA, account, limited)),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it("receives another brand's reply as a comment of its own", async () => {
    const sent = await storeHidden(brandA, SocialMessageDirection.OUTBOUND);
    const received = await receive(brandB, account);

    expect(received).toMatchObject({ brandId: brandB, direction: 'inbound' });
    expect(received.id).not.toBe(sent.id);
    expect(await listed()).toHaveLength(1);
    // The brand that wrote it still gets its own row back.
    expect((await receive(brandA)).id).toBe(sent.id);
  });

  it('does not receive a reply the shared account wrote for another brand', async () => {
    const credential = await prisma.credential.create({
      data: {
        brandId: brandA,
        externalId: account,
        organizationId,
        platform: 'TWITTER',
        userId,
      },
    });
    const sent = await storeHidden(
      brandA,
      SocialMessageDirection.OUTBOUND,
      credential.id,
    );

    expect((await receive(brandB, account)).id).toBe(sent.id);
    expect(await messages()).toHaveLength(1);
    expect(await listed()).toEqual([]);
    expect(queueCommentTrigger).not.toHaveBeenCalled();
  });

  it('counts an observed comment once when it reaches the brand', async () => {
    const observed = await storeHidden(brandA, SocialMessageDirection.OBSERVED);
    // It is in the feed of a followed source, and must stay there.
    const collected = { sourceIds: ['followed-source'] };
    await prisma.socialMessage.update({
      data: { metadata: { collected } },
      where: { id: observed.id },
    });
    await Promise.all([receive(brandA), receive(brandA), receive(brandA)]);

    expect(await messages()).toEqual([
      expect.objectContaining({
        direction: 'inbound',
        id: observed.id,
        isInboxVisible: true,
        metadata: expect.objectContaining({ collected }),
      }),
    ]);
    const threads = await listed();
    expect(threads).toHaveLength(1);
    expect(threads[0]).toMatchObject({
      inboundSequence: 1,
      participantHandle: 'person',
      unreadCount: 1,
    });
  });

  it('receives a comment once when two brands had each observed it', async () => {
    for (let round = 0; round < 5; round++) {
      id = randomUUID();
      thread = randomUUID();
      await storeHidden(brandA, SocialMessageDirection.OBSERVED);
      await storeHidden(brandB, SocialMessageDirection.OBSERVED);
      const received = await Promise.all([
        receive(brandA, account),
        receive(brandB, account),
      ]);

      const inbound = (await messages()).filter(
        (message) => message.direction === SocialMessageDirection.INBOUND,
      );
      expect(inbound).toHaveLength(1);
      expect(received.map((message) => message.id)).toEqual([
        inbound[0].id,
        inbound[0].id,
      ]);
      const threads = await listed();
      expect(threads).toHaveLength(1);
      expect(threads[0]).toMatchObject({ inboundSequence: 1, unreadCount: 1 });
    }
  });

  it('finds a comment stored before rows named a brand', async () => {
    const legacy = await receive();
    expect((await receive(brandA)).id).toBe(legacy.id);
    expect(await messages()).toHaveLength(1);
  });
});
