import { isYoutubeHiddenFrom } from '@api/action-origin/youtube-app-only.policy';
import type { WorkflowExecutionQueryDto } from '@api/collections/workflow-executions/dto/create-workflow-execution.dto';
import { AGENT_CONVERSATION_WORKFLOW_IDS } from '@api/collections/workflows/services/agent-runtime-workflow-definitions';
import { BATCH_WORKFLOW_EXECUTION_ID } from '@api/collections/workflows/services/batch-workflow-execution.definition';
import { SYSTEM_WORKFLOW_PRINCIPAL_ID } from '@api/collections/workflows/system-workflow.contract';
import { EXCLUDE_SYSTEM_WORKFLOW } from '@api/collections/workflows/utils/workflow-list-where.util';
import { handleStableAllowedQuerySort } from '@api/helpers/utils/sort/sort.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { PrismaFindAllInput } from '@api/shared/services/base/base.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { Prisma } from '@genfeedai/prisma';
import { getBrandLimit } from '@libs/prisma/brand-limit.context';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import { traced } from '@libs/tracing/traced';

type CustomerExecutionQuery = Pick<
  WorkflowExecutionQueryDto,
  | 'brandId'
  | 'createdFrom'
  | 'createdTo'
  | 'status'
  | 'strategyId'
  | 'trigger'
  | 'workflowId'
> & {
  /** Who asks. A caller limited to some brands sees only their own batch runs. */
  viewerId?: string;
};

/**
 * Columns the run history can be ordered by. A run's name and credits are
 * derived from its workflow and its accounting, which the list cannot order by.
 */
const WORKFLOW_EXECUTION_SORT_FIELDS: readonly string[] = [
  'completedAt',
  'createdAt',
  'durationMs',
  'startedAt',
  'status',
];

/** The customer run list: its order and the relations each row carries. */
export function buildExecutionListQuery(
  query: Pick<WorkflowExecutionQueryDto, 'sort' | 'view'>,
  where: PrismaFindAllInput['where'],
): PrismaFindAllInput {
  // Node inputs and outputs are most of a run's size. A caller who may not
  // see YouTube data still loads them: the check for that data reads them.
  const omitsStepData = query.view === 'list' && !isYoutubeHiddenFrom();

  return {
    include: {
      ...(omitsStepData && {
        nodeResults: { omit: { input: true, output: true } },
      }),
      workflow: { select: { description: true, id: true, label: true } },
    },
    orderBy: handleStableAllowedQuerySort(
      query.sort,
      WORKFLOW_EXECUTION_SORT_FIELDS,
      { createdAt: -1 },
    ),
    where,
  };
}

/**
 * What one row of the platform failure feed reads: the columns its table and
 * detail panel show. A run's result and node results are most of its size. A
 * caller who may not see YouTube data still loads whole rows: the check for
 * that data reads them.
 */
export function buildAdminFailureProjection(): Pick<
  PrismaFindAllInput,
  'include' | 'select'
> {
  const relations = {
    organization: { select: { id: true, label: true } },
    workflow: { select: { id: true, label: true } },
  };
  if (isYoutubeHiddenFrom()) return { include: relations };

  return {
    select: {
      ...relations,
      completedAt: true,
      createdAt: true,
      error: true,
      failure: true,
      failureReason: true,
      failureResolvedAt: true,
      id: true,
      organizationId: true,
      status: true,
      workflowId: true,
    },
  };
}

/** The half-open `[createdFrom, createdTo)` window a calendar asks for. */
function createdAtWindow({
  createdFrom,
  createdTo,
}: CustomerExecutionQuery): Pick<
  Prisma.WorkflowExecutionWhereInput,
  'createdAt'
> {
  return createdFrom || createdTo
    ? {
        createdAt: {
          ...(createdFrom ? { gte: new Date(createdFrom) } : {}),
          ...(createdTo ? { lt: new Date(createdTo) } : {}),
        },
      }
    : {};
}

/**
 * An intentional proactive agent run: the agent-turn system workflow started
 * by a strategy. Matches the `workflow_executions_proactive_turn_brand_idx`
 * partial index predicate, so keep the two in step.
 */
const PROACTIVE_AGENT_TURN = {
  canonicalId: 'agent.turn.execute',
  source: 'proactive',
  strategyId: { not: null },
} satisfies Prisma.WorkflowExecutionWhereInput;

