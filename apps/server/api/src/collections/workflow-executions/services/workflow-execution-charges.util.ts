import {
  CREDIT_USAGE_AMOUNT_SQL,
  CREDIT_USAGE_FILTER_SQL,
} from '@api/collections/credits/services/credit-usage.util';
import type { WorkflowExecutionDocument } from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import {
  type WorkflowRunCharges,
  withChargedStepCredits,
} from '@api/collections/workflow-executions/services/workflow-charged-step-credits.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Prisma } from '@genfeedai/prisma';
import {
  getBrandLimit,
  runHandledRawSql,
} from '@libs/prisma/brand-limit.context';
import { brandLimitSql } from '@libs/prisma/brand-limit.sql';
import { traced } from '@libs/tracing/traced';

/**
 * Net credits the ledger charged for each named run, in total and by step;
 * uncharged runs are absent.
 */
export const readWorkflowExecutionCharges = traced(
  'readWorkflowExecutionCharges',
  async (
    prisma: PrismaService,
    organizationId: string,
    executionIds: string[],
  ): Promise<Map<string, WorkflowRunCharges>> => {
    if (executionIds.length === 0) return new Map();
    // sql-risk-audit: ignore raw-sql-review -- Grouped lookup of the run ids of one result page in one organization (credit_transactions_workflow_accounting_idx); one row per charged step.
    const rows = await prisma.$queryRaw<
      { credits: number; executionId: string; nodeId: string | null }[]
    >(Prisma.sql`
    SELECT "workflowExecutionId" AS "executionId",
      "workflowNodeId" AS "nodeId",
      SUM(${CREDIT_USAGE_AMOUNT_SQL})::float8 AS "credits"
    FROM "credit_transactions"
    WHERE "organizationId" = ${organizationId}
      AND "isDeleted" = false
      AND "workflowExecutionId" = ANY(${executionIds}::text[])
      AND ${CREDIT_USAGE_FILTER_SQL}
    GROUP BY "workflowExecutionId", "workflowNodeId"
  `);
    const charges = new Map<string, WorkflowRunCharges>();
    for (const { credits, executionId, nodeId } of rows) {
      const run = charges.get(executionId) ?? {
        knownActualCredits: 0,
        nodes: [],
      };
      run.knownActualCredits += credits;
      if (nodeId) run.nodes.push({ knownActualCredits: credits, nodeId });
      charges.set(executionId, run);
    }
    return charges;
  },
);

/** The runs, each with what the ledger charged for it and for its steps. */
export const withLedgerCredits = traced(
  'withLedgerCredits',
  async (
    prisma: PrismaService,
    organizationId: string,
    executions: WorkflowExecutionDocument[],
  ): Promise<WorkflowExecutionDocument[]> => {
    const charges = await readWorkflowExecutionCharges(
      prisma,
      organizationId,
      executions.map(({ id }) => id),
    );
    return executions.map((execution) =>
      withChargedStepCredits(
        execution,
        charges.get(execution.id) ?? { knownActualCredits: 0, nodes: [] },
      ),
    );
  },
);

/**
 * Net credits charged across every run a predicate on `"workflow_executions"`
 * selects. Summed in SQL because a tenant's run history is unbounded.
 */
export const readTotalWorkflowExecutionCharges = traced(
  'readTotalWorkflowExecutionCharges',
  async (
    prisma: PrismaService,
    organizationId: string,
    executions: Prisma.Sql,
  ): Promise<number> => {
    // A run belongs to the brand of its workflow.
    const withinBrandLimit = getBrandLimit()
      ? Prisma.sql`AND "workflowId" IN (
          SELECT "id" FROM "workflows"
          WHERE "organizationId" = ${organizationId} ${brandLimitSql('"brandId"')}
        )`
      : Prisma.empty;
    // sql-risk-audit: ignore raw-sql-review -- One organization's ledger rows that belong to a run (credit_transactions_workflow_accounting_idx); returns a single total.
    const [row] = await runHandledRawSql('brand-filtered', () =>
      prisma.$queryRaw<{ credits: number }[]>(Prisma.sql`
    SELECT COALESCE(SUM(${CREDIT_USAGE_AMOUNT_SQL}), 0)::float8 AS "credits"
    FROM "credit_transactions"
    WHERE "organizationId" = ${organizationId}
      AND "isDeleted" = false
      AND ${CREDIT_USAGE_FILTER_SQL}
      AND "workflowExecutionId" IN (
        SELECT "id" FROM "workflow_executions"
        WHERE (${executions}) ${withinBrandLimit}
      )
  `),
    );
    return row?.credits ?? 0;
  },
);
