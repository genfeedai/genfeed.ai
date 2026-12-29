import type { WorkflowExecutionDocument } from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import { settledMediaFunding } from '@api/helpers/utils/credits/workflow-generation-funding.fixture';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';
import { isWorkflowExecutionResumable } from './workflow-claim-reconciliation.util';

vi.unmock('@genfeedai/prisma');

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
    [
      'a failed step of a run whose funding is still open',
      {
        failedNodeId: 'portrait',
        generationBilling: { dispatchClosed: false },
      },
      true,
    ],
    [
      'a failed step of a run whose funding closed when it failed',
      {
        failedNodeId: 'portrait',
        generationBilling: { dispatchClosed: true },
      },
      false,
    ],
    [
      'a claim abort whose saved results can be checked without funding',
      { error: CLAIM_ABORT, generationBilling: { dispatchClosed: true } },
      true,
    ],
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

  describe('of a run whose media was delivered and settled', () => {
    const shortfall = {
      error:
        'Insufficient organization credits. Available: 29.86763799999426, Required: 30, Max overdraft: 0',
      failedNodeId: 'lip-sync',
      generationBilling: settledMediaFunding(),
      nodeResults: [
        { nodeId: 'lip-sync', nodeType: 'lipSync' },
        { nodeId: 'video', nodeType: 'videoGen' },
        { nodeId: 'post', nodeType: 'publish' },
      ],
    };

    it.each([
      ['a step stopped for lack of credits', {}, true],
      // It may have reached a provider, which must never be asked twice.
      ['a step failed for another reason', { error: 'Provider failed' }, false],
      [
        "a provider's own billing error",
        { error: 'Insufficient credit. Visit replicate.com' },
        false,
      ],
      ['a media step', { failedNodeId: 'video' }, false],
      // It may have acted before it charged.
      ['a step that is not a provider step', { failedNodeId: 'post' }, false],
      [
        'a run with media that was not delivered',
        {
          generationBilling: settledMediaFunding(['completed', 'unsubmitted']),
        },
        false,
      ],
    ])('%s', (_name, overrides, expected) => {
      expect(
        isWorkflowExecutionResumable(
          run({ ...shortfall, ...overrides } as never),
        ),
      ).toBe(expected);
    });
  });
});
