import {
  CREDIT_USAGE_BRAND_SQL,
  CREDIT_USAGE_FILTER_SQL,
} from '@api/collections/credits/services/credit-usage.util';
import { readWorkflowAccountings } from '@api/collections/workflow-executions/services/workflow-accounting';
import {
  buildCustomerExecutionSql,
  resolveCustomerExecutionWorkflowIds,
} from '@api/collections/workflow-executions/services/workflow-execution-query.util';
import { AGENT_CONVERSATION_WORKFLOW_IDS } from '@api/collections/workflows/services/agent-runtime-workflow-definitions';
import type { CostReportRange } from '@api/endpoints/cost-reporting/cost-reporting-query.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  isTerminalWorkflowExecutionStatus,
  parseWorkflowExecutionStatus,
  type WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import type { WorkflowAccounting } from '@genfeedai/contracts/interfaces';
import type {
  CostReportRunCreditState,
  CostReportRunStarter,
  ICostReportWorkflowRun,
} from '@genfeedai/contracts/interfaces/billing';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { Prisma } from '@genfeedai/prisma';
import {
  getBrandLimit,
  runHandledRawSql,
} from '@libs/prisma/brand-limit.context';
import { brandLimitSql } from '@libs/prisma/brand-limit.sql';
import { traced } from '@libs/tracing/traced';

/** Runs whose ledgers are read together, so a large export stays bounded. */
const ACCOUNTING_BATCH_SIZE = 250;

export interface WorkflowRunsScope {
  brandId?: string;
  organizationId: string;
  range: CostReportRange;
  userId: string;
}

interface WorkflowRunRow {
  brandId: string | null;
  brandLabel: string | null;
  canOpen: boolean;
  createdAt: Date;
  id: string;
  isAgentRun: boolean;
  isAgentTurn: boolean;
  isAwaitingApproval: boolean;
  isSystemAction: boolean;
  dispatchClass: string | null;
  metadataLabel: string | null;
  starterName: string | null;
  status: WorkflowExecutionStatus;
  trigger: string | null;
  workflowLabel: string | null;
}

/**
 * The runs of a usage report: customer activity, as the Runs page lists it,
 * plus every other run that was charged. Background system runs that cost
 * nothing are left out.
 *
 * A run belongs to the brand of its workflow, else of the agent strategy that
 * started it, else of its charges when they all name one brand.
 */
const buildVisibleRunsSql = traced(
  'buildVisibleRunsSql',
  async (
    prisma: PrismaService,
    { brandId, organizationId, range, userId }: WorkflowRunsScope,
  ): Promise<Prisma.Sql> => {
    const isCustomerRun = buildCustomerExecutionSql(
      organizationId,
      {},
      await resolveCustomerExecutionWorkflowIds(prisma, organizationId),
    );
    const runBrand = Prisma.raw(
      'COALESCE(w."brandId", s."brandId", c."brandId")',
    );
    // An internal run without a brand may be anybody's work in any brand, so a
    // caller limited to some brands sees only their own.
    const internalRunLimit = getBrandLimit()
      ? Prisma.sql`AND (r."isCustomerRun" OR ${runBrand} IS NOT NULL OR r."userId" = ${userId})`
      : Prisma.empty;

    return Prisma.sql`
      WITH "charged" AS (
        SELECT
          "workflowExecutionId" AS "id",
          CASE WHEN COUNT(DISTINCT ${CREDIT_USAGE_BRAND_SQL}) = 1
            THEN MAX(${CREDIT_USAGE_BRAND_SQL}) END AS "brandId"
        FROM "credit_transactions"
        WHERE "organizationId" = ${organizationId}
          AND "isDeleted" = false
          AND "workflowExecutionId" IS NOT NULL
          AND "createdAt" >= ${range.from}
          AND ${CREDIT_USAGE_FILTER_SQL}
        GROUP BY "workflowExecutionId"
      ),
      "runs" AS (
        SELECT
          "id", "workflowId", "userId", "strategyId", "createdAt", "status",
          "trigger", "source", "canonicalId", "dispatchClass", "threadId",
          "isSystemAction",
          (${isCustomerRun}) AS "isCustomerRun"
        FROM "workflow_executions"
        WHERE "organizationId" = ${organizationId}
          AND "isDeleted" = false
          AND "createdAt" >= ${range.from}
          AND "createdAt" <= ${range.to}
          AND ((${isCustomerRun}) OR "id" IN (SELECT "id" FROM "charged"))
      ),
      "visible" AS (
        SELECT
          r.*,
          b."id" AS "brandId",
          b."label" AS "brandLabel",
          w."label" AS "workflowLabel"
        FROM "runs" r
        JOIN "workflows" w ON w."id" = r."workflowId"
        LEFT JOIN "agent_strategies" s
          ON s."id" = r."strategyId" AND s."organizationId" = ${organizationId}
        LEFT JOIN "charged" c ON c."id" = r."id"
        LEFT JOIN "brands" b
          ON b."id" = ${runBrand} AND b."organizationId" = ${organizationId}
        WHERE true
          ${brandId ? Prisma.sql`AND ${runBrand} = ${brandId}` : Prisma.empty}
          ${brandLimitSql(runBrand.sql)}
          ${internalRunLimit}
      )`;
  },
);

