import {
  BUDGETED_WORKFLOW_ID,
  readRunSpendStrategyId,
  SPEND_RUN_METADATA_KEY,
  SPEND_STRATEGY_METADATA_KEY,
  syncStrategySpend,
} from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import { currentWorkflowAccountingScope } from '@api/collections/workflow-executions/services/workflow-accounting.context';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

/**
 * A run started from inside another run — a sub-agent, or a workflow an agent's
 * tool launched — spends for the same strategy. Stamped under its own key, so
 * it counts toward its limits without reading as one of the agent's own runs,
 * together with the agent turn it was started for.
 */
export const withInheritedSpendStrategy = traced(
  'withInheritedSpendStrategy',
  async (
    prisma: PrismaService,
    organizationId: string,
    metadata: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const scope = currentWorkflowAccountingScope();
    if (
      scope?.organizationId !== organizationId ||
      metadata.strategyId ||
      metadata.agentStrategyId
    )
      return metadata;
    // Most parents belong to no strategy: ask that without loading their result.
    const parent = await prisma.workflowExecution.findFirst({
      where: scopedWhere(organizationId, {
        id: scope.workflowExecutionId,
        OR: [
          { strategyId: { not: null } },
          {
            result: {
              path: ['metadata', SPEND_STRATEGY_METADATA_KEY],
              string_starts_with: '',
            },
          },
        ],
      }),
      select: { canonicalId: true, strategyId: true },
    });
    if (!parent) return metadata;
    const stored = parent.strategyId
      ? null
      : await prisma.workflowExecution.findFirst({
          where: scopedWhere(organizationId, { id: scope.workflowExecutionId }),
          select: { result: true },
        });
    const strategyId =
      parent.strategyId ?? readRunSpendStrategyId(stored ?? {});
    if (!strategyId) return metadata;
    const spendRunId =
      parent.canonicalId === BUDGETED_WORKFLOW_ID
        ? scope.workflowExecutionId
        : readRecord(readRecord(stored?.result).metadata)[
            SPEND_RUN_METADATA_KEY
          ];
    return {
      ...metadata,
      [SPEND_STRATEGY_METADATA_KEY]: strategyId,
      ...(spendRunId ? { [SPEND_RUN_METADATA_KEY]: spendRunId } : {}),
    };
  },
);

/**
 * Refreshes the totals a strategy shows once one of its runs has ended,
 * whatever the outcome. Limits read the ledger, so a refresh that fails only
 * leaves the shown numbers behind until the next one.
 */
export const syncRunStrategySpend = traced(
  'syncRunStrategySpend',
  async (
    prisma: PrismaService,
    logger: Pick<LoggerService, 'warn'>,
    organizationId: string,
    run: { strategyId?: string | null; result?: unknown },
  ): Promise<void> => {
    const strategyId = readRunSpendStrategyId(run);
    if (!strategyId) return;
    try {
      await prisma.$transaction((transaction) =>
        syncStrategySpend(transaction, { organizationId, strategyId }),
      );
    } catch (error: unknown) {
      logger.warn('Failed to refresh the spend of an agent strategy', {
        error: error instanceof Error ? error.message : String(error),
        organizationId,
        strategyId,
      });
    }
  },
);
