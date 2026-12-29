import type { WorkflowExecutionDocument } from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import { workflowExecutionGenerationBillingSchema } from '@api/helpers/utils/credits/workflow-generation-billing.schema';
import { calculateWorkflowGenerationSettlement } from '@api/helpers/utils/credits/workflow-generation-settlement.util';
import type {
  WorkflowAccounting,
  WorkflowNodeAccounting,
} from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';

/** The part of a run's accounting that says what it was charged. */
export type WorkflowRunCharges = Pick<
  WorkflowAccounting,
  'knownActualCredits'
> & {
  nodes: Pick<WorkflowNodeAccounting, 'knownActualCredits' | 'nodeId'>[];
};

/** Adds up ledger rows, one per run and step, into the charges of each run. */
export const sumWorkflowRunCharges = traced(
  'sumWorkflowRunCharges',
  (
    rows: { credits: number; executionId: string; nodeId: string | null }[],
  ): Map<string, WorkflowRunCharges> => {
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

/**
 * Reports what each step was charged. The number stored with a step is its
 * catalog price, which a media step priced by its model never pays. Media steps
 * share one charge, split here by the settlement that made it; every other step
 * has its own ledger rows. A step whose credits are still held shows 0, and so
 * does every step while the ledger has charged nothing for the run.
 */
export const withChargedStepCredits = traced(
  'withChargedStepCredits',
  (
    execution: WorkflowExecutionDocument,
    accounting: WorkflowRunCharges | null,
  ): WorkflowExecutionDocument => {
    if (!accounting) return execution;
    const charged = new Map(
      accounting.nodes.map(({ knownActualCredits, nodeId }) => [
        nodeId,
        knownActualCredits,
      ]),
    );
    const plan = workflowExecutionGenerationBillingSchema.safeParse(
      execution.generationBilling,
    );
    const settlement =
      plan.success && accounting.knownActualCredits > 0
        ? calculateWorkflowGenerationSettlement(plan.data)
        : null;
    for (const { credits, nodeId } of settlement?.operations ?? [])
      charged.set(nodeId, credits);
    return {
      ...execution,
      creditsUsed: accounting.knownActualCredits,
      nodeResults: execution.nodeResults.map((result) => ({
        ...result,
        creditsUsed: charged.get(result.nodeId) ?? 0,
      })),
    };
  },
);