function readRows(
  prisma: PrismaService,
  visibleRuns: Prisma.Sql,
  { userId }: WorkflowRunsScope,
  limit: number,
  skip: number,
): Promise<WorkflowRunRow[]> {
  // `result` holds the run's outputs, so it is read for the page's rows only.
  // sql-risk-audit: ignore raw-sql-review -- One organization's runs in a range of at most 366 days (workflow_executions org/deleted/created index), bounded by LIMIT.
  return prisma.$queryRaw<WorkflowRunRow[]>(Prisma.sql`
    ${visibleRuns},
    "page" AS (
      SELECT * FROM "visible"
      ORDER BY "createdAt" DESC, "id" DESC
      LIMIT ${limit} OFFSET ${skip}
    )
    SELECT
      p."id", p."createdAt", p."status"::text AS "status", p."trigger",
      p."brandId", p."brandLabel", p."workflowLabel",
      p."isSystemAction", p."dispatchClass",
      COALESCE(p."canonicalId" = 'agent.turn.execute', false) AS "isAgentTurn",
      (p."status" = 'RUNNING' AND COALESCE(
        jsonb_typeof(e."result" #> '{metadata,pendingApproval}') = 'object', false
      )) AS "isAwaitingApproval",
      e."result" #>> '{metadata,label}' AS "metadataLabel",
      (p."strategyId" IS NOT NULL
        OR COALESCE(p."source" = 'proactive', false)
        OR (e."result" #> '{metadata,agentScope}') IS NOT NULL
        OR COALESCE(e."result" #>> '{metadata,origin}' = 'agent', false)
      ) AS "isAgentRun",
      (p."isCustomerRun" OR (
        p."userId" = ${userId}
        AND p."canonicalId" = ANY(${[...AGENT_CONVERSATION_WORKFLOW_IDS]}::text[])
        AND p."dispatchClass" = ${SystemWorkflowDispatchClass.INTERACTIVE}
        AND p."threadId" IS NOT NULL
      )) IS TRUE AS "canOpen",
      NULLIF(TRIM(CONCAT_WS(' ', u."firstName", u."lastName")), '') AS "starterName"
    FROM "page" p
    JOIN "workflow_executions" e ON e."id" = p."id"
    LEFT JOIN "users" u ON u."id" = p."userId"
    ORDER BY p."createdAt" DESC, p."id" DESC
  `);
}

function resolveStarter(row: WorkflowRunRow): CostReportRunStarter {
  if (row.isAgentRun) return 'agent';
  if (row.trigger === WorkflowExecutionTrigger.SCHEDULED) return 'schedule';
  if (row.trigger === WorkflowExecutionTrigger.EVENT) return 'event';
  if (row.isSystemAction) {
    return row.dispatchClass === SystemWorkflowDispatchClass.INTERACTIVE
      ? 'member'
      : 'system';
  }
  return row.trigger === WorkflowExecutionTrigger.API ? 'api' : 'member';
}

/** What a run is known to have cost, without ever turning a gap into zero. */
export function resolveRunCredits(
  status: string,
  accounting: WorkflowAccounting | null,
): { credits: number | null; creditState: CostReportRunCreditState } {
  if (accounting && accounting.actualCredits !== null) {
    return { credits: accounting.actualCredits, creditState: 'final' };
  }
  if (accounting && accounting.knownActualCredits > 0) {
    return { credits: accounting.knownActualCredits, creditState: 'partial' };
  }
  const parsed = parseWorkflowExecutionStatus(status);
  const canStillBeCharged =
    (parsed !== null && !isTerminalWorkflowExecutionStatus(parsed)) ||
    accounting?.nodes.some(
      (node) =>
        node.reservedCredits > 0 ||
        node.unresolvedReasons.includes('provider_pending'),
    );
  return {
    credits: null,
    creditState: canStillBeCharged ? 'pending' : 'unknown',
  };
}

function readLabel(...labels: (string | null)[]): string | null {
  return labels.map((label) => label?.trim()).find(Boolean) ?? null;
}

export const readWorkflowRuns = traced(
  'readWorkflowRuns',
  async (
    prisma: PrismaService,
    scope: WorkflowRunsScope,
    { limit, skip }: { limit: number; skip: number },
  ): Promise<{ docs: ICostReportWorkflowRun[]; total: number }> => {
    const visibleRuns = await buildVisibleRunsSql(prisma, scope);
    const [rows, [count]] = await runHandledRawSql('brand-filtered', () =>
      Promise.all([
        readRows(prisma, visibleRuns, scope, limit, skip),
        // sql-risk-audit: ignore raw-sql-review -- Counts one organization's runs in a range of at most 366 days (workflow_executions org/deleted/created index).
        prisma.$queryRaw<{ total: number }[]>(Prisma.sql`
          ${visibleRuns}
          SELECT COUNT(*)::int AS "total" FROM "visible"
        `),
      ]),
    );

    const accountings = new Map<string, WorkflowAccounting>();
    for (let start = 0; start < rows.length; start += ACCOUNTING_BATCH_SIZE) {
      const batch = await readWorkflowAccountings(
        prisma,
        scope.organizationId,
        rows.slice(start, start + ACCOUNTING_BATCH_SIZE).map(({ id }) => id),
      );
      for (const [id, accounting] of batch) accountings.set(id, accounting);
    }

    return {
      docs: rows.map((row) => {
        const startedBy = resolveStarter(row);
        return {
          id: row.id,
          createdAt: row.createdAt.toISOString(),
          // Agent turns share one workflow; the run itself has the useful name.
          workflowLabel: row.isAgentTurn
            ? readLabel(row.metadataLabel, row.workflowLabel)
            : readLabel(row.workflowLabel, row.metadataLabel),
          brandId: row.brandId,
          brandLabel: row.brandLabel,
          startedBy,
          startedByName: startedBy === 'member' ? row.starterName : null,
          status: row.status,
          isAwaitingApproval: row.isAwaitingApproval,
          canOpen: row.canOpen,
          ...resolveRunCredits(row.status, accountings.get(row.id) ?? null),
        };
      }),
      total: count?.total ?? 0,
    };
  },
);
