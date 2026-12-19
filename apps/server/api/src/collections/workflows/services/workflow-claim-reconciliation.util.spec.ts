import type { WorkflowExecutionDocument } from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import { isWorkflowExecutionResumable } from './workflow-claim-reconciliation.util';

const CLAIM_ABORT =
  'Invalid `prisma.workflowNodeClaim.findFirst()` invocation: current transaction is aborted';

function run(
  overrides: Partial<WorkflowExecutionDocument>,
): WorkflowExecutionDocument {
  return {
    error: 'Provider failed',
    failedNodeId: null,
    id: 'run-1',
    nodeResults: [{ nodeId: 'portrait', nodeType: 'aiAvatarVideo' }],
    status: WorkflowExecutionStatus.FAILED,
    ...overrides,
  } as WorkflowExecutionDocument;
}

describe('isWorkflowExecutionResumable', () => {
  it.each([
    ['a failed step', { failedNodeId: 'portrait' }, true],
    ['a claim abort with no failed step', { error: CLAIM_ABORT }, true],
    ['an unknown failure with no failed step', {}, false],
    [
      'a finished run that once had a failed step',
      {
        failedNodeId: 'portrait',
        status: WorkflowExecutionStatus.COMPLETED,
      },
      false,
    ],
  ])('%s', (_name, overrides, expected) => {
    expect(isWorkflowExecutionResumable(run(overrides))).toBe(expected);
  });
});
