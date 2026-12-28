import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { KnowledgeActor } from '@api/collections/contexts/interfaces/knowledge-actor.interface';
import { ContextEmbeddingWriteService } from '@api/collections/contexts/services/context-embedding-write.service';
import { KnowledgeCaptureService } from '@api/collections/contexts/services/knowledge-capture.service';
import { KnowledgeEmbeddingCompletionService } from '@api/collections/contexts/services/knowledge-embedding-completion.service';
import { KnowledgeRecordsService } from '@api/collections/contexts/services/knowledge-records.service';
import { KnowledgeRefreshService } from '@api/collections/contexts/services/knowledge-refresh.service';
import { KnowledgeSourceIngestService } from '@api/collections/contexts/services/knowledge-source-ingest.service';
import { KnowledgeSourceIngestWorkflowService } from '@api/collections/contexts/services/knowledge-source-ingest-workflow.service';
import { KnowledgeTranscriptIngestService } from '@api/collections/contexts/services/knowledge-transcript-ingest.service';
import { executeEntryCount } from '@api/collections/contexts/utils/entry-count.testing';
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
import type { ContextEmbeddingJobData } from '@genfeedai/contracts/queue';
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
 * of a source, its ingestion and the access checks are the real services on
 * in-memory tables. The queues in Redis and the embedding model are fakes, and
 * `embed` stands in for the worker that stores the embeddings.
 */
export function createKnowledgeWorld() {
  const failures = new Map<string, Error>();
  /** The runs in Redis by job id, and the cron schedules. */
  const runs = new Map<string, QueuedRun>();
  const redis = { isDown: false, schedules: new Set<string>() };
  /** The chunks handed to the embedding worker. */
  const embeddings: ContextEmbeddingJobData[] = [];
  const organization = {
    from: 'organizationId',
    table: 'organization',
    to: 'id',
  };
  const brand = { from: 'brandId', table: 'brand', to: 'id' };
  const tables = createInMemoryTables({
    defaults: {
      contextEmbeddingJob: { dimension: 1024, status: 'PENDING' },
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
      contextEmbeddingJob: {
        contextEntry: {
          from: 'contextEntryId',
          table: 'contextEntry',
          to: 'id',
        },
      },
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
      contextEmbeddingJob: ['contextEntryId', 'generation'],
      contextEntry: ['knowledgeEmbeddingManifestId', 'knowledgeChunkIndex'],
      knowledgeEmbeddingManifest: [
        { columns: ['versionId', 'generation'] },
        { columns: ['versionId', 'admissionExecutionId'] },
      ],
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
  const rows = (name: string): readonly Row[] => tables.table(name);
  const live = (name: string): Row[] =>
    tables.table(name).filter((row) => row.isDeleted === false);
  const row = (name: string, id: unknown): Row => {
    const found = rows(name).find((other) => other.id === id);
    if (!found) throw new Error(`No ${name} ${id}`);
    return found;
  };

  /** The locks, whether a version is still valid, and its embedded chunks. */
  const answerSql = async (
    query: Prisma.Sql | TemplateStringsArray,
  ): Promise<unknown> => {
    if (!('sql' in query)) {
      const sql = query.join('?');
      if (sql.includes('pg_advisory_xact_lock')) return [];
      throw new Error(`Unexpected query ${sql}`);
    }
    const { sql, values } = query;
    if (sql.includes('AS "valid"')) {
      const { expiresAt } = row('knowledgeSourceVersion', values[0]);
      return [{ valid: !expiresAt || (expiresAt as Date) > new Date() }];
    }
    if (sql.includes('COUNT(*)::int AS "count"')) {
      const [, manifestId, generation] = values;
      const stored = live('contextEmbeddingJob').filter((job) => {
        const entry = row('contextEntry', job.contextEntryId);
        return (
          entry.knowledgeEmbeddingManifestId === manifestId &&
          entry.embeddingStoredGeneration === generation &&
          job.generation === generation &&
          job.status === 'SUCCEEDED'
        );
      });
      return [{ count: stored.length }];
    }
    if (sql.includes('SELECT "id" FROM "context_entries"'))
      return live('contextEntry')
        .filter((entry) => entry.knowledgeSourceVersionId === values[2])
        .map(({ id }) => ({ id }));
    if (sql.includes('FOR UPDATE') || sql.includes('set_config')) return [];
    throw new Error(`Unexpected query ${sql}`);
  };
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      methods: (client) => ({
        $executeRaw: executeEntryCount(client),
        $queryRaw: answerSql,
      }),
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
  const model = {
    selectModel: async () => 'embedding-model',
  } as unknown as CompletionArgs[2];
  const embeddingQueue = {
    enqueueMany: async (jobs: ContextEmbeddingJobData[]) => {
      assertRedis();
      embeddings.push(...jobs);
    },
  } as unknown as CompletionArgs[3];
  const completion = new KnowledgeEmbeddingCompletionService(
    prisma,
    new ContextEmbeddingWriteService(
      prisma,
      access,
      model,
      embeddingQueue,
      logger,
    ),
    model,
    embeddingQueue,
  );
  const records = new KnowledgeRecordsService(prisma, access, completion);
  type IngestArgs = ConstructorParameters<
    typeof KnowledgeSourceIngestWorkflowService
  >;
  type TranscriptArgs = ConstructorParameters<
    typeof KnowledgeTranscriptIngestService
  >;
  const ingestion = new KnowledgeSourceIngestService(
    prisma,
    access,
    records,
    completion,
    // Published captions only: what transcribes audio, and bills it, is absent.
    new KnowledgeTranscriptIngestService(
      prisma,
      {} as unknown as TranscriptArgs[1],
      {} as unknown as TranscriptArgs[2],
      {} as unknown as TranscriptArgs[3],
      logger,
    ),
  );
  const ingest = new KnowledgeSourceIngestWorkflowService(
    ingestion,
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
    /** Ends every embedding that is due, the way its worker would. */
    embed: (status: 'FAILED' | 'SUCCEEDED' = 'SUCCEEDED'): Promise<void> =>
      runWithTenantContext({ organizationId: ORG }, async () => {
        const due = live('contextEmbeddingJob').filter(
          (job) => job.status === 'PENDING',
        );
        for (const job of due) {
          job.status = status;
          if (status === 'SUCCEEDED')
            row('contextEntry', job.contextEntryId).embeddingStoredGeneration =
              job.generation;
        }
        for (const { generation, id, organizationId } of due)
          await completion.completeWhenSettled({
            generation: Number(generation),
            jobId: String(id),
            organizationId: String(organizationId),
          });
      }),
    embeddings,
    failures,
    /** The steps of an ingestion, as its workflow runs them for a tenant. */
    ingest: <T>(work: (service: KnowledgeSourceIngestService) => T): T =>
      runWithTenantContext({ organizationId: ORG }, () => work(ingestion)),
    live,
    redis,
    row,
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