/**
 * A proactive turn records its brand only in `result.metadata`. The brand stays
 * a JSON path rather than a promoted column: a `brandId` column would make the
 * execution brand-keyed for relocation, and these turns run on the shared
 * system workflow, so they do not move with the brand. The partial index keys
 * this exact expression, so reads never detoast `result`.
 */
function proactiveBrandPath(
  brandId: string,
): Prisma.WorkflowExecutionWhereInput['result'] {
  return { path: ['metadata', 'brandId'], equals: brandId };
}

/**
 * Agent and batch runs sit on shared system workflows, which have no brand, so
 * the brand limit does not reach them through their workflow. A limited caller
 * gets the agent runs recorded for one of their brands. A batch run records no
 * brand, so they get only the ones they started. Empty without a limit.
 */
function agentRunsWithinLimit(): Prisma.WorkflowExecutionWhereInput {
  const brandIds = getBrandLimit();
  if (!brandIds) return {};
  // Prisma drops a nested empty OR, which would match every run.
  return brandIds.length > 0
    ? { OR: brandIds.map((id) => ({ result: proactiveBrandPath(id) })) }
    : { id: { in: [] } };
}

function batchRunsWithinLimit({
  viewerId,
}: CustomerExecutionQuery): Prisma.WorkflowExecutionWhereInput {
  return getBrandLimit() ? { userId: { in: viewerId ? [viewerId] : [] } } : {};
}

/**
 * The workflows each arm of the customer-activity filter admits, resolved up
 * front so the execution query can match `workflowId IN (...)`.
 *
 * Filtering through the `workflow` relation makes Prisma LEFT JOIN `workflows`
 * once per arm. Postgres then joins and filters every execution of the
 * organization before it can order or count them, so a list page or a count
 * cost seconds once an organization held a few hundred thousand proactive runs.
 */
export interface CustomerExecutionWorkflowIds {
  /** Tenant-authored workflows (system clones excluded). */
  authored: string[];
  /** The hidden `agent.turn.execute` system workflow behind proactive runs. */
  agentTurn: string[];
  /** The hidden batch-run system workflow. */
  batch: string[];
}

function systemWorkflowIds(canonicalId: string, prisma: PrismaService) {
  // Platform-owned system workflows live under the system principal, not the
  // caller's organization; only ids leave this read.
  return crossOrgUnsafe(
    async () =>
      await prisma.workflow.findMany({
        select: { id: true },
        where: {
          isDeleted: false,
          organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
          systemWorkflowCanonicalId: canonicalId,
        },
      }),
  );
}

export const resolveCustomerExecutionWorkflowIds = traced(
  'resolveCustomerExecutionWorkflowIds',
  async (
    prisma: PrismaService,
    organizationId: string,
    query: Pick<CustomerExecutionQuery, 'brandId'> = {},
  ): Promise<CustomerExecutionWorkflowIds> => {
    const [authored, agentTurn, batch] = await Promise.all([
      prisma.workflow.findMany({
        select: { id: true },
        where: scopedWhere(organizationId, {
          ...EXCLUDE_SYSTEM_WORKFLOW,
          ...(query.brandId ? { brandId: query.brandId } : {}),
        }),
      }),
      systemWorkflowIds('agent.turn.execute', prisma),
      // A brand-filtered view never includes batch runs (they record no brand).
      query.brandId
        ? Promise.resolve([])
        : systemWorkflowIds(BATCH_WORKFLOW_EXECUTION_ID, prisma),
    ]);

    return {
      agentTurn: agentTurn.map(({ id }) => id),
      authored: authored.map(({ id }) => id),
      batch: batch.map(({ id }) => id),
    };
  },
);

/**
 * `buildCustomerExecutionWhere` with the workflow arms expressed as
 * `workflowId IN (...)`: the same rows, without joining `workflows` per arm.
 */
