import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { KnowledgeActor } from '@api/collections/contexts/interfaces/knowledge-actor.interface';
import { KnowledgeCaptureService } from '@api/collections/contexts/services/knowledge-capture.service';
import { KnowledgeEmbeddingCompletionService } from '@api/collections/contexts/services/knowledge-embedding-completion.service';
import { KnowledgeRecordsService } from '@api/collections/contexts/services/knowledge-records.service';
import { KnowledgeRefreshService } from '@api/collections/contexts/services/knowledge-refresh.service';
import { KnowledgeSourceIngestWorkflowService } from '@api/collections/contexts/services/knowledge-source-ingest-workflow.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { guardTenant } from '@api/shared/testing/guard-tenant';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  KnowledgeProcessingState,
  KnowledgeRefreshRunStatus,
  KnowledgeRetentionState,
  KnowledgeRetrievalState,
  MemberRole,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';

export const ORG = 'org-1';
export const BRAND = 'brand-1';
export const ADMIN = 'user-admin';
export const MEMBER = 'user-member';
export const STRANGER = 'user-of-org-2';
const OTHER_ORG = 'org-2';

type QueueArgs = ConstructorParameters<typeof WorkflowExecutionQueueService>;
type QueuedRun = { inputValues: unknown; jobId: string; state: string };

/**
 * An organization with an admin and a plain member of one brand, and a
 * stranger in another organization. Capturing, the stored records, the refresh
 * of a source, the queueing of its ingestion and the access checks are the real
 * services on in-memory tables. Only the queue in Redis is a fake.
 */
