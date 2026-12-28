import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { WorkflowInitiatingActor } from '@api/authorization/brand-access/workflow-actor.util';
import { AgentMemoriesService } from '@api/collections/agent-memories/services/agent-memories.service';
import { AgentMemoryCaptureService } from '@api/collections/agent-memories/services/agent-memory-capture.service';
import { BrandMemoryService } from '@api/collections/brand-memory/services/brand-memory.service';
import { ContextEmbeddingWriteService } from '@api/collections/contexts/services/context-embedding-write.service';
import { ContextsService } from '@api/collections/contexts/services/contexts.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { MemberRole } from '@genfeedai/contracts';
import type { ContextEmbeddingJobData } from '@genfeedai/contracts/queue';
import { PRISMA_MODEL_METADATA, type Prisma } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { tenantModelsFromMetadata } from '@libs/prisma/discover-tenant-models';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { assertTenantScopedQuery } from '@libs/prisma/tenant-guard';

export const ORG = 'org-1';
export const OTHER_ORG = 'org-2';
export const BRAND = 'brand-1';
export const OTHER_BRAND = 'brand-of-org-2';
export const AUTHOR = 'user-1';
export const TEAMMATE = 'user-2';
const EMBEDDING_MODEL = 'embedding-model';

const TENANT_MODELS: ReadonlySet<string> = new Set(
  tenantModelsFromMetadata(PRISMA_MODEL_METADATA).map(({ model }) => model),
);

/** Each query passes the tenant guard of the hosted product first. */
const guardTenant = (statement: string, args: Row): void => {
  const [table, operation] = statement.split('.');
  assertTenantScopedQuery({
    args,
    isCloud: true,
    model: table.charAt(0).toUpperCase() + table.slice(1),
    operation,
    tenantModelNames: TENANT_MODELS,
  });
};

/** A signed-in person, as the app hands them to the services. */
const actor = (userId: string = AUTHOR): WorkflowInitiatingActor => ({
  isApiKey: false,
  organizationId: ORG,
  scopes: [],
  userId,
});

/**
 * One organization with an owner, a teammate and a brand. The memories, the
 * capture that spreads them, the brand's daily insights, its knowledge library
 * and the access checks are the real services on in-memory tables. Only the
 * embedding model and its queue are fakes.
 */
