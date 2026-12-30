import {
  actionNode,
  conditionNode,
} from '@api/collections/workflows/services/workflow-definition-nodes';
import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';

export const STREAK_MAINTENANCE_ACTION_IDS = {
  APPLY_FREEZE: 'streak.record.apply-freeze',
  BREAK: 'streak.record.break',
  DISCOVER_ORGANIZATIONS: 'streak.sweep.discover-organizations',
  DISCOVER_RECORDS: 'streak.organization.discover-records',
  EVALUATE: 'streak.record.evaluate',
} as const;

const STREAK_MAINTENANCE_WORKFLOW_IDS = {
  ORGANIZATION: 'streak.organization.process',
  RECORD: 'streak.record.process',
  SWEEP: 'streak.sweep',
} as const;

export function buildStreakSweepWorkflowDefinition(): SystemWorkflowGraphDefinition {
  return {
    canonicalId: STREAK_MAINTENANCE_WORKFLOW_IDS.SWEEP,
    definition: {
      edges: [
        {
          id: 'discover-organizations',
          source: 'discover-organizations',
          sourceHandle: 'items',
          target: 'process-organizations',
          targetHandle: 'items',
        },
        {
          id: 'discover-next-page',
          source: 'discover-organizations',
          sourceHandle: 'continuations',
          target: 'sweep-next-page',
          targetHandle: 'items',
        },
      ],
      inputVariables: [
        {
          key: 'request',
          label: 'Sweep request',
          required: true,
          type: 'json',
        },
      ],
      nodes: [
        actionNode(
          STREAK_MAINTENANCE_ACTION_IDS.DISCOVER_ORGANIZATIONS,
          'discover-organizations',
          0,
          ['request'],
        ),
        actionNode(
          'workflow.for-each-tenant',
          'process-organizations',
          180,
          [],
          {
            childWorkflowId: STREAK_MAINTENANCE_WORKFLOW_IDS.ORGANIZATION,
            failureMode: 'collect',
            itemInputKey: 'request',
            maxConcurrency: 3,
            mode: 'await',
          },
        ),
        actionNode('workflow.for-each', 'sweep-next-page', 360, [], {
          childWorkflowId: STREAK_MAINTENANCE_WORKFLOW_IDS.SWEEP,
          itemInputKey: 'request',
          mode: 'scheduled',
        }),
      ],
    },
    description:
      'Discovers a page of organizations with streaks, runs maintenance for each, and queues the next page.',
    label: 'Streak Maintenance Sweep',
    resultNodeId: 'process-organizations',
    retention: SystemWorkflowRetention.BACKGROUND,
    version: 2,
  };
}

export function buildStreakOrganizationWorkflowDefinition(): SystemWorkflowGraphDefinition {
  return {
    canonicalId: STREAK_MAINTENANCE_WORKFLOW_IDS.ORGANIZATION,
    definition: {
      edges: [
        {
          id: 'discover-records',
          source: 'discover-records',
          sourceHandle: 'items',
          target: 'process-records',
          targetHandle: 'items',
        },
        {
          id: 'discover-next-page',
          source: 'discover-records',
          sourceHandle: 'continuations',
          target: 'process-next-page',
          targetHandle: 'items',
        },
      ],
      inputVariables: [
        {
          key: 'request',
          label: 'Organization maintenance request',
          required: true,
          type: 'json',
        },
      ],
      nodes: [
        actionNode(
          STREAK_MAINTENANCE_ACTION_IDS.DISCOVER_RECORDS,
          'discover-records',
          0,
          ['request'],
        ),
        actionNode('workflow.for-each', 'process-records', 180, [], {
          childWorkflowId: STREAK_MAINTENANCE_WORKFLOW_IDS.RECORD,
          failureMode: 'collect',
          itemInputKey: 'request',
          maxConcurrency: 5,
          mode: 'await',
        }),
        actionNode('workflow.for-each', 'process-next-page', 360, [], {
          childWorkflowId: STREAK_MAINTENANCE_WORKFLOW_IDS.ORGANIZATION,
          itemInputKey: 'request',
          mode: 'scheduled',
        }),
      ],
    },
    description:
      'Discovers a page of live streak records, fans each into atomic maintenance, and queues the next page.',
    label: 'Process Organization Streaks',
    resultNodeId: 'process-records',
    retention: SystemWorkflowRetention.BACKGROUND,
    version: 2,
  };
}

export function buildStreakRecordWorkflowDefinition(): SystemWorkflowGraphDefinition {
  return {
    canonicalId: STREAK_MAINTENANCE_WORKFLOW_IDS.RECORD,
    definition: {
      edges: [
        {
          id: 'evaluate-freeze',
          source: 'evaluate',
          target: 'should-freeze',
          targetHandle: 'value',
        },
        {
          id: 'apply-freeze',
          source: 'should-freeze',
          sourceHandle: 'true',
          target: 'apply-freeze',
          targetHandle: 'evaluation',
        },
        {
          id: 'evaluate-break',
          source: 'evaluate',
          target: 'should-break',
          targetHandle: 'value',
        },
        {
          id: 'break-streak',
          source: 'should-break',
          sourceHandle: 'true',
          target: 'break-streak',
          targetHandle: 'evaluation',
        },
      ],
      inputVariables: [
        {
          key: 'request',
          label: 'Streak record',
          required: true,
          type: 'json',
        },
      ],
      nodes: [
        actionNode(STREAK_MAINTENANCE_ACTION_IDS.EVALUATE, 'evaluate', 0, [
          'request',
        ]),
        conditionNode(
          'should-freeze',
          'Use streak freeze?',
          'shouldUseFreeze',
          120,
        ),
        actionNode(
          STREAK_MAINTENANCE_ACTION_IDS.APPLY_FREEZE,
          'apply-freeze',
          240,
        ),
        conditionNode('should-break', 'Break streak?', 'shouldBreak', 120),
        actionNode(STREAK_MAINTENANCE_ACTION_IDS.BREAK, 'break-streak', 240),
      ],
    },
    description:
      'Evaluates one streak record and applies a freeze or break when due.',
    label: 'Process Streak Record',
    resultNodeId: 'evaluate',
    retention: SystemWorkflowRetention.BACKGROUND,
    version: 2,
  };
}