export function createKnowledgeCaptureWorld() {
  const failures = new Map<string, Error>();
  /** The runs in Redis by job id, and the cron schedules. */
  const runs = new Map<string, QueuedRun>();
  const redis = { isDown: false, schedules: new Set<string>() };
  const organization = {
    from: 'organizationId',
    table: 'organization',
    to: 'id',
  };
  const brand = { from: 'brandId', table: 'brand', to: 'id' };
  const tables = createInMemoryTables({
    defaults: {
      knowledgeSource: {
        consecutiveFailures: 0,
        isRefreshEnabled: false,
        isVisible: true,
      },
      knowledgeSourceVersion: {
        embeddingGeneration: 1,
        isCurrent: true,
        processingState: KnowledgeProcessingState.QUEUED,
        retentionState: KnowledgeRetentionState.RETAINED,
        retrievalState: KnowledgeRetrievalState.ACTIVE,
      },
    },
    relations: {
      knowledgeSource: { brand, organization },
      knowledgeSourceVersion: {
        source: { from: 'sourceId', table: 'knowledgeSource', to: 'id' },
      },
      knowledgeSpace: { brand, organization },
      member: {
        brands: { from: 'id', isMany: true, table: 'brand', to: 'assignedTo' },
        organization,
        role: { from: 'roleId', table: 'role', to: 'id' },
      },
    },
    unique: {
      knowledgeCaptureRequest: ['organizationId', 'idempotencyKey'],
      knowledgeSourceRefreshRun: [
        { columns: ['organizationId', 'sourceId', 'tickKey'] },
        {
          columns: ['organizationId', 'sourceId'],
          where: {
            isDeleted: false,
            status: {
              in: [
                KnowledgeRefreshRunStatus.QUEUED,
                KnowledgeRefreshRunStatus.PROCESSING,
              ],
            },
          },
        },
      ],
      knowledgeSourceVersion: [
        { columns: ['sourceId', 'version'] },
        { columns: ['sourceId'], where: { isCurrent: true } },
      ],
    },
  });
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      methods: {
        // The locks, and whether a version has not expired yet.
        $queryRaw: async (query: Prisma.Sql | TemplateStringsArray) => {
          const sql = 'sql' in query ? query.sql : query.join('?');
          if (sql.includes('pg_advisory_xact_lock')) return [];
          if (sql.includes('AS "valid"')) return [{ valid: true }];
          throw new Error(`Unexpected query ${sql}`);
        },
      },
      onQuery: (statement, args) => {
        guardTenant(statement, args);
        const failure = failures.get(statement);
        if (failure) throw failure;
      },
    }) as object,
  );
  const logger = createMockLogger();
  const access = new BrandAccessService(prisma);

  const assertRedis = (): void => {
    if (redis.isDown) throw new Error('Redis is away');
  };
  const jobOf = (run: QueuedRun) => ({
    getState: async () => run.state,
    id: run.jobId,
    remove: async () => runs.delete(run.jobId),
  });
  const interactive = {
    add: async (
      _name: string,
      { systemRun }: { systemRun: { input: Row } },
      { jobId }: { jobId: string },
    ) => {
      assertRedis();
      const { inputValues } = systemRun.input;
      const run = { inputValues, jobId, state: 'waiting' };
      runs.set(jobId, run);
      return jobOf(run);
    },
    getJob: async (jobId: string) => {
      assertRedis();
      const run = runs.get(jobId);
      return run && jobOf(run);
    },
    removeJobScheduler: async (id: string) => redis.schedules.delete(id),
  } as unknown as QueueArgs[0];
  const otherQueue = {} as unknown as QueueArgs[0];
  const queue = new WorkflowExecutionQueueService(
    interactive,
    otherQueue,
    otherQueue,
    otherQueue,
    otherQueue,
    logger,
    {} as unknown as QueueArgs[6],
  );
  type CompletionArgs = ConstructorParameters<
    typeof KnowledgeEmbeddingCompletionService
  >;
  const completion = new KnowledgeEmbeddingCompletionService(
    prisma,
    {} as unknown as CompletionArgs[1],
    {} as unknown as CompletionArgs[2],
    {} as unknown as CompletionArgs[3],
  );
  const records = new KnowledgeRecordsService(prisma, access, completion);
  type IngestArgs = ConstructorParameters<
    typeof KnowledgeSourceIngestWorkflowService
  >;
  const ingest = new KnowledgeSourceIngestWorkflowService(
    {} as unknown as IngestArgs[0],
    queue,
    {} as unknown as IngestArgs[2],
    prisma,
    access,
  );
  const service = new KnowledgeCaptureService(
    records,
    ingest,
    new KnowledgeRefreshService(
      prisma,
      records,
      ingest,
      logger,
      completion,
      undefined,
      queue,
    ),
  );

  for (const key of [MemberRole.ADMIN, MemberRole.USER])
    tables.insert('role', { id: key, key });
  for (const [userId, organizationId, roleId] of [
    [ADMIN, ORG, MemberRole.ADMIN],
    [MEMBER, ORG, MemberRole.USER],
    [STRANGER, OTHER_ORG, MemberRole.ADMIN],
  ]) {
    tables.insert('user', { id: userId });
    tables.insert('member', {
      id: `member ${userId}`,
      isActive: true,
      organizationId,
      roleId,
      userId,
    });
  }
  tables.insert('organization', { id: ORG });
  tables.insert('organization', { id: OTHER_ORG });
  tables.insert('brand', {
    assignedTo: `member ${MEMBER}`,
    id: BRAND,
    organizationId: ORG,
  });

  const rows = (name: string): readonly Row[] => tables.table(name);
  return {
    /** Runs `work` as a signed-in person who works on the brand. */
    as: <T>(
      userId: string,
      work: (service: KnowledgeCaptureService, actor: KnowledgeActor) => T,
    ): T => {
      const organizationId = userId === STRANGER ? OTHER_ORG : ORG;
      return runWithTenantContext({ organizationId }, () =>
        work(service, {
          organizationId,
          userId,
          ...(userId === STRANGER ? {} : { brandId: BRAND }),
        }),
      );
    },
    failures,
    redis,
    row: (name: string, id: unknown): Row => {
      const found = rows(name).find((row) => row.id === id);
      if (!found) throw new Error(`No ${name} ${id}`);
      return found;
    },
    rows,
    /** What waits in Redis for a worker. */
    get waiting(): QueuedRun[] {
      return [...runs.values()].filter(({ state }) => state === 'waiting');
    },
    /** Ends every run that waits, the way a worker would. */
    endRuns: (state: 'completed' | 'failed'): void => {
      for (const run of runs.values()) run.state = state;
    },
    seed: (name: string, columns: Row): Row => tables.insert(name, columns),
  };
}
