import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { BrandLifecycleService } from '@api/collections/brands/services/brand-lifecycle.service';
import {
  buildRcKey,
  buildRcKeysSetKey,
} from '@api/common/constants/request-context-cache.constants';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { BetterAuthIdentityCacheService } from '@api/common/services/better-auth-identity-cache.service';
import { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { MembershipAccessCacheService } from '@api/common/services/membership-access-cache.service';
import { RequestContextCacheService } from '@api/common/services/request-context-cache.service';
import { UserAccessCacheService } from '@api/common/services/user-access-cache.service';
import { CacheService } from '@api/services/cache/cache.service';
import type { CacheClientService } from '@api/services/cache/cache-client.service';
import { CacheTagsService } from '@api/services/cache/cache-tags.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';

/** The Redis commands the caches use, on values and sets held in memory. */
function createRedis() {
  const values = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const commands = {
    /** The script that stores a value unless one of its tags has changed. */
    eval: async (script: string, _keys: number, ...args: string[]) => {
      if (!script.includes("redis.call('SADD', KEYS[1 + count + i], KEYS[1])"))
        throw new Error('Unknown script');
      const count = (args.length - 4) / 3;
      const [key] = args;
      const epochKeys = args.slice(1, 1 + count);
      const tagKeys = args.slice(1 + count, 1 + 2 * count);
      const epochs = args.slice(-count);
      if (epochKeys.some((name, i) => (values.get(name) ?? '0') !== epochs[i]))
        return 0;
      values.set(key, args[2 + 2 * count]);
      for (const name of tagKeys) await commands.sadd(name, key);
      return 1;
    },
    expire: async () => 1,
    get: async (key: string) => values.get(key) ?? null,
    incr: async (key: string) => {
      const next = Number(values.get(key) ?? 0) + 1;
      values.set(key, String(next));
      return next;
    },
    mget: async (...keys: string[]) =>
      keys.map((key) => values.get(key) ?? null),
    sadd: async (key: string, member: string) => {
      sets.set(key, (sets.get(key) ?? new Set()).add(member));
      return 1;
    },
    setex: async (key: string, _seconds: number, value: string) => {
      values.set(key, value);
      return 'OK';
    },
    smembers: async (key: string) => [...(sets.get(key) ?? [])],
    unlink: async (keys: string | string[]) =>
      [keys].flat().filter((key) => values.delete(key) || sets.delete(key))
        .length,
  };
  const multi = () => {
    const queued: Array<() => Promise<unknown>> = [];
    const pipeline: Row = {
      exec: async () => {
        for (const run of queued) await run();
      },
    };
    for (const [name, command] of Object.entries(commands))
      pipeline[name] = (...args: unknown[]) => {
        queued.push(() => Reflect.apply(command, undefined, args));
        return pipeline;
      };
    return pipeline;
  };
  return { ...commands, multi };
}

const LOCKED_TABLES: Record<string, string> = {
  brands: 'brand',
  content_learning_accounts: 'contentLearningAccount',
  organizations: 'organization',
};
const ROW_LOCK_PATTERN = /FROM "(\w+)" WHERE "id" = .+ FOR (?:NO KEY )?UPDATE$/;
const ADVISORY_LOCK_PATTERN = /^SELECT pg_advisory_xact_lock\(/;

type RawSql = TemplateStringsArray | { sql: string; values: unknown[] };

/**
 * An organization whose brands are deleted and switched. The caches and the
 * brand access check are the real services on an in-memory Redis and in-memory
 * tables, which run one transaction after the other.
 */
export function createBrandLifecycleWorld() {
  const tables = createInMemoryTables({
    defaults: {
      brand: { deletedSlug: null, isActive: true },
      member: { isActive: true },
      personaGrant: { revokedAt: null },
    },
    relations: {
      member: {
        // A brand here is assigned to one member at most.
        brands: {
          from: 'id',
          isMany: true,
          table: 'brand',
          to: 'assignedMemberId',
        },
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
        role: { from: 'roleId', table: 'role', to: 'id' },
      },
      personaGrant: {
        persona: { from: 'personaId', table: 'persona', to: 'id' },
      },
    },
    unique: { brand: ['slug'] },
  });
  const world = {
    /** Runs before each query, as `brand.update`; throw to make it fail. */
    onQuery: (_statement: string): void => {},
  };
  /** The locks and queries of the transactions, in order. */
  const statements: string[] = [];
  const prisma = createInMemoryPrisma(tables, {
    methods: {
      $queryRaw: async (query: RawSql, ...bound: unknown[]) => {
        const sql = 'sql' in query ? query.sql : query.join('?');
        const [id] = 'sql' in query ? query.values : bound;
        const table = ROW_LOCK_PATTERN.exec(sql)?.[1];
        if (!table) {
          if (!ADVISORY_LOCK_PATTERN.test(sql))
            throw new Error(`Not a lock: ${sql}`);
          statements.push(`lock ${id ?? 'learning'}`);
          return [];
        }
        statements.push(`lock ${LOCKED_TABLES[table]} ${id}`);
        return tables
          .table(LOCKED_TABLES[table])
          .filter((row) => row.id === id && !row.isDeleted);
      },
    },
    onQuery: (statement) => {
      statements.push(statement);
      world.onQuery(statement);
    },
  }) as PrismaService;

  const redis = createRedis();
  const client = {
    instance: redis,
    isReady: true,
  } as unknown as CacheClientService;
  const redisService = {
    getPublisher: () => redis,
  } as unknown as RedisService;
  /** What the services logged as errors: the caches never throw. */
  const errors: unknown[][] = [];
  const logger = createMockLogger({
    error: (...line: unknown[]) => errors.push(line),
  });
  const tags = new CacheTagsService(client, logger);
  const cache = new CacheService(client, tags, logger);
  const access = new AccessBootstrapCacheService(redisService, logger);
  const membership = new MembershipAccessCacheService(redisService, logger);

  const service = new BrandLifecycleService(
    prisma,
    logger,
    cache,
    new CacheInvalidationService(client, tags, logger),
    access,
    new UserAccessCacheService(
      new RequestContextCacheService(redisService, logger),
      access,
      new BetterAuthIdentityCacheService(redisService, logger),
      membership,
    ),
    new BrandAccessService(prisma),
  );

  return {
    cache,
    errors,
    /** Fills every per-user cache, as requests of this member do. */
    rememberUser: async (userId: string, organizationId: string) => {
      const context = buildRcKey(userId, organizationId);
      await redis.setex(context, 900, '{}');
      await redis.sadd(buildRcKeysSetKey(userId), context);
      await redis.setex(`ba-identity:${userId}`, 120, '{}');
      await access.set(
        userId,
        organizationId,
        {} as unknown as Parameters<typeof access.set>[2],
      );
      await membership.isActiveMember(userId, organizationId, async () => true);
    },
    /** The caches that still answer for this member. */
    rememberedOf: async (userId: string, organizationId: string) => {
      const known = {
        access: (await access.get(userId, organizationId)) !== null,
        context: (await redis.get(buildRcKey(userId, organizationId))) !== null,
        identity: (await redis.get(`ba-identity:${userId}`)) !== null,
        membership: await membership.isActiveMember(
          userId,
          organizationId,
          async () => false,
        ),
      };
      return Object.entries(known).flatMap(([name, isKnown]) =>
        isKnown ? [name] : [],
      );
    },
    row: (name: string, id: string): Row | undefined =>
      tables.table(name).find((row) => row.id === id),
    seed: tables.insert,
    service,
    /** Everything stored in the given tables. */
    snapshot: (...names: string[]) =>
      structuredClone(names.map((name) => tables.table(name))),
    statements,
    world,
  };
}

export type BrandLifecycleWorld = ReturnType<typeof createBrandLifecycleWorld>;