function buildCustomerExecutionIdsWhere(
  organizationId: string,
  query: CustomerExecutionQuery,
  ids: CustomerExecutionWorkflowIds,
): Prisma.WorkflowExecutionWhereInput {
  const proactive: Prisma.WorkflowExecutionWhereInput = {
    ...PROACTIVE_AGENT_TURN,
    ...agentRunsWithinLimit(),
    ...(query.brandId ? { result: proactiveBrandPath(query.brandId) } : {}),
    workflowId: { in: ids.agentTurn },
  };

  return {
    organizationId,
    isDeleted: false,
    ...(query.workflowId ? { workflowId: query.workflowId } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.trigger ? { trigger: query.trigger } : {}),
    ...createdAtWindow(query),
    AND: [
      {
        OR: [
          { workflowId: { in: ids.authored } },
          proactive,
          ...(query.brandId
            ? []
            : [
                {
                  ...batchRunsWithinLimit(query),
                  workflowId: { in: ids.batch },
                },
              ]),
        ],
      },
      ...(query.strategyId ? [{ strategyId: query.strategyId }] : []),
    ],
  };
}

/**
 * `buildCustomerExecutionIdsWhere` as a predicate on an unaliased
 * `"workflow_executions"`, for reads Prisma cannot express. Keep the two in
 * step: `workflow-execution-charges.postgres.spec.ts` compares them.
 */
export function buildCustomerExecutionSql(
  organizationId: string,
  query: CustomerExecutionQuery,
  ids: CustomerExecutionWorkflowIds,
): Prisma.Sql {
  const isWorkflowIn = (workflowIds: string[]) =>
    Prisma.sql`"workflowId" = ANY(${workflowIds}::text[])`;
  const brandIds = getBrandLimit();
  const isRecordedFor = (ids: readonly string[]) =>
    ids.length === 0
      ? Prisma.sql`AND false`
      : Prisma.sql`AND "result" #> '{metadata,brandId}'::text[] IN (${Prisma.join(
          ids.map((id) => Prisma.sql`to_jsonb(${id}::text)`),
        )})`;
  const arms = [
    isWorkflowIn(ids.authored),
    Prisma.sql`(${isWorkflowIn(ids.agentTurn)}
      AND "canonicalId" = ${PROACTIVE_AGENT_TURN.canonicalId}
      AND "source" = ${PROACTIVE_AGENT_TURN.source}
      AND "strategyId" IS NOT NULL
      ${brandIds ? isRecordedFor(brandIds) : Prisma.empty}
      ${query.brandId ? isRecordedFor([query.brandId]) : Prisma.empty})`,
    ...(query.brandId
      ? []
      : [
          brandIds
            ? Prisma.sql`(${isWorkflowIn(ids.batch)}
      AND "userId" = ANY(${query.viewerId ? [query.viewerId] : []}::text[]))`
            : isWorkflowIn(ids.batch),
        ]),
  ];
  const filters = [
    Prisma.sql`"organizationId" = ${organizationId}`,
    Prisma.sql`"isDeleted" = false`,
    Prisma.sql`(${Prisma.join(arms, ' OR ')})`,
    ...(query.workflowId
      ? [Prisma.sql`"workflowId" = ${query.workflowId}`]
      : []),
    ...(query.status
      ? [Prisma.sql`"status" = ${query.status}::"WorkflowExecutionStatus"`]
      : []),
    ...(query.trigger ? [Prisma.sql`"trigger" = ${query.trigger}`] : []),
    ...(query.createdFrom
      ? [Prisma.sql`"createdAt" >= ${new Date(query.createdFrom)}`]
      : []),
    ...(query.createdTo
      ? [Prisma.sql`"createdAt" < ${new Date(query.createdTo)}`]
      : []),
    ...(query.strategyId
      ? [Prisma.sql`"strategyId" = ${query.strategyId}`]
      : []),
  ];
  return Prisma.join(filters, ' AND ');
}

/**
 * The caller's own live agent conversation run: a chat turn, a card action or
 * an answer to a question card. These run on hidden system workflows, so
 * customer activity never lists them, but the person who started one must be
 * able to stop it.
 */
function buildOwnAgentConversationRunWhere(
  organizationId: string,
  userId: string,
): Prisma.WorkflowExecutionWhereInput {
  return {
    organizationId,
    isDeleted: false,
    userId,
    canonicalId: { in: [...AGENT_CONVERSATION_WORKFLOW_IDS] },
    dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
    threadId: { not: null },
  };
}

/**
 * What the chat's Stop button may cancel: only the caller's own live agent
 * conversation run. It is a narrower set than `buildCancellableExecutionWhere`,
 * which also admits customer workflow runs behind the automation module.
 */
export function buildCancellableAgentRunWhere(
  organizationId: string,
  userId: string,
  id: string,
): Prisma.WorkflowExecutionWhereInput {
  return { ...buildOwnAgentConversationRunWhere(organizationId, userId), id };
}

