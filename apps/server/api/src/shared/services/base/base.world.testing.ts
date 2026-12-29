import { CacheService } from '@api/services/cache/cache.service';
import type { CacheClientService } from '@api/services/cache/cache-client.service';
import { CacheTagsService } from '@api/services/cache/cache-tags.service';
import { BaseService } from '@api/shared/services/base/base.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

/** The Redis commands the cache services use, held in memory. */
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
      values.set(key, String(Number(values.get(key) ?? 0) + 1));
      return 1;
    },
    mget: async (...keys: string[]) =>
      keys.map((key) => values.get(key) ?? null),
    sadd: async (key: string, member: string) => {
      sets.set(key, (sets.get(key) ?? new Set()).add(member));
      return 1;
    },
    smembers: async (key: string) => [...(sets.get(key) ?? [])],
    unlink: async (key: string) =>
      Number(values.delete(key) || sets.delete(key)),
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

/** A minimal real service, with the protected helpers a subclass would use. */
export class RecordService extends BaseService<Row> {
  requireOne(id: string, organizationId: string): Promise<Row> {
    return this.findOneWithOrganization(id, organizationId);
  }
}

const containsKey = (value: unknown, key: string): boolean =>
  typeof value === 'object' &&
  value !== null &&
  Object.entries(value).some(
    ([name, child]) => name === key || containsKey(child, key),
  );

/** What the real database refuses and the in-memory tables would let by. */
function assertDatabaseAccepts(statement: string, args: Row): void {
  // API keys have no `isDeleted` column.
  if (statement.startsWith('apiKey.') && containsKey(args.where, 'isDeleted'))
    throw new Error('Unknown argument `isDeleted`');
  if (Object.values((args.data ?? {}) as Row).includes(undefined))
    throw new Error('Unknown argument: undefined');
}

/**
 * Real BaseService subclasses over in-memory tables, with the real cache
 * services on an in-memory Redis.
 */
export function createRecords() {
  const tables = createInMemoryTables({
    defaults: { ingredient: { scope: 'USER', status: 'DRAFT' } },
    relations: {
      ingredient: {
        metadata: { from: 'metadataId', table: 'metadata', to: 'id' },
      },
      metadata: {
        prompt: { from: 'promptId', table: 'prompt', to: 'id' },
      },
    },
  });
  const database = {
    /** Every query sent, with its arguments. */
    queries: [] as Array<{ args: Row; statement: string }>,
    /** Runs before each query; throw to make the database refuse it. */
    onQuery: async (_statement: string): Promise<void> => {},
  };
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      onQuery: async (statement, args) => {
        assertDatabaseAccepts(statement, args);
        database.queries.push({ args, statement });
        await database.onQuery(statement);
      },
    }) as object,
  );
  const log = {
    errors: [] as string[],
    warnings: [] as Array<[string, unknown]>,
    lines: [] as string[],
  };
  const logger = createMockLogger({
    error: (message: string) => log.errors.push(message),
    log: (message: string) => log.lines.push(message),
    warn: (message: string, context: unknown) =>
      log.warnings.push([message, context]),
  });
  const client = {
    instance: createRedis(),
    isReady: true,
  } as unknown as CacheClientService;
  const cache = new CacheService(
    client,
    new CacheTagsService(client, logger),
    logger,
  );
  const serviceFor = (model: string): RecordService =>
    new RecordService(prisma, model, logger, undefined, cache);

  return {
    cache,
    database,
    log,
    logger,
    prisma,
    serviceFor,
    tables,
    /** Puts a row in a table behind the services' back. */
    add: (model: string, values: Row = {}): Row => tables.insert(model, values),
    rows: (model: string): Row[] => tables.table(model),
  };
}
