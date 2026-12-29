import { BrandRelocationService } from '@api/collections/brands/services/brand-relocation.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ModuleRef } from '@nestjs/core';

/** The table a row lock is taken on. */
const LOCKED_TABLE = /FROM "(\w+)" WHERE "id" = /;

export const BRAND = 'brand-moving';
export const SPARE_BRAND = 'brand-spare';
export const SOURCE = 'org-source';
export const DEST = 'org-destination';
export const USER = 'user-1';

export const operator = { isSuperAdmin: true, userId: USER };
export const person = { isSuperAdmin: false, userId: USER };

type RawSql = TemplateStringsArray | { sql: string; values: unknown[] };

const LOCKED_TABLES: Record<string, string> = {
  brands: 'brand',
  content_learning_accounts: 'contentLearningAccount',
  organizations: 'organization',
};

/**
 * Two organizations, the brand that moves and one that stays, over in-memory
 * tables. Raw SQL has no engine here: row and advisory locks answer from the
 * tables, and the catalog reads answer what the test says the database holds.
 */
export function createRelocationWorld() {
  const tables = createInMemoryTables({
    defaults: {
      brand: { isActive: true },
      member: { isActive: true },
      personaGrant: { revokedAt: null },
      workflow: {
        isScheduleEnabled: false,
        schedule: null,
        scheduleInitiatingActor: null,
      },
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
        role: { from: 'roleId', table: 'role', to: 'id' },
      },
      postProviderPublishReceipt: {
        post: { from: 'postId', table: 'post', to: 'id' },
      },
      workflowExecution: {
        workflow: { from: 'workflowId', table: 'workflow', to: 'id' },
      },
      workflowExecutionReadScope: {
        batchChildVersion: {
          from: 'batchChildVersionId',
          table: 'workflowVersion',
          to: 'id',
        },
        execution: {
          from: 'executionId',
          table: 'workflowExecution',
          to: 'id',
        },
        proactiveStrategy: {
          from: 'proactiveStrategyId',
          table: 'agentStrategy',
          to: 'id',
        },
        proactiveThread: {
          from: 'proactiveThreadId',
          table: 'agentThread',
          to: 'id',
        },
      },
      workflowNodeContinuation: {
        execution: {
          from: 'executionId',
          table: 'workflowExecution',
          to: 'id',
        },
      },
      workflowVersion: {
        workflow: { from: 'workflowId', table: 'workflow', to: 'id' },
      },
    },
    unique: {
      brand: ['slug'],
      socialConversation: [
        'organizationId',
        'platform',
        'externalConversationId',
      ],
    },
  });

  /** What only the database itself can answer, and faults to inject. */
  const database: {
    /** Runs as a transaction starts, as a concurrent writer would. */
    beforeTransaction?: () => void;
    /** Thrown once the work of a transaction is done, as at commit. */
    commitError?: Error;
    /** Runs before each query; throw to make it fail. */
    onQuery?: (statement: string) => void;
    dualKeyedTables: Row[];
    orgOnlyChildren: Row[];
    orphans: number;
    hasOpenHold: boolean;
    hasRetainedHistory: boolean;
  } = {
    dualKeyedTables: [],
    hasOpenHold: false,
    hasRetainedHistory: false,
    orgOnlyChildren: [],
    orphans: 0,
  };
  /** Queries and raw statements, in order. */
  const statements: string[] = [];
  /** Commits, queue removals and cache drops, in order. */
  const events: string[] = [];
  const transactionOptions: Row[] = [];

  const hasAvailableBrands = (name: string) => ({
    id: {
      in: tables
        .table(name)
        .filter(
          (row) => (row.availableBrandIds as string[] | undefined)?.length,
        )
        .map((row) => row.id),
    },
  });

  const client = createInMemoryPrisma(tables, {
    methods: {
      $executeRaw: async (query: TemplateStringsArray) => {
        statements.push(query.join('?').trim());
        return 0;
      },
      $queryRaw: async (query: RawSql, ...bound: unknown[]) => {
        const sql = 'sql' in query ? query.sql : query.join('?');
        const values = 'sql' in query ? query.values : bound;
        statements.push(sql.trim());
        if (sql.includes('pg_advisory_xact_lock')) return [];
        if (sql.includes('AS retained'))
          return [{ retained: database.hasRetainedHistory }];
        if (sql.includes('hasOpenHold'))
          return [{ hasOpenHold: database.hasOpenHold }];
        if (sql.includes('pg_constraint')) return database.orgOnlyChildren;
        if (sql.includes('information_schema')) return database.dualKeyedTables;
        if (sql.includes('COUNT(*)')) return [{ n: database.orphans }];
        const locked = LOCKED_TABLE.exec(sql)?.[1];
        if (!locked) throw new Error(`Unknown raw query: ${sql}`);
        return tables
          .table(LOCKED_TABLES[locked])
          .filter((row) => row.id === values[0] && !row.isDeleted);
      },
    },
    onQuery: (statement, args) => {
      statements.push(statement);
      database.onQuery?.(statement);
      // The fake has no `isEmpty`: name the rows with a brand list instead.
      const where = args.where as { OR?: Row[] } | undefined;
      if (where?.OR?.[1] && 'availableBrandIds' in where.OR[1])
        where.OR = [
          where.OR[0],
          hasAvailableBrands(statement.split('.')[0] as string),
        ];
      // Nor `NOT`, which here only skips rows that have no actor to clear.
      if (statement === 'agentStrategy.updateMany')
        delete (args.where as Row).NOT;
      // Nor `disconnect`: unassign the brand from those members.
      const data = args.data as Row | undefined;
      if (statement === 'brand.update' && data?.members) {
        const { disconnect } = data.members as { disconnect: Row[] };
        for (const brand of tables.table('brand'))
          if (disconnect.some(({ id }) => id === brand.assignedMemberId))
            brand.assignedMemberId = null;
        delete data.members;
      }
    },
  }) as PrismaService;

  const prisma = new Proxy(client, {
    get: (target, property) => {
      if (property !== '$transaction')
        return Reflect.get(target, property) as unknown;
      return async (
        work: (tx: unknown) => Promise<unknown>,
        options: Row = {},
      ) => {
        transactionOptions.push(options);
        database.beforeTransaction?.();
        const result = await target.$transaction(async (tx) => {
          const done = await work(tx);
          if (database.commitError) throw database.commitError;
          return done;
        });
        events.push('committed');
        return result;
      };
    },
  });

  const logger = createMockLogger();
  const invalidated: string[] = [];
  const cache: { error?: Error } = {};
  const scheduler: { error?: Error; isRegistered: boolean } = {
    isRegistered: true,
  };
  const drop = async (...keys: string[]) => {
    if (cache.error) throw cache.error;
    invalidated.push(...keys);
  };

  const service = new BrandRelocationService(
    prisma,
    logger,
    {
      invalidate: drop,
      invalidateByTags: async (tags: string[]) => drop(...tags),
    } as unknown as CacheInvalidationService,
    {
      invalidateForOrganization: async (organizationId: string) =>
        drop(`access:${organizationId}`),
    } as unknown as AccessBootstrapCacheService,
    {
      get: () => {
        if (!scheduler.isRegistered) throw new Error('not registered');
        return {
          unscheduleWorkflow: async (workflowId: string) => {
            if (scheduler.error) throw scheduler.error;
            events.push(`unschedule ${workflowId}`);
          },
        };
      },
    } as unknown as ModuleRef,
  );

  for (const id of [SOURCE, DEST]) tables.insert('organization', { id });
  tables.insert('brand', {
    id: BRAND,
    organizationId: SOURCE,
    slug: 'moving',
  });
  tables.insert('brand', {
    id: SPARE_BRAND,
    organizationId: SOURCE,
    slug: 'spare',
  });
  for (const key of ['owner', 'admin', 'user'])
    tables.insert('role', { id: key, key });
  for (const [id, organizationId] of [
    ['member-source', SOURCE],
    ['member-destination', DEST],
  ])
    tables.insert('member', {
      currentBrandId: null,
      id,
      organizationId,
      roleId: 'owner',
      userId: USER,
    });

  const row = (name: string, id: string): Row => {
    const found = tables.table(name).find((entry) => entry.id === id);
    if (!found) throw new Error(`No ${name} ${id}`);
    return found;
  };

  return {
    cache,
    database,
    events,
    invalidated,
    logger,
    move: (
      actor: Parameters<typeof service.relocateToOrganization>[2] = operator,
    ) => service.relocateToOrganization(BRAND, { organizationId: DEST }, actor),
    preview: (
      actor: Parameters<typeof service.previewRelocation>[2] = operator,
    ) => service.previewRelocation(BRAND, DEST, actor),
    row,
    rows: (name: string): Row[] => tables.table(name),
    scheduler,
    /** A row of the moving brand in its first organization. */
    seed: (name: string, entry: Row) =>
      tables.insert(name, {
        brandId: BRAND,
        organizationId: SOURCE,
        ...entry,
      }),
    service,
    /** Everything stored in the given tables. */
    snapshot: (...names: string[]) =>
      structuredClone(names.map((name) => tables.table(name))),
    statements,
    transactionOptions,
  };
}