/**
 * What the caller may read by id: any run in their customer activity, plus
 * their own live agent conversation runs. The agent chat looks its run up by id
 * to restore or reconcile it, and without the second arm every lookup got a 404
 * for a run that exists.
 */
export function buildReadableExecutionWhere(
  organizationId: string,
  userId: string,
  id: string,
): Prisma.WorkflowExecutionWhereInput {
  return buildCancellableExecutionWhere(organizationId, userId, id);
}

/**
 * What the caller may stop: any run in their customer activity, plus their own
 * agent conversation runs. Without the second arm the chat's Stop button got a
 * 404 and the turn ran on, spending credits.
 */
export function buildCancellableExecutionWhere(
  organizationId: string,
  userId: string,
  id: string,
): Prisma.WorkflowExecutionWhereInput {
  return {
    organizationId,
    isDeleted: false,
    id,
    OR: [
      buildCustomerExecutionWhere(organizationId, { viewerId: userId }),
      buildOwnAgentConversationRunWhere(organizationId, userId),
    ],
  };
}

/** Customer activity includes authored workflows and intentional proactive agent runs. */
export function buildCustomerExecutionWhere(
  organizationId: string,
  query: CustomerExecutionQuery = {},
  /** Resolved ids for the list/count paths; omit for single-row lookups. */
  ids?: CustomerExecutionWorkflowIds,
): Prisma.WorkflowExecutionWhereInput {
  if (ids) {
    return buildCustomerExecutionIdsWhere(organizationId, query, ids);
  }

  const proactive: Prisma.WorkflowExecutionWhereInput = {
    ...PROACTIVE_AGENT_TURN,
    ...agentRunsWithinLimit(),
    workflow: {
      organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
      isDeleted: false,
      systemWorkflowCanonicalId: 'agent.turn.execute',
    },
  };
  // A batch run's parent execution is also a hidden system workflow (#5398)
  // — the tenant who started it owns the *execution* row (scoped below by
  // the unconditional top-level `organizationId` + `isDeleted`), but its
  // `workflow` relation is the shared `workflow.batch.execute` system
  // workflow, so it matched neither branch above and was invisible to every
  // real customer. `BatchWorkflowExecutionService.startBatchExecution`
  // never records a brand (`StartBatchWorkflowExecutionInput` has no
  // `brandId`, and neither its `inputValues` nor its `metadata.batchExecution`
  // payload carries one), so — unlike `proactive` — there is no brand to
  // match against; a brand-filtered query correctly excludes batch runs
  // rather than guessing one.
  const batch: Prisma.WorkflowExecutionWhereInput = {
    ...batchRunsWithinLimit(query),
    workflow: {
      organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
      isDeleted: false,
      systemWorkflowCanonicalId: BATCH_WORKFLOW_EXECUTION_ID,
    },
  };
  return {
    organizationId,
    isDeleted: false,
    ...(query.workflowId ? { workflowId: query.workflowId } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.trigger ? { trigger: query.trigger } : {}),
    ...createdAtWindow(query),
    AND: [
      {
        OR: [
          {
            workflow: {
              organizationId,
              isDeleted: false,
              ...EXCLUDE_SYSTEM_WORKFLOW,
            },
          },
          proactive,
          batch,
        ],
      },
      ...(query.brandId
        ? [
            {
              OR: [
                {
                  workflow: {
                    organizationId,
                    isDeleted: false,
                    brandId: query.brandId,
                  },
                },
                { ...proactive, result: proactiveBrandPath(query.brandId) },
              ],
            },
          ]
        : []),
      ...(query.strategyId ? [{ strategyId: query.strategyId }] : []),
    ],
  };
}

/** The same customer activity as a Prisma filter and as a SQL predicate. */
export const resolveCustomerExecutionScope = traced(
  'resolveCustomerExecutionScope',
  async (
    prisma: PrismaService,
    organizationId: string,
    query: CustomerExecutionQuery,
  ): Promise<{
    sql: Prisma.Sql;
    where: Prisma.WorkflowExecutionWhereInput;
  }> => {
    const ids = await resolveCustomerExecutionWorkflowIds(
      prisma,
      organizationId,
      query,
    );
    return {
      sql: buildCustomerExecutionSql(organizationId, query, ids),
      where: buildCustomerExecutionWhere(organizationId, query, ids),
    };
  },
);
