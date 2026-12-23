import {
  BUDGETED_WORKFLOW_ID,
  RETRY_CREDIT_ALLOWANCE_KEY,
  readRunSpend,
  readRunSpendStrategyId,
} from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import type { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { AgentCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import type { WorkflowExecutionDocument } from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { toPrismaJson, WorkflowExecutionStatus } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { traced } from '@libs/tracing/traced';

/**
 * Reopens a failed run that counts toward an agent strategy, through the check
 * a new run goes through. It gets what is left of its own budget after what it
 * charged and set aside for its helpers, or less when the strategy's limits
 * leave less. False when another retry reopened it first.
 *
 * @throws AgentCreditLimitError when nothing is left for it.
 */
export const reopenStrategyRun = traced(
  'reopenStrategyRun',
  async (
    prisma: PrismaService,
    spend: AgentStrategySpendService,
    organizationId: string,
    runId: string,
  ): Promise<boolean> => {
    const run = await prisma.workflowExecution.findFirst({
      where: scopedWhere(organizationId, { id: runId }),
      select: { canonicalId: true, result: true, strategyId: true },
    });
    const strategyId = run && readRunSpendStrategyId(run);
    if (!strategyId) return false;
    const result = readRecord(run.result);
    const budget = readRecord(
      readRecord(result.inputValues).request,
    ).creditBudget;
    const { allocated, charged } = await readRunSpend(prisma, organizationId, {
      runId,
      strategyId,
    });
    const used = charged + allocated;
    const requestedCredits =
      typeof budget === 'number' ? budget - used : undefined;
    if (requestedCredits !== undefined && requestedCredits <= 0)
      throw new AgentCreditLimitError(strategyId, {
        isHeldByActiveRuns: false,
        kind: 'run',
      });

    return spend.startWithinLimits({
      organizationId,
      requestedCredits,
      strategyId,
      start: async (creditBudget) => {
        const isBudgeted =
          creditBudget !== undefined &&
          run.canonicalId === BUDGETED_WORKFLOW_ID;
        const reopened = await prisma.workflowExecution.updateMany({
          data: {
            completedAt: null,
            status: WorkflowExecutionStatus.RUNNING,
            ...(isBudgeted
              ? {
                  result: toPrismaJson({
                    ...result,
                    metadata: {
                      ...readRecord(result.metadata),
                      [RETRY_CREDIT_ALLOWANCE_KEY]: used + creditBudget,
                    },
                  }),
                }
              : {}),
          },
          where: scopedWhere(organizationId, {
            id: runId,
            status: WorkflowExecutionStatus.FAILED,
          }),
        });
        return reopened.count === 1;
      },
    });
  },
);

/** Whether a stored run counts toward an agent strategy's limits. */
export function countsTowardStrategy(
  run: Pick<WorkflowExecutionDocument, 'metadata'> & {
    strategyId?: string | null;
  },
): boolean {
  return (
    readRunSpendStrategyId({
      result: { metadata: run.metadata },
      strategyId: run.strategyId,
    }) !== null
  );
}

/**
 * What a retried run may still spend, its helpers' budgets included; undefined
 * for a run never retried.
 */
export const readRetryCreditBudget = traced(
  'readRetryCreditBudget',
  async (
    prisma: PrismaService,
    organizationId: string,
    runId: string,
  ): Promise<number | undefined> => {
    // Almost no run was retried: ask that without loading the result.
    const run = await prisma.workflowExecution.findFirst({
      where: scopedWhere(organizationId, {
        id: runId,
        result: { path: ['metadata', RETRY_CREDIT_ALLOWANCE_KEY], gte: 0 },
      }),
      select: { result: true, strategyId: true },
    });
    const strategyId = run && readRunSpendStrategyId(run);
    if (!strategyId) return undefined;
    const allowance = readRecord(readRecord(run.result).metadata)[
      RETRY_CREDIT_ALLOWANCE_KEY
    ];
    if (typeof allowance !== 'number') return undefined;
    const { charged } = await readRunSpend(prisma, organizationId, {
      runId,
      strategyId,
    });
    return Math.max(0, allowance - charged);
  },
);
