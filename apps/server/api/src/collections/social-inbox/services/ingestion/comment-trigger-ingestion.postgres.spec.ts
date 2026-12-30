import { randomUUID } from 'node:crypto';
import { SocialInboxIngestionService } from '@api/collections/social-inbox/services/social-inbox-ingestion.service';
import type { TriggerEvent } from '@api/collections/workflows/services/workflow-executor.types';
import type { TwitterInboxTweet } from '@api/services/integrations/twitter/services/twitter-inbox.service';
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

describe.skipIf(!connectionString)('comment triggers on PostgreSQL', () => {
  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  /** Like production: holds queries to the brands a limited key names. */
  const prisma = asPrismaService(client.$extends(createBrandLimitExtension()));
  const userId = randomUUID();
  const organizationId = randomUUID();
  const brandA = randomUUID();
  const brandB = randomUUID();
  /** Every comment workflow of the organization starts from this queue. */
  let started: TriggerEvent[];
  /** X lists the newest first and only what follows `sinceId`. */
  let mentions: TwitterInboxTweet[];
  let clock = Date.now() - 60 * 60 * 1000;
  const service = new SocialInboxIngestionService(
    prisma,
    {} as never,
    {} as never,
    {
      listMentions: async (
        _organizationId: string,
        _brandId: string,
        { sinceId }: { sinceId?: string },
      ) => {
        const known = mentions.findIndex((tweet) => tweet.tweetId === sinceId);
        return known < 0 ? mentions : mentions.slice(0, known);
      },
    } as never,
    {} as never,
    { emit: vi.fn() } as never,
    {
      get: () => ({
        queueTriggerEvent: async (event: TriggerEvent) => {
          started.push(event);
          return 'job';
        },
      }),
    } as never,
    {} as never,
    {} as never,
  );

  /** Someone mentions a brand, later than everyone before. */
  function mention(author: { externalId?: string; handle?: string }): string {
    const tweetId = randomUUID();
    clock += 1000;
    mentions.unshift({
      authorId: author.externalId,
      authorUsername: author.handle,
      conversationId: tweetId,
      createdAt: new Date(clock),
      inReplyToId: null,
      text: 'a comment',
      tweetId,
    });
    return tweetId;
  }

  const sync = (brandId: string) =>
    service.ingestXComments({ brandId, organizationId, userId });

  const stored = (externalMessageId: string) =>
    client.socialMessage.findFirst({
      include: { conversation: true },
      where: { externalMessageId, organizationId },
    });

  function connect(
    brandId: string,
    account: { externalHandle?: string; externalId: string } & Partial<{
      isConnected: boolean;
      isDeleted: boolean;
      organizationId: string;
      platform: 'TWITTER' | 'YOUTUBE';
    }>,
  ) {
    return client.credential.create({
      data: {
        brandId,
        isConnected: true,
        organizationId,
        platform: 'TWITTER',
        userId,
        ...account,
      },
    });
  }

  beforeAll(async () => {
    await client.user.create({
      data: { handle: `trigger-${userId}`, id: userId },
    });
    await client.organization.create({
      data: {
        id: organizationId,
        label: 'Triggers',
        slug: `t-${organizationId}`,
        userId,
      },
    });
    for (const brandId of [brandA, brandB]) {
      await client.brand.create({
        data: {
          id: brandId,
          label: 'Triggers',
          organizationId,
          slug: `t-${brandId}`,
          userId,
        },
      });
      await connect(brandId, {
        externalHandle: `handle-${brandId}`,
        externalId: `account-${brandId}`,
      });
    }
  });
  beforeEach(() => {
    started = [];
    mentions = [];
  });
  afterAll(() => client.$disconnect());

  it('never lets two brands of one organization answer each other', async () => {
    const onB = mention({ externalId: `account-${brandA}` });
    await sync(brandB);
    mentions = [];
    const onA = [
      mention({ externalId: `account-${brandB}` }),
      mention({ handle: `@Handle-${brandB}` }),
    ];
    await sync(brandA);

    expect(started).toEqual([]);
    // A person still finds them in the inbox.
    for (const id of [onB, ...onA]) {
      expect(await stored(id)).toMatchObject({
        conversation: { unreadCount: 1 },
        direction: 'inbound',
      });
    }
  });

  it('knows the other brand when access is limited to one', async () => {
    mention({ externalId: `account-${brandA}` });
    await runWithBrandLimit([brandB], () => sync(brandB));

    expect(started).toEqual([]);
  });

  it('starts on a comment by anyone else', async () => {
    const id = mention({ externalId: 'customer', handle: 'customer' });
    await sync(brandB);
    await sync(brandB);

    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({
      data: { authorId: 'customer', brandId: brandB, commentId: id },
      type: 'commentTrigger',
    });
  });

  it('counts only connected accounts of this organization on this platform', async () => {
    const other = randomUUID();
    const otherBrand = randomUUID();
    await client.organization.create({
      data: { id: other, label: 'Other', slug: `t-${other}`, userId },
    });
    await client.brand.create({
      data: {
        id: otherBrand,
        label: 'Other',
        organizationId: other,
        slug: `t-${otherBrand}`,
        userId,
      },
    });
    const names = ['elsewhere', 'disconnected', 'deleted', 'stranger'].map(
      (name) => `${name}-${randomUUID()}`,
    );
    const [elsewhere, disconnected, deleted, stranger] = names;
    const account = (name: string) => ({
      externalHandle: name,
      externalId: `id-${name}`,
    });
    await connect(brandA, { ...account(elsewhere), platform: 'YOUTUBE' });
    await connect(brandA, { ...account(disconnected), isConnected: false });
    await connect(brandA, { ...account(deleted), isDeleted: true });
    await connect(otherBrand, { ...account(stranger), organizationId: other });

    for (const name of names) {
      mention({ externalId: `id-${name}`, handle: name });
    }
    await sync(brandB);

    expect(started.map((event) => event.data.authorUsername)).toEqual(names);
  });

  it('loses no comment and no answer when the account lookup fails', async () => {
    const ids = ['first', 'second', 'third'].map((name) =>
      mention({ externalId: name, handle: name }),
    );
    const findMany = prisma.credential.findMany.bind(prisma.credential);
    let lookups = 0;
    const lookup = vi.spyOn(prisma.credential, 'findMany').mockImplementation(((
      args: Parameters<typeof findMany>[0],
    ) => {
      // The sync reads its own account by brand; the check reads them all.
      const isAccountCheck = !args?.where?.brandId;
      if (isAccountCheck && ++lookups === 2) throw new Error('no database');
      return findMany(args);
    }) as typeof prisma.credential.findMany);

    await expect(sync(brandB)).rejects.toThrow('no database');
    // Nothing answered without knowing who wrote it.
    expect(started.map((event) => event.data.commentId)).toEqual([ids[0]]);

    lookup.mockRestore();
    await sync(brandB);
    expect(started.map((event) => event.data.commentId)).toEqual(ids);
    for (const id of ids) expect(await stored(id)).not.toBeNull();
  });
});
