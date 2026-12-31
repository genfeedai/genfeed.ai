import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { uniqueViolationIndex } from '@api/shared/utils/unique-violation.util';

vi.unmock('@genfeedai/prisma');

type Queries = Record<
  | 'count'
  | 'create'
  | 'createManyAndReturn'
  | 'deleteMany'
  | 'findMany'
  | 'findUnique'
  | 'groupBy'
  | 'update'
  | 'updateMany'
  | 'upsert',
  (args: Row) => Promise<unknown>
>;
type Client = {
  $transaction: (work: (tx: Client) => Promise<unknown>) => Promise<unknown>;
  channel: Queries;
  post: Queries;
};

const EARLY = new Date('2026-01-01T00:00:00.000Z');
const LATE = new Date('2026-01-02T00:00:00.000Z');

function createWorld() {
  const tables = createInMemoryTables({
    relations: {
      post: { channel: { from: 'channelId', table: 'channel', to: 'id' } },
    },
    unique: { post: ['organizationId', 'slug'] },
  });
  const prisma = createInMemoryPrisma(tables) as Client;
  tables.insert('channel', { id: 'channel-1' });
  const add = (id: string, columns: Row) =>
    tables.insert('post', {
      id,
      organizationId: 'org-1',
      slug: id,
      ...columns,
    });
  add('a', {
    channelId: 'channel-1',
    date: EARLY,
    status: 'accepted',
    tags: ['new'],
  });
  add('b', { channelId: null, date: LATE, status: 'attempting' });
  add('c', { channelId: null, date: null, status: null });
  const ids = async (args: Row) =>
    ((await prisma.post.findMany(args)) as Row[]).map(({ id }) => id);
  return { ids, prisma, tables };
}