export function createAgentMemoriesWorld() {
  const failures = new Map<string, Error>();
  const queued: ContextEmbeddingJobData[] = [];
  const queue = { isDown: false };
  const hooks = {
    /** The entries whose knowledge source is out of date or not to be used. */
    ineligible: new Set<unknown>(),
    /** Runs before each query, as `contextEntry.create`. */
    onQuery: (_statement: string): void => {},
  };
  const tables = createInMemoryTables({
    defaults: {
      agentMemory: { promotedSkillId: null, tags: [] },
      contextEmbeddingJob: { status: 'PENDING' },
    },
    relations: {
      contextEmbeddingJob: {
        contextEntry: {
          from: 'contextEntryId',
          table: 'contextEntry',
          to: 'id',
        },
      },
      agentMemory: { user: { from: 'userId', table: 'user', to: 'id' } },
      organization: {
        apiKeys: {
          from: 'id',
          isMany: true,
          table: 'apiKey',
          to: 'organizationId',
        },
      },
      member: {
        brands: { from: 'id', isMany: true, table: 'brand', to: 'assignedTo' },
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
        role: { from: 'roleId', table: 'role', to: 'id' },
      },
    },
    unique: {
      agentMemoryRevision: ['organizationId', 'memoryId', 'revision'],
      contextEmbeddingJob: ['contextEntryId', 'generation'],
    },
  });
  const rows = (name: string): readonly Row[] => tables.table(name);
  const live = (name: string): Row[] =>
    tables.table(name).filter((row) => row.isDeleted === false);

  /** The row locks, the memory's fingerprint and the library's entry count. */
  const answerSql = async ({ sql, values }: Prisma.Sql): Promise<unknown> => {
    if (sql.includes('AS "hash"')) {
      const [id, organizationId] = values;
      return live('agentMemory')
        .filter((row) => row.id === id && row.organizationId === organizationId)
        .map(({ content, currentRevisionId }) => ({
          content,
          currentRevisionId,
          hash: `hash of ${content}`,
          id,
        }));
    }
    if (sql.includes('FOR UPDATE')) return [];
    if (sql.includes('AS "eligible"'))
      return [{ eligible: !hooks.ineligible.has(values.at(-2)) }];
    if (sql.includes('SELECT e."id" FROM "context_entries" e')) {
      const [organizationId, contextBaseId] = values;
      const after = values.length > 3 ? String(values[2]) : '';
      return live('contextEntry')
        .filter(
          (row) =>
            row.organizationId === organizationId &&
            row.contextBaseId === contextBaseId &&
            row.embeddingStoredGeneration !== row.embeddingGeneration &&
            String(row.id) > after,
        )
        .map(({ id }) => ({ id: String(id) }))
        .sort((left, right) => (left.id < right.id ? -1 : 1))
        .slice(0, Number(values.at(-1)));
    }
    throw new Error(`Unexpected query ${sql}`);
  };
  const methods = (client: unknown): Row => ({
    $executeRaw: async ({ sql, values }: Prisma.Sql) => {
      const base = live('contextBase').find(({ id }) => values.includes(id));
      if (!sql.includes("ARRAY['entryCount']") || !base)
        throw new Error(`Unexpected statement ${sql}`);
      const data = base.data as Row;
      const change = Number(values.find((value) => typeof value === 'number'));
      const entryCount =
        Number(data.entryCount ?? 0) +
        (sql.includes('::int - ') ? -change : change);
      const { contextBase } = client as {
        contextBase: { update: (args: Row) => Promise<Row> };
      };
      await contextBase.update({
        data: { data: { ...data, entryCount: Math.max(0, entryCount) } },
        where: { id: base.id, organizationId: base.organizationId },
      });
      return 1;
    },
    $queryRaw: answerSql,
  });
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      methods,
      onQuery: (statement, args) => {
        guardTenant(statement, args);
        hooks.onQuery(statement);
        const failure = failures.get(statement);
        if (failure) throw failure;
      },
    }) as object,
  );
  const warnings: unknown[] = [];
  const logger = createMockLogger({
    warn: (message: unknown) => warnings.push(message),
  });
  const model = {
    selectModel: async () => EMBEDDING_MODEL,
  } as unknown as ConstructorParameters<typeof ContextsService>[2];
  const writer = new ContextEmbeddingWriteService(
    prisma,
    new BrandAccessService(prisma),
    model,
    {
      enqueue: async (job: ContextEmbeddingJobData) => {
        if (queue.isDown) throw new Error('Redis is away');
        queued.push(job);
      },
    } as unknown as ConstructorParameters<
      typeof ContextEmbeddingWriteService
    >[3],
    logger,
  );
  const memories = new AgentMemoriesService(prisma, logger);
  const brandMemory = new BrandMemoryService(prisma, logger);
  const capture = new AgentMemoryCaptureService(
    memories,
    new ContextsService(prisma, logger, model, writer),
    brandMemory,
    logger,
    writer,
  );

  tables.insert('role', { id: 'owner', key: MemberRole.OWNER });
  tables.insert('organization', { id: ORG });
  tables.insert('organization', { id: OTHER_ORG });
  tables.insert('brand', { id: BRAND, organizationId: ORG });
  tables.insert('brand', { id: OTHER_BRAND, organizationId: OTHER_ORG });
  for (const id of [AUTHOR, TEAMMATE]) {
    tables.insert('user', { email: `${id}@example.com`, id, name: id });
    tables.insert('member', {
      isActive: true,
      organizationId: ORG,
      roleId: 'owner',
      userId: id,
    });
  }

  type CapturePayload = Parameters<AgentMemoryCaptureService['capture']>[2];
  const as = <T>(organizationId: string, work: () => Promise<T>): Promise<T> =>
    runWithTenantContext({ organizationId }, work);
  return {
    actor,
    as,
    brandInsights: () => as(ORG, () => brandMemory.getInsights(ORG, BRAND)),
    /** Saves a memory the way a signed-in person does. */
    capture: (payload: CapturePayload, userId: string = AUTHOR) =>
      as(ORG, () =>
        capture.capture(userId, ORG, payload, {
          actor: actor(userId),
          origin: 'ACTOR',
        }),
      ),
    captureWith: (
      payload: CapturePayload,
      authority: Parameters<AgentMemoryCaptureService['capture']>[3],
    ) => as(ORG, () => capture.capture(AUTHOR, ORG, payload, authority)),
    failures,
    hooks,
    live,
    memories,
    prisma,
    queue,
    queued,
    row: (name: string, id: unknown): Row => {
      const found = tables.table(name).find((row) => row.id === id);
      if (!found) throw new Error(`No ${name} ${id}`);
      return found;
    },
    rows,
    seed: (name: string, columns: Row): Row => tables.insert(name, columns),
    warnings,
    writer,
  };
}
