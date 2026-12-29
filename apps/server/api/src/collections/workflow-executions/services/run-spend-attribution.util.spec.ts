import { withInheritedSpendStrategy } from '@api/collections/workflow-executions/services/run-spend-attribution.util';
import { runWithWorkflowAccounting } from '@api/collections/workflow-executions/services/workflow-accounting.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it } from 'vitest';

/** What a run started from inside `parent` is stamped with. */
function startedFrom(parent: Record<string, unknown>) {
  const prisma = asPrismaService({
    workflowExecution: { findFirst: async () => parent },
  });
  return runWithWorkflowAccounting(
    {
      organizationId: 'org',
      workflowExecutionId: 'parent',
      workflowNodeId: 'node',
      workflowOperationId: 'operation',
    },
    () => withInheritedSpendStrategy(prisma, 'org', { source: 'tool' }),
  );
}

describe('withInheritedSpendStrategy', () => {
  it('names the agent turn a run was started for', async () => {
    await expect(
      startedFrom({ canonicalId: 'agent.turn.execute', strategyId: 'agent' }),
    ).resolves.toEqual({
      source: 'tool',
      spendRunId: 'parent',
      spendStrategyId: 'agent',
    });
  });

  it('keeps naming that turn for a run started further down', async () => {
    await expect(
      startedFrom({
        canonicalId: 'agent.tool.generate_image',
        result: {
          metadata: { spendRunId: 'turn', spendStrategyId: 'agent' },
        },
        strategyId: null,
      }),
    ).resolves.toEqual({
      source: 'tool',
      spendRunId: 'turn',
      spendStrategyId: 'agent',
    });
  });

  it('names no turn for a run that was not started for one', async () => {
    await expect(
      startedFrom({ canonicalId: 'workflow', strategyId: 'agent' }),
    ).resolves.toEqual({ source: 'tool', spendStrategyId: 'agent' });
  });
});
