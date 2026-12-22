import {
  AGENT_RUN_STOPPED_STATES,
  type WorkflowExecutionRecord,
} from '@api/collections/agent-threads/utils/agent-thread-run-state.util';
import { scopedWhere } from '@api/index';
import type { AgentThreadSnapshotDocument } from '@api/services/agent-threading/schemas/agent-thread-snapshot.schema';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  AGENT_RUNTIME_ACTIVE_STATES,
  AGENT_RUNTIME_SOURCE_STATES,
  type AgentRuntimeState,
  AgentThreadStatus,
  IngredientCategory,
} from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/**
 * What the thread list reads for a page of threads: one row per thread, and only
 * the columns and snapshot keys a list row is built from. A snapshot's `data`
 * holds the whole timeline with its event payloads, so the list never loads it.
 * The run list also picks its candidate threads here, in the database.
 */

const LIST_THUMB_INGREDIENT_CATEGORIES: IngredientCategory[] = [
  IngredientCategory.AVATAR,
  IngredientCategory.GIF,
  IngredientCategory.IMAGE,
  IngredientCategory.IMAGE_EDIT,
];

/** Newest pictures per thread that a reply's picture is matched against. */
const THREAD_ASSET_CANDIDATE_LIMIT = 10;

function sourceStatusesMeaning(
  states: ReadonlySet<AgentRuntimeState>,
): string[] {
  return [...AGENT_RUNTIME_SOURCE_STATES]
    .filter(([, state]) => states.has(state))
    .map(([status]) => status);
}

const LIVE_SOURCE_STATUSES = sourceStatusesMeaning(AGENT_RUNTIME_ACTIVE_STATES);
const STOPPED_SOURCE_STATUSES = sourceStatusesMeaning(AGENT_RUN_STOPPED_STATES);

export type ThreadAssetCandidate = {
  createdAt: string;
  thumbnailUrl?: string;
  url: string;
};

export const readThreadListSnapshots = traced(
  'readThreadListSnapshots',
  async (
    prisma: PrismaService,
    organizationId: string,
    threadIds: string[],
  ): Promise<Map<string, AgentThreadSnapshotDocument>> => {
    // The timeline is only the preview fallback: its newest assistant entry is
    // read for threads whose last reply has no text.
    // sql-risk-audit: ignore raw-sql-review -- projects snapshot JSON keys Prisma cannot select; organization and thread ids are bound parameters.
    const rows = await prisma.$queryRaw<
      (Record<string, unknown> & { threadId: string })[]
    >(Prisma.sql`
    SELECT "threadId",
      "data" -> 'activeRun' AS "activeRun",
      "data" -> 'lastAssistantMessage' AS "lastAssistantMessage",
      "data" -> 'lastSequence' AS "lastSequence",
      "data" -> 'latestProposedPlan' AS "latestProposedPlan",
      "data" -> 'pendingApprovals' AS "pendingApprovals",
      "data" -> 'pendingInputRequests' AS "pendingInputRequests",
      "data" -> 'updatedAt' AS "updatedAt",
      CASE
        WHEN COALESCE("data" #>> '{lastAssistantMessage,content}', '') !~ '\\S'
        THEN (
          SELECT entry
          FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof("data" -> 'timeline') = 'array'
              THEN "data" -> 'timeline' ELSE '[]'::jsonb END
          ) WITH ORDINALITY AS timeline(entry, position)
          WHERE entry ->> 'kind' = 'assistant'
            AND entry ->> 'detail' ~ '\\S'
          ORDER BY position DESC
          LIMIT 1
        )
      END AS "previewEntry"
    FROM "agent_thread_snapshots"
    WHERE "organizationId" = ${organizationId}
      AND "isDeleted" = false
      AND "threadId" IN (${Prisma.join(threadIds)})`);

    return new Map(
      rows.map(({ previewEntry, threadId, ...keys }) => [
        threadId,
        {
          ...Object.fromEntries(
            Object.entries(keys).filter(([, value]) => value !== null),
          ),
          threadId,
          timeline: previewEntry ? [previewEntry] : [],
        } as unknown as AgentThreadSnapshotDocument,
      ]),
    );
  },
);

/** Each thread's newest execution, however many runs the other threads have. */
export const readLatestThreadExecutions = traced(
  'readLatestThreadExecutions',
  async (
    prisma: PrismaService,
    organizationId: string,
    threadIds: string[],
  ): Promise<Map<string, WorkflowExecutionRecord>> => {
    // Served by `workflow_executions_thread_created_idx`; no `result` blob is read.
    // sql-risk-audit: ignore raw-sql-review -- DISTINCT ON keeps one row per thread; organization and thread ids are bound parameters.
    const rows = await prisma.$queryRaw<
      (Required<WorkflowExecutionRecord> & { threadId: string })[]
    >(Prisma.sql`
    SELECT DISTINCT ON ("threadId") "threadId", "id", "status", "createdAt"
    FROM "workflow_executions"
    WHERE "organizationId" = ${organizationId}
      AND "isDeleted" = false
      AND "threadId" IN (${Prisma.join(threadIds)})
    ORDER BY "threadId", "createdAt" DESC, "id" DESC`);

    return new Map(rows.map(({ threadId, ...row }) => [threadId, row]));
  },
);

