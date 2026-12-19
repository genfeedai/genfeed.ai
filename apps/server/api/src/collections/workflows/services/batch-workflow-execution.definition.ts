import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-definition';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import { createGenfeedActionNode } from '@genfeedai/actions';

export const BATCH_WORKFLOW_EXECUTION_ID = 'workflow.batch.execute';

export function buildBatchWorkflowExecutionDefinition(): SystemWorkflowGraphDefinition {
  return {
    canonicalId: BATCH_WORKFLOW_EXECUTION_ID,
    definition: {
      edges: [],
      inputVariables: [
        {
          key: 'childWorkflowId',
          label: 'Child workflow ID',
          required: true,
          type: 'text',
        },
        {
          key: 'childWorkflowVersionId',
          label: 'Child workflow version ID',
          required: true,
          type: 'text',
        },
        {
          key: 'items',
          label: 'Items',
          required: true,
          type: 'json',
        },
        {
          key: 'itemInputKey',
          label: 'Input each item feeds',
          required: true,
          type: 'text',
        },
        {
          key: 'baseInput',
          label: 'Inputs shared by every item',
          required: false,
          type: 'json',
        },
      ],
      nodes: [
        createGenfeedActionNode({
          actionId: 'workflow.for-each',
          id: 'execute-items',
          inputVariableKeys: [
            'childWorkflowId',
            'childWorkflowVersionId',
            'items',
            'itemInputKey',
            'baseInput',
          ],
          parameters: {
            failureMode: 'collect-unless-all-failed',
            maxConcurrency: 2,
            mode: 'await',
          },
          position: { x: 0, y: 0 },
        }),
      ],
    },
    description:
      'Runs one immutable tenant workflow version once per item, feeding each item to one input.',
    label: 'Execute Workflow Batch',
    resultNodeId: 'execute-items',
    retention: SystemWorkflowRetention.KEPT,
    version: 2,
  };
}