describe('in-memory tables', () => {
  it.each<[string, Row, string[]]>([
    ['a value to leave out', { status: { not: 'accepted' } }, ['b']],
    ['a nested filter', { status: { not: { in: ['accepted'] } } }, ['b']],
    ['anything but empty', { status: { not: null } }, ['a', 'b']],
    ['dates in a list', { date: { in: [new Date(EARLY)] } }, ['a']],
    ['dates not in a list', { date: { notIn: [new Date(EARLY)] } }, ['b']],
    ['no related row', { channel: null }, ['b', 'c']],
    ['no related row, long form', { channel: { is: null } }, ['b', 'c']],
    ['the start of a text', { status: { startsWith: 'acc' } }, ['a']],
    ['the end of a text', { status: { endsWith: 'ting' } }, ['b']],
    ['a part of a text', { status: { contains: 'ept' } }, ['a']],
    [
      'a part of a text in any case',
      { status: { contains: 'EPT', mode: 'insensitive' } },
      ['a'],
    ],
    ['a value in a list', { tags: { has: 'new' } }, ['a']],
    ['any of some values', { tags: { hasSome: ['none', 'new'] } }, ['a']],
    ['a filled list', { tags: { isEmpty: false } }, ['a']],
    ['none of some values', { tags: { hasSome: ['none'] } }, []],
    ['a related row', { channel: { is: { id: 'channel-1' } } }, ['a']],
  ])('finds the rows for %s', async (_name, where, expected) => {
    expect(await createWorld().ids({ where })).toEqual(expected);
  });

  it.each<[string, Row]>([
    ['a filter', { status: { search: 'x' } }],
    ['a nested filter', { status: { not: { search: 'x' } } }],
    ['a relation filter', { channel: { isNot: { id: 'channel-1' } } }],
    [
      'a nested filter on an empty value',
      { id: 'c', status: { not: { search: 'x' } } },
    ],
  ])('refuses %s it does not know', async (_name, where) => {
    await expect(createWorld().ids({ where })).rejects.toThrow('Unsupported');
  });

  it.each<[unknown, string[]]>([
    ['asc', ['a', 'b', 'c']],
    ['desc', ['c', 'b', 'a']],
    [{ nulls: 'last', sort: 'desc' }, ['b', 'a', 'c']],
    [{ nulls: 'first', sort: 'asc' }, ['c', 'a', 'b']],
  ])('sorts empty values like Postgres (%j)', async (date, expected) => {
    expect(await createWorld().ids({ orderBy: { date } })).toEqual(expected);
  });

  it.each<[string, (prisma: Client) => Promise<unknown>]>([
    [
      'a new row',
      ({ post }) =>
        post.create({ data: { organizationId: 'org-1', slug: 'a' } }),
    ],
    [
      'an update',
      ({ post }) => post.update({ data: { slug: 'a' }, where: { id: 'b' } }),
    ],
    [
      'an update of many',
      ({ post }) => post.updateMany({ data: { slug: 'new' }, where: {} }),
    ],
  ])('stores nothing when %s breaks a unique key', async (_name, query) => {
    const { prisma, tables } = createWorld();
    const before = structuredClone(tables.table('post'));

    await expect(query(prisma)).rejects.toMatchObject({ code: 'P2002' });

    expect(tables.table('post')).toEqual(before);
  });

  it('fills in defaults, stores rows created with their parent, and undoes both', async () => {
    const tables = createInMemoryTables({
      defaults: { post: { status: 'draft' } },
      relations: {
        post: {
          links: { from: 'id', isMany: true, table: 'link', to: 'postId' },
        },
      },
    });
    const prisma = createInMemoryPrisma(tables) as Client;
    const data = { id: 'a', links: { create: [{ url: 'one' }] } };

    await expect(
      prisma.$transaction(async (tx) => {
        await tx.post.create({ data });
        throw new Error('Stopped');
      }),
    ).rejects.toThrow('Stopped');
    expect([...tables.table('post'), ...tables.table('link')]).toEqual([]);

    await expect(
      prisma.post.create({ data, include: { links: true } }),
    ).resolves.toMatchObject({
      links: [{ postId: 'a', url: 'one' }],
      status: 'draft',
    });
    await expect(
      prisma.post.create({ data: { links: { connect: [{ id: 'x' }] } } }),
    ).rejects.toThrow('Unsupported nested write post.links');
  });

  it('deletes, updates and adds the rows of a parent, and undoes all of it', async () => {
    const tables = createInMemoryTables({
      relations: {
        post: {
          links: {
            from: 'id',
            isMany: true,
            shared: ['organizationId'],
            table: 'link',
            to: 'postId',
          },
        },
      },
      unique: { link: ['postId', 'url'] },
    });
    const prisma = createInMemoryPrisma(tables) as Client;
    tables.insert('post', { id: 'a', organizationId: 'org-1' });
    for (const [postId, url] of [
      ['a', 'left'],
      ['a', 'kept'],
      ['b', 'left'],
    ])
      tables.insert('link', { position: 9, postId, url });
    const links = () =>
      tables
        .table('link')
        .map(({ position, postId, url }) => `${postId} ${url} ${position}`);
    const update = (client: Client, nested: Row) =>
      client.post.update({ data: { links: nested }, where: { id: 'a' } });
    const replace = {
      createMany: {
        data: [
          { position: 0, url: 'new' },
          { position: 1, url: 'kept' },
        ],
        skipDuplicates: true,
      },
      deleteMany: { url: { notIn: ['new', 'kept'] } },
      updateMany: [{ data: { position: 1 }, where: { url: 'kept' } }],
    };

    await expect(
      prisma.$transaction(async (tx) => {
        await update(tx, replace);
        throw new Error('Stopped');
      }),
    ).rejects.toThrow('Stopped');
    expect(links()).toEqual(['a left 9', 'a kept 9', 'b left 9']);

    await update(prisma, replace);
    expect(links()).toEqual(['a kept 1', 'b left 9', 'a new 0']);
    expect(tables.table('link').at(-1)?.organizationId).toBe('org-1');

    await expect(update(prisma, { connect: [] })).rejects.toThrow(
      'Unsupported nested write connect',
    );
  });

  it('writes the one row a row points to with it, all or nothing', async () => {
    const tables = createInMemoryTables({
      relations: {
        post: {
          author: { from: 'authorId', table: 'author', to: 'id' },
          detail: { from: 'detailId', table: 'detail', to: 'id' },
        },
      },
      unique: { detail: ['label'], post: ['slug'] },
    });
    const prisma = createInMemoryPrisma(tables) as Client;
    tables.insert('author', { id: 'ann' });
    const create = (authorId: string) =>
      prisma.post.create({
        data: {
          author: { connect: { id: authorId } },
          detail: {
            create: { label: tables.table('post').length ? 'again' : 'first' },
          },
          id: 'a',
          slug: 'one',
        },
        include: { detail: true },
      });

    await expect(create('ann')).resolves.toMatchObject({
      authorId: 'ann',
      detail: { label: 'first' },
    });
    await expect(create('ann')).rejects.toMatchObject({ code: 'P2002' });
    await expect(create('nobody')).rejects.toMatchObject({ code: 'P2025' });
    await expect(
      prisma.post.upsert({
        create: { detail: { create: { label: 'other' } }, slug: 'one' },
        update: {},
        where: { id: 'x' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(tables.table('detail')).toHaveLength(1);

    const relabel = (id: string) =>
      prisma.post.update({
        data: { detail: { update: { label: 'second' } } },
        where: { id },
      });
    await relabel('a');
    expect(tables.table('detail')).toMatchObject([{ label: 'second' }]);
    tables.insert('post', { id: 'b' });
    await expect(relabel('b')).rejects.toMatchObject({ code: 'P2025' });

    tables.insert('detail', { id: 'taken', label: 'third' });
    await expect(
      prisma.post.update({
        data: { detail: { update: { label: 'third' } } },
        where: { id: 'a' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(tables.table('detail')).toMatchObject([
      { label: 'second' },
      { label: 'third' },
    ]);
  });

  it('deletes the rows it finds, and undoes it with its transaction', async () => {
    const { ids, prisma } = createWorld();
    const posts = (client: Client) =>
      client.post.deleteMany({ where: { channel: null } });
    await expect(
      prisma.$transaction(async (tx) => {
        await posts(tx);
        throw new Error('Stopped');
      }),
    ).rejects.toThrow('Stopped');
    expect(await ids({})).toEqual(['a', 'b', 'c']);
    await expect(posts(prisma)).resolves.toEqual({ count: 2 });
    expect(await ids({})).toEqual(['a']);
  });

  it('answers a list of queries in order', async () => {
    const { prisma } = createWorld();
    const { $transaction: runAll } = prisma as unknown as {
      $transaction: (queries: unknown[]) => Promise<unknown>;
    };
    await expect(
      runAll([prisma.post.count({}), prisma.channel.count({})]),
    ).resolves.toEqual([3, 1]);
  });

  it('finds the rows without a related row that matches', async () => {
    const tables = createInMemoryTables({
      relations: {
        channel: {
          posts: { from: 'id', isMany: true, table: 'post', to: 'channelId' },
        },
      },
    });
    const { channel } = createInMemoryPrisma(tables) as Client;
    for (const id of ['live', 'deleted', 'empty'])
      tables.insert('channel', { id });
    tables.insert('post', { channelId: 'live' });
    tables.insert('post', { channelId: 'deleted', isDeleted: true });
    const without = async (none: Row) =>
      ((await channel.findMany({ where: { posts: { none } } })) as Row[]).map(
        ({ id }) => id,
      );
    expect(await without({ isDeleted: false })).toEqual(['deleted', 'empty']);
    expect(await without({})).toEqual(['empty']);
  });

  it('returns one page of the rows', async () => {
    const page = { orderBy: { id: 'asc' }, skip: 1, take: 1 };
    expect(await createWorld().ids(page)).toEqual(['b']);
  });

  it('starts at the row a cursor names, and returns none when it is not there', async () => {
    const { ids } = createWorld();
    const from = (id: string, others: Row = {}) =>
      ids({ cursor: { id }, orderBy: { id: 'desc' }, ...others });
    expect(await from('b')).toEqual(['b', 'a']);
    expect(await from('c', { skip: 1, take: 1 })).toEqual(['b']);
    expect(await from('gone')).toEqual([]);
    expect(await from('b', { where: { id: { not: 'b' } } })).toEqual([]);
  });

  it('returns the first row of each group', async () => {
    const tables = createInMemoryTables();
    const prisma = createInMemoryPrisma(tables) as Client;
    for (const [id, status] of [
      ['a', 'draft'],
      ['b', 'draft'],
      ['c', 'sent'],
    ])
      tables.insert('post', { id, status });

    expect(
      await prisma.post.findMany({
        distinct: ['status'],
        orderBy: { id: 'desc' },
        select: { id: true },
      }),
    ).toEqual([{ id: 'c' }, { id: 'b' }]);
  });

  it('finds rows by a whole JSON value and by what a JSON list holds', async () => {
    const tables = createInMemoryTables();
    const prisma = createInMemoryPrisma(tables) as Client;
    const job = { id: 'x', state: 'pending', tries: 1 };
    tables.insert('post', { config: { jobs: [job] }, id: 'a' });
    tables.insert('post', { config: { jobs: [] }, id: 'b' });
    tables.insert('post', { config: null, id: 'c' });

    const ids = async (config: Row) =>
      (await prisma.post.findMany({
        select: { id: true },
        where: { config },
      })) as Row[];
    expect(await ids({ equals: { jobs: [job] } })).toEqual([{ id: 'a' }]);
    expect(await ids({ equals: { jobs: [{ id: 'x' }] } })).toEqual([]);
    const holding = (part: Row) => ({ array_contains: [part], path: ['jobs'] });
    expect(await ids(holding({ id: 'x', state: 'pending' }))).toEqual([
      { id: 'a' },
    ]);
    expect(await ids(holding({ id: 'x', state: 'done' }))).toEqual([]);
  });

  it('finds a row by a unique key of one column', async () => {
    const tables = createInMemoryTables({ unique: { post: ['slug'] } });
    const prisma = createInMemoryPrisma(tables) as Client;
    tables.insert('post', { id: 'a', slug: 'one' });

    const find = (slug: string) => prisma.post.findMany({ where: { slug } });
    expect(await find('one')).toHaveLength(1);
    expect(await find('two')).toEqual([]);
  });

  it('takes back what a client method wrote in a failed transaction', async () => {
    const tables = createInMemoryTables();
    const prisma = createInMemoryPrisma(tables, {
      methods: (client) => ({
        $executeRaw: () => (client as Client).post.create({ data: {} }),
      }),
    }) as Client & { $executeRaw: () => Promise<unknown> };

    await prisma.$executeRaw();
    await expect(
      prisma.$transaction(async (tx) => {
        await (tx as typeof prisma).$executeRaw();
        throw new Error('rolled back');
      }),
    ).rejects.toThrow('rolled back');

    expect(tables.table('post')).toHaveLength(1);
  });

  it('says so when the row to update is not there', async () => {
    const { prisma } = createWorld();
    await expect(
      prisma.post.update({ data: { slug: 'x' }, where: { id: 'none' } }),
    ).rejects.toMatchObject({ code: 'P2025' });
  });

  it('names the broken unique index and counts only the rows it covers', async () => {
    const tables = createInMemoryTables({
      unique: {
        post: {
          columns: ['slug'],
          index: 'post_slug_key',
          where: { isDeleted: false },
        },
      },
    });
    tables.insert('post', { isDeleted: true, slug: 'a' });
    tables.insert('post', { slug: 'a' });
    tables.insert('post', { isDeleted: true, slug: 'a' });

    let broken: unknown;
    try {
      tables.insert('post', { slug: 'a' });
    } catch (error: unknown) {
      broken = error;
    }
    expect(uniqueViolationIndex(broken)).toBe('post_slug_key');
    expect(tables.table('post')).toHaveLength(3);
  });

  it('keeps every unique index of a table', async () => {
    const tables = createInMemoryTables({
      unique: {
        post: [
          { columns: ['slug'], index: 'post_slug_key' },
          {
            columns: ['organizationId', 'title'],
            index: 'post_main_key',
            where: { isMain: true },
          },
        ],
      },
    });
    const main = { isMain: true, organizationId: 'org', title: 'A' };
    const attempt = (row: Row) => {
      try {
        tables.insert('post', row);
        return 'stored';
      } catch (error: unknown) {
        return uniqueViolationIndex(error);
      }
    };

    expect([
      attempt({ ...main, slug: 'a' }),
      attempt({ ...main, isMain: false, slug: 'b' }),
      attempt({ ...main, slug: 'c' }),
      attempt({ slug: 'a', title: 'B' }),
    ]).toEqual(['stored', 'stored', 'post_main_key', 'post_slug_key']);
    const prisma = createInMemoryPrisma(tables) as Client;
    await expect(
      prisma.post.findUnique({
        select: { slug: true },
        where: { organizationId_title: { organizationId: 'org', title: 'A' } },
      }),
    ).resolves.toEqual({ slug: 'a' });
  });

  it('counts and adds up the rows of each group', async () => {
    const tables = createInMemoryTables();
    for (const row of [
      { status: 'live', views: 2 },
      { status: 'draft', views: null },
      { status: 'live', views: 3 },
      { isDeleted: true, status: 'live', views: 100 },
    ])
      tables.insert('post', row);
    const prisma = createInMemoryPrisma(tables) as Client;

    await expect(
      prisma.post.groupBy({
        _count: { _all: true },
        _sum: { views: true },
        by: ['status'],
        where: { isDeleted: false },
      }),
    ).resolves.toEqual([
      { _count: { _all: 2 }, _sum: { views: 5 }, status: 'live' },
      { _count: { _all: 1 }, _sum: { views: null }, status: 'draft' },
    ]);
    await expect(
      prisma.post.groupBy({ by: ['status'], having: {} }),
    ).rejects.toThrow('Unsupported groupBy having');
  });

  it('updates the row that is there and adds the one that is not', async () => {
    const tables = createInMemoryTables({
      relations: {
        post: {
          links: { from: 'id', isMany: true, table: 'link', to: 'postId' },
        },
      },
      unique: { link: ['postId', 'url'] },
    });
    const prisma = createInMemoryPrisma(tables) as Client;
    const save = (id: string, title: string) =>
      prisma.post.upsert({
        create: { id, title },
        update: { title },
        where: { id },
      });
    const link = (url: string) => ({
      create: { hits: 1, url },
      update: { hits: { increment: 1 } },
      where: { postId_url: { postId: 'a', url } },
    });

    await save('a', 'First');
    await save('a', 'Second');
    for (const upsert of [[link('one')], [link('one'), link('two')]])
      await prisma.post.update({
        data: { links: { upsert } },
        where: { id: 'a' },
      });

    expect(tables.table('post')).toMatchObject([{ id: 'a', title: 'Second' }]);
    expect(tables.table('link')).toMatchObject([
      { hits: 2, postId: 'a', url: 'one' },
      { hits: 1, postId: 'a', url: 'two' },
    ]);
  });

  it('adds many rows and returns what was asked, in no promised order', async () => {
    const { ids, prisma } = createWorld();
    const row = (id: string): Row => ({
      id,
      organizationId: 'org-1',
      slug: id,
    });

    await expect(
      prisma.post.createManyAndReturn({
        data: [row('d'), row('e')],
        select: { slug: true },
      }),
    ).resolves.toEqual([{ slug: 'e' }, { slug: 'd' }]);
    await expect(
      prisma.post.createManyAndReturn({ data: [row('f'), row('a')] }),
    ).rejects.toMatchObject({ code: 'P2002' });

    expect(await ids({})).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('takes back only the writes of the transaction that fails', async () => {
    const { ids, prisma, tables } = createWorld();

    const run = prisma.$transaction(async (tx) => {
      await tx.post.create({ data: { id: 'inside' } });
      await tx.post.update({ data: { status: 'inside' }, where: { id: 'a' } });
      await prisma.post.create({ data: { id: 'outside' } });
      await prisma.post.update({
        data: { status: 'outside' },
        where: { id: 'b' },
      });
      await tx.post.update({ data: { status: 'inside' }, where: { id: 'c' } });
      await prisma.post.update({
        data: { status: 'outside' },
        where: { id: 'c' },
      });
      throw new Error('rolled back');
    });

    await expect(run).rejects.toThrow('rolled back');
    expect(await ids({})).toEqual(['a', 'b', 'c', 'outside']);
    expect(tables.table('post')).toMatchObject([
      { status: 'accepted' },
      { status: 'outside' },
      { status: 'outside' },
      {},
    ]);
  });
});