/** Each thread's newest generated pictures, newest first. */
export const readThreadAssetCandidates = traced(
  'readThreadAssetCandidates',
  async (
    prisma: PrismaService,
    organizationId: string,
    threadIds: string[],
  ): Promise<Map<string, ThreadAssetCandidate[]>> => {
    // sql-risk-audit: ignore raw-sql-review -- ranks pictures per thread across a join; every value is a bound parameter and both tables are organization-scoped.
    const ranked = await prisma.$queryRaw<
      { id: string; threadId: string }[]
    >(Prisma.sql`
    SELECT "threadId", "id"
    FROM (
      SELECT execution."threadId", ingredient."id",
        ROW_NUMBER() OVER (
          PARTITION BY execution."threadId"
          ORDER BY ingredient."createdAt" DESC, ingredient."id" DESC
        ) AS "position"
      FROM "workflow_executions" AS execution
      JOIN "ingredients" AS ingredient
        ON ingredient."workflowExecutionId" = execution."id"
      WHERE execution."organizationId" = ${organizationId}
        AND execution."isDeleted" = false
        AND execution."threadId" IN (${Prisma.join(threadIds)})
        AND ingredient."organizationId" = ${organizationId}
        AND ingredient."isDeleted" = false
        AND ingredient."s3Key" IS NOT NULL
        AND ingredient."category"::text IN (${Prisma.join(LIST_THUMB_INGREDIENT_CATEGORIES)})
    ) AS ranked
    WHERE "position" <= ${THREAD_ASSET_CANDIDATE_LIMIT}
    ORDER BY "position"`);
    if (ranked.length === 0) {
      return new Map();
    }

    // Both URLs are derived from stored keys on read, so the rows come from Prisma.
    const ingredients = await prisma.ingredient.findMany({
      select: { cdnUrl: true, createdAt: true, id: true, thumbnailUrl: true },
      where: scopedWhere(organizationId, {
        id: { in: ranked.map((row) => row.id) },
      }),
    });
    const ingredientsById = new Map(
      ingredients.map((ingredient) => [ingredient.id, ingredient]),
    );

    const candidatesByThreadId = new Map<string, ThreadAssetCandidate[]>();
    for (const { id, threadId } of ranked) {
      const ingredient = ingredientsById.get(id);
      if (!ingredient?.cdnUrl) {
        continue;
      }
      candidatesByThreadId.set(threadId, [
        ...(candidatesByThreadId.get(threadId) ?? []),
        {
          createdAt: ingredient.createdAt.toISOString(),
          ...(ingredient.thumbnailUrl
            ? { thumbnailUrl: ingredient.thumbnailUrl }
            : {}),
          url: ingredient.cdnUrl,
        },
      ]);
    }
    return candidatesByThreadId;
  },
);

/**
 * The user's active threads that can be an agent run: waiting or live, or
 * stopped unfinished since `recentSince`. A superset, newest thread first;
 * `resolveRunState` decides which of them are runs.
 */
export const readAgentRunCandidateThreadIds = traced(
  'readAgentRunCandidateThreadIds',
  async (
    prisma: PrismaService,
    {
      brandId,
      organizationId,
      recentSince,
      userId,
    }: {
      brandId?: string | null;
      organizationId: string;
      recentSince: Date;
      userId: string;
    },
  ): Promise<string[]> => {
    // sql-risk-audit: ignore raw-sql-review -- filters on snapshot JSON keys and each thread's newest execution; every value is a bound parameter and all three tables are organization-scoped.
    const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT thread."id"
    FROM "agent_threads" AS thread
    LEFT JOIN "agent_thread_snapshots" AS snapshot
      ON snapshot."organizationId" = ${organizationId}
      AND snapshot."threadId" = thread."id"
      AND snapshot."isDeleted" = false
    LEFT JOIN LATERAL (
      SELECT "status"::text AS "status", "createdAt"
      FROM "workflow_executions"
      WHERE "organizationId" = ${organizationId}
        AND "isDeleted" = false
        AND "threadId" = thread."id"
      ORDER BY "createdAt" DESC, "id" DESC
      LIMIT 1
    ) AS execution ON TRUE
    WHERE thread."organizationId" = ${organizationId}
      AND thread."isDeleted" = false
      AND thread."userId" = ${userId}
      AND thread."status" = ${AgentThreadStatus.ACTIVE}
      ${brandId ? Prisma.sql`AND thread."brandId" = ${brandId}` : Prisma.empty}
      AND (
        execution."status" IN (${Prisma.join(LIVE_SOURCE_STATUSES)})
        OR snapshot."data" #>> '{activeRun,status}' IN (${Prisma.join(LIVE_SOURCE_STATUSES)})
        OR snapshot."data" -> 'pendingInputRequests' <> '[]'::jsonb
        OR snapshot."data" -> 'pendingApprovals' <> '[]'::jsonb
        OR snapshot."data" #>> '{latestProposedPlan,awaitingApproval}' <> 'false'
        OR (
          (
            execution."status" IN (${Prisma.join(STOPPED_SOURCE_STATUSES)})
            OR snapshot."data" #>> '{activeRun,status}' IN (${Prisma.join(STOPPED_SOURCE_STATUSES)})
          )
          AND (
            execution."createdAt" >= ${recentSince}
            OR snapshot."updatedAt" >= ${recentSince}
          )
        )
      )
    ORDER BY thread."updatedAt" DESC, thread."id" DESC`);

    return rows.map((row) => row.id);
  },
);
