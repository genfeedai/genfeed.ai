/**
 * The queries of a brand-limited API key against a real database, through the
 * real client: tenant guard, brand limit and media URL extensions (#14151).
 */

import { randomUUID } from 'node:crypto';
import {
  PRISMA_MODEL_METADATA,
  PRISMA_RELATION_METADATA,
  Prisma,
  PrismaClient,
} from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import {
  runHandledRawSql,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { brandScope } from '@libs/prisma/brand-limit.schema';
import { PrismaService } from '@libs/prisma/prisma.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { ForbiddenException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL. Every test uses fresh ids and rows are not cleaned up.
const connectionString = process.env.BRAND_DELETE_SAFETY_TEST_DATABASE_URL;

function createClient(isCloud: boolean, onQuery?: () => void): PrismaService {
  const env: Record<string, string | undefined> = {
    DATABASE_URL: connectionString,
    GENFEED_CLOUD: isCloud ? '1' : undefined,
  };
  return new PrismaService(
    asConfigService({
      get: (key: string) => env[key],
      mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
    }),
    onQuery ? { onQueryEvent: onQuery } : {},
  );
}

describe.skipIf(!connectionString)(
  'brand-limited queries on PostgreSQL',
  () => {
    let memberQueries = 0;
    const prisma = connectionString ? createClient(true) : null;
    const counted = connectionString
      ? createClient(true, () => {
          memberQueries += 1;
        })
      : null;
    const bare = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const db = () => prisma as PrismaService;

    let suffix: string;
    let organizationId: string;
    let userId: string;
    const id = (label: string) => `${label}-${suffix}`;

    /** Runs as a request of the organization, limited to brand A or not. */
    const inTenant = <T>(work: () => Promise<T>) =>
      runWithTenantContext({ organizationId }, work);
    const limited = <T>(work: () => PromiseLike<T>) =>
      inTenant(() => runWithBrandLimit([id('a')], async () => await work()));
    const unlimited = <T>(work: () => PromiseLike<T>) =>
      inTenant(async () => await work());

    beforeAll(async () => {
      suffix = randomUUID().slice(0, 8);
      organizationId = id('org');
      userId = id('user');
      const raw = bare as PrismaClient;
      await raw.user.create({ data: { handle: userId, id: userId } });
      await raw.organization.create({
        data: {
          id: organizationId,
          label: organizationId,
          slug: organizationId,
          userId,
        },
      });
      for (const key of ['a', 'b']) {
        await raw.brand.create({
          data: {
            id: id(key),
            label: id(key),
            organizationId,
            slug: id(key),
            userId,
          },
        });
        await raw.post.create({
          data: {
            brandId: id(key),
            description: key,
            id: id(`post-${key}`),
            organizationId,
            userId,
          },
        });
        await raw.task.create({
          data: { brandId: id(key), id: id(`task-${key}`), organizationId },
        });
        await raw.taskComment.create({
          data: {
            body: key,
            id: id(`comment-${key}`),
            organizationId,
            taskId: id(`task-${key}`),
          },
        });
      }
      await raw.task.create({
        data: { id: id('task-none'), organizationId },
      });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
      await counted?.$disconnect();
      await bare?.$disconnect();
    });

    const posts = () => ({ organizationId, isDeleted: false });
    const ids = (rows: Array<{ id: string }>) =>
      rows.map((row) => row.id).sort();

    it('lists, counts and aggregates own brands and unbranded rows', async () => {
      expect(
        ids(await limited(() => db().post.findMany({ where: posts() }))),
      ).toEqual([id('post-a')]);
      expect(await limited(() => db().post.count({ where: posts() }))).toBe(1);
      expect(
        ids(await limited(() => db().brand.findMany({ where: posts() }))),
      ).toEqual([id('a')]);
      expect(
        ids(await limited(() => db().task.findMany({ where: posts() }))),
      ).toEqual([id('task-a'), id('task-none')].sort());

      const grouped = await limited(() =>
        db().post.groupBy({
          _count: true,
          by: ['brandId'],
          where: posts(),
        }),
      );
      expect(grouped.map((group) => group.brandId)).toEqual([id('a')]);
      const total = await limited(() =>
        db().post.aggregate({ _count: true, where: posts() }),
      );
      expect(total._count).toBe(1);
    });

    it('follows a record with no brand column to the record it belongs to', async () => {
      const where = { organizationId, isDeleted: false };
      expect(
        ids(await limited(() => db().taskComment.findMany({ where }))),
      ).toEqual([id('comment-a')]);
      await expect(
        limited(() =>
          db().taskComment.create({
            data: {
              body: 'x',
              organizationId,
              taskId: id('task-b'),
            },
          }),
        ),
      ).rejects.toMatchObject({ code: 'P2025' });
      await expect(
        limited(() =>
          db().taskComment.create({
            data: { body: 'ok', organizationId, taskId: id('task-a') },
          }),
        ),
      ).resolves.toMatchObject({ body: 'ok' });
    });

    it('keeps a record whose optional links are empty', async () => {
      const raw = bare as PrismaClient;
      await raw.contextBase.create({
        data: { id: id('context-base'), organizationId },
      });
      await raw.agentMemory.create({
        data: {
          brandId: id('b'),
          content: 'b',
          id: id('memory-b'),
          organizationId,
          userId,
        },
      });
      for (const [label, sourceAgentMemoryId] of [
        ['entry-unlinked', null],
        ['entry-of-b', id('memory-b')],
      ] as const) {
        await raw.contextEntry.create({
          data: {
            contextBaseId: id('context-base'),
            data: {},
            id: id(label),
            organizationId,
            sourceAgentMemoryId,
            sourceSnapshotHash: sourceAgentMemoryId ? 'b'.repeat(64) : null,
          },
        });
      }
      const where = { organizationId, isDeleted: false };

      expect(
        ids(await limited(() => db().contextEntry.findMany({ where }))),
      ).toEqual([id('entry-unlinked')]);
      await expect(
        limited(() => db().contextEntry.updateMany({ data: {}, where })),
      ).resolves.toMatchObject({ count: 1 });
    });

    it('does not find, change or delete another brand record by id', async () => {
      const where = { id: id('post-b'), organizationId };
      await expect(
        limited(() => db().post.findUnique({ where })),
      ).resolves.toBeNull();
      await expect(
        limited(() => db().post.findFirst({ where })),
      ).resolves.toBeNull();
      await expect(
        limited(() =>
          db().post.update({ data: { description: 'changed' }, where }),
        ),
      ).rejects.toMatchObject({ code: 'P2025' });
      await expect(
        limited(() => db().post.delete({ where })),
      ).rejects.toMatchObject({ code: 'P2025' });
      const many = await limited(() =>
        db().post.updateMany({
          data: { description: 'changed' },
          where: { organizationId },
        }),
      );
      expect(many.count).toBe(1);
      await expect(
        unlimited(() => db().post.findFirst({ where })),
      ).resolves.toMatchObject({ description: 'b' });
    });

    it('narrows related records that are selected', async () => {
      const organization = await limited(() =>
        db().organization.findFirst({
          include: {
            _count: { select: { posts: true } },
            brands: { select: { id: true } },
            posts: true,
          },
          where: { id: organizationId },
        }),
      );
      expect(ids(organization?.brands ?? [])).toEqual([id('a')]);
      expect(ids(organization?.posts ?? [])).toEqual([id('post-a')]);
      expect(organization?._count.posts).toBe(1);

      const user = await limited(() =>
        db().user.findFirst({
          select: { tasks: { select: { comments: true, id: true } } },
          where: { id: userId },
        }),
      );
      expect(user).toBeDefined();
    });

    it('refuses to write another brand or to take a record out of its own', async () => {
      const own = { id: id('post-a'), organizationId };
      await expect(
        limited(() =>
          db().post.create({
            data: {
              brandId: id('b'),
              description: 'x',
              organizationId,
              userId,
            },
          }),
        ),
      ).rejects.toMatchObject({ code: 'P2025' });
      await expect(
        limited(() =>
          db().post.update({ data: { brandId: id('b') }, where: own }),
        ),
      ).rejects.toMatchObject({ code: 'P2025' });
      await expect(
        limited(() =>
          db().post.update({
            data: { brand: { connect: { id: id('b') } } },
            where: own,
          }),
        ),
      ).rejects.toMatchObject({ code: 'P2025' });
      await expect(
        limited(() =>
          db().post.update({
            data: { parentId: id('post-b') },
            where: own,
          }),
        ),
      ).rejects.toMatchObject({ code: 'P2025' });
      await expect(
        limited(() =>
          db().task.update({
            data: { brandId: null },
            where: { id: id('task-a'), organizationId },
          }),
        ),
      ).rejects.toMatchObject({ code: 'P2025' });
      await expect(
        limited(() =>
          db().brand.create({
            data: {
              label: id('c'),
              organizationId,
              slug: id('c'),
              userId,
            },
          }),
        ),
      ).rejects.toMatchObject({ code: 'P2025' });
    });

    it('keeps records with no brand editable', async () => {
      await expect(
        limited(() =>
          db().task.update({
            data: { brandId: null, title: 'edited' },
            where: { id: id('task-none'), organizationId },
          }),
        ),
      ).resolves.toMatchObject({ brandId: null, title: 'edited' });
      await expect(
        limited(() =>
          db().tag.create({ data: { label: 'x', organizationId } }),
        ),
      ).resolves.toMatchObject({ brandId: null });
    });

    it('answers an upsert that names a hidden record with not found', async () => {
      await expect(
        limited(() =>
          db().post.upsert({
            create: {
              brandId: id('a'),
              description: 'second',
              organizationId,
              userId,
            },
            update: { description: 'changed' },
            where: { id: id('post-b'), organizationId },
          }),
        ),
      ).rejects.toMatchObject({ code: 'P2025' });
      await expect(
        unlimited(() =>
          db().post.count({ where: { description: 'second', organizationId } }),
        ),
      ).resolves.toBe(0);
    });

    it('holds nested writes to the brands', async () => {
      await expect(
        limited(() =>
          db().task.update({
            data: {
              comments: {
                create: [{ body: 'nested', organizationId }],
              },
            },
            where: { id: id('task-a'), organizationId },
          }),
        ),
      ).resolves.toMatchObject({ id: id('task-a') });
      await expect(
        limited(() =>
          db().organization.update({
            data: {
              posts: {
                updateMany: {
                  data: { description: 'nested' },
                  where: {},
                },
              },
            },
            where: { id: organizationId },
          }),
        ),
      ).resolves.toBeDefined();
      await expect(
        unlimited(() =>
          db().post.findFirst({
            where: { id: id('post-b'), organizationId },
          }),
        ),
      ).resolves.toMatchObject({ description: 'b' });
    });

    it("replaces a member's brands without touching the ones it cannot see", async () => {
      const raw = bare as PrismaClient;
      const role = await raw.role.create({
        data: { id: id('role'), key: id('role'), label: id('role') },
      });
      const member = await raw.member.create({
        data: {
          brands: { connect: [{ id: id('a') }, { id: id('b') }] },
          currentBrandId: id('b'),
          id: id('member'),
          organizationId,
          roleId: role.id,
          userId,
        },
      });
      const replaceBrands = (brandIds: string[]) =>
        limited(() =>
          db().member.update({
            data: {
              brands: { set: brandIds.map((brandId) => ({ id: brandId })) },
            },
            where: { id: member.id, organizationId },
          }),
        );
      const brands = async () => {
        const row = await raw.member.findUniqueOrThrow({
          include: { brands: true },
          where: { id: member.id },
        });
        return ids(row.brands);
      };

      await replaceBrands([]);
      expect(await brands()).toEqual([id('b')]);
      await replaceBrands([]);
      expect(await brands()).toEqual([id('b')]);
      await replaceBrands([id('a')]);
      expect(await brands()).toEqual([id('a'), id('b')]);
    });

    it('refuses raw SQL on a brand table unless it handles the limit', async () => {
      const read = () =>
        db().$queryRaw<
          Array<{ id: string }>
        >`SELECT id FROM "posts" WHERE "organizationId" = ${organizationId}`;
      const composed = () =>
        db().$queryRaw(
          Prisma.sql`SELECT id ${Prisma.raw('FROM "POSTS"')} WHERE ${Prisma.sql`"organizationId" = ${organizationId}`}`,
        );
      const unsafe = () => db().$queryRawUnsafe('SELECT p.id FROM posts AS p');
      const execute = () =>
        db()
          .$executeRaw`UPDATE "posts" SET "description" = 'raw' WHERE "organizationId" = ${organizationId}`;

      for (const statement of [read, composed, unsafe, execute]) {
        await expect(limited(statement)).rejects.toThrow(ForbiddenException);
      }
      await expect(
        limited(() => runHandledRawSql('organization-wide', read)),
      ).resolves.toHaveLength(2);
      await expect(
        limited(() => db().$queryRaw`SELECT 1 AS one`),
      ).resolves.toEqual([{ one: 1 }]);
      await expect(unlimited(read)).resolves.toHaveLength(2);
    });

    it('applies the limit inside interactive and batch transactions', async () => {
      const interactive = await limited(() =>
        db().$transaction(async (tx) => tx.post.findMany({ where: posts() })),
      );
      expect(ids(interactive)).toEqual([id('post-a')]);
      const [rows, count] = await limited(() =>
        db().$transaction([
          db().post.findMany({ where: posts() }),
          db().post.count({ where: posts() }),
        ]),
      );
      expect(ids(rows)).toEqual([id('post-a')]);
      expect(count).toBe(1);
    });

    it('keeps parallel callers apart and follows unawaited work', async () => {
      const read = () => db().post.findMany({ where: posts() });
      const [narrow, wide, again] = await Promise.all([
        limited(read),
        unlimited(read),
        limited(read),
      ]);
      expect(narrow).toHaveLength(1);
      expect(wide).toHaveLength(2);
      expect(again).toHaveLength(1);

      let later: Promise<unknown[]> | undefined;
      await limited(async () => {
        later = Promise.resolve().then(async () => await read());
      });
      await expect(later).resolves.toHaveLength(1);
    });

    it('builds a filter the database accepts for every model and relation', async () => {
      // Without a tenant context, so only the brand limit shapes the query.
      const client = db() as unknown as Record<
        string,
        {
          count: (args?: object) => Promise<unknown>;
          findMany: (args: object) => Promise<unknown>;
        }
      >;
      const failures: string[] = [];
      await runWithBrandLimit([id('a')], async () => {
        for (const model of Object.keys(PRISMA_MODEL_METADATA)) {
          const delegate =
            client[model.charAt(0).toLowerCase() + model.slice(1)];
          const relations = Object.keys(PRISMA_RELATION_METADATA[model] ?? {});
          const include = Object.fromEntries(
            relations.map((field) => [field, true]),
          );
          try {
            await delegate?.count();
            await delegate?.findMany(
              relations.length > 0 ? { include, take: 1 } : { take: 1 },
            );
          } catch (error: unknown) {
            failures.push(`${model}: ${String(error).slice(-400)}`);
          }
        }
      });
      // The lookup that looks for a linked record outside the brands.
      for (const model of Object.keys(PRISMA_MODEL_METADATA)) {
        const scope = brandScope(model, [id('a')]);
        if (!scope) continue;
        try {
          await client[
            model.charAt(0).toLowerCase() + model.slice(1)
          ]?.findMany({
            take: 1,
            where: { NOT: scope },
          });
        } catch (error: unknown) {
          failures.push(`${model}: ${String(error).slice(-400)}`);
        }
      }
      expect(failures).toEqual([]);
    }, 120_000);

    it('limits on a self-hosted deployment too', async () => {
      const selfHosted = createClient(false);
      try {
        await expect(
          runWithBrandLimit([id('a')], async () =>
            selfHosted.post.findMany({ where: posts() }),
          ),
        ).resolves.toHaveLength(1);
      } finally {
        await selfHosted.$disconnect();
      }
    });

    it('changes neither results nor queries for anybody else', async () => {
      const work = async (client: PrismaClient) => [
        await client.post.findMany({ orderBy: { id: 'asc' }, where: posts() }),
        await client.organization.findFirst({
          include: { _count: true, brands: { orderBy: { id: 'asc' } } },
          where: { id: organizationId },
        }),
        await client.taskComment.count({
          where: { isDeleted: false, organizationId },
        }),
        await client.$queryRaw`SELECT id FROM "brands" WHERE "organizationId" = ${organizationId} ORDER BY id`,
      ];

      let bareQueries = 0;
      const logged = new PrismaClient({
        adapter: new PrismaPg({
          connectionString: connectionString as string,
        }),
        log: [{ emit: 'event', level: 'query' }],
      });
      logged.$on('query', () => {
        bareQueries += 1;
      });
      try {
        const expected = await work(logged);
        memberQueries = 0;
        const actual = await unlimited(() =>
          work(counted as unknown as PrismaClient),
        );
        expect(actual).toEqual(expected);
        expect(memberQueries).toBe(bareQueries);
      } finally {
        await logged.$disconnect();
      }
    });
  },
);
