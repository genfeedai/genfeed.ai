import { createTemplateActionNode } from '@api/collections/workflows/templates/template-action-node';
import type { WorkflowTemplate } from '@api/collections/workflows/templates/workflow-templates';
export const CONTENT_LEARNING_ACTION_IDS = {
  RECONCILE: 'content-learning.reconcile',
  CHECKPOINT: 'content-learning.checkpoint',
  ACCOUNT_REBUILD: 'content-learning.account-rebuild',
  DATASET_TRAIN: 'content-learning.dataset-train',
  EVALUATE: 'content-learning.evaluate',
  RETENTION: 'content-learning.retention',
} as const;
export type ContentLearningActionId =
  (typeof CONTENT_LEARNING_ACTION_IDS)[keyof typeof CONTENT_LEARNING_ACTION_IDS];
const CONTENT_LEARNING_COPY: Record<
  ContentLearningActionId,
  { name: string; description: string }
> = {
  [CONTENT_LEARNING_ACTION_IDS.RECONCILE]: {
    name: 'Reconcile Content Learning',
    description:
      'Find posts that are missing learning checkpoints and queue them.',
  },
  [CONTENT_LEARNING_ACTION_IDS.CHECKPOINT]: {
    name: 'Collect Learning Checkpoint',
    description: 'Record how one published post performed at a set age.',
  },
  [CONTENT_LEARNING_ACTION_IDS.ACCOUNT_REBUILD]: {
    name: 'Rebuild Account Learning',
    description: 'Recalculate what one account has learned from its results.',
  },
  [CONTENT_LEARNING_ACTION_IDS.DATASET_TRAIN]: {
    name: 'Train Content Learning Dataset',
    description: 'Run one authorized training job on a learning dataset.',
  },
  [CONTENT_LEARNING_ACTION_IDS.EVALUATE]: {
    name: 'Evaluate Content Learning',
    description: 'Run one authorized evaluation of the learning results.',
  },
  [CONTENT_LEARNING_ACTION_IDS.RETENTION]: {
    name: 'Clean Up Learning Evidence',
    description: 'Remove learning evidence that has passed its expiry date.',
  },
};
export const CONTENT_LEARNING_WORKFLOW_TEMPLATES: WorkflowTemplate[] =
  Object.values(CONTENT_LEARNING_ACTION_IDS).map((id) => ({
    id,
    ...CONTENT_LEARNING_COPY[id],
    category: 'analytics',
    version:
      id === CONTENT_LEARNING_ACTION_IDS.RECONCILE ||
      id === CONTENT_LEARNING_ACTION_IDS.CHECKPOINT
        ? 2
        : 1,
    changeSummary:
      id === CONTENT_LEARNING_ACTION_IDS.RECONCILE ||
      id === CONTENT_LEARNING_ACTION_IDS.CHECKPOINT
        ? 'Refresh committed learning evidence through bounded account and scope pages.'
        : 'Persist evidence and receipts through the background workflow queue.',
    ...(id === CONTENT_LEARNING_ACTION_IDS.RECONCILE
      ? { schedule: '*/5 * * * *', isScheduleEnabled: true }
      : id === CONTENT_LEARNING_ACTION_IDS.RETENTION
        ? { schedule: '20 3 * * *', isScheduleEnabled: true }
        : { isScheduleEnabled: false }),
    inputVariables: [
      { key: 'postId', label: 'Post', type: 'text', required: false },
      { key: 'credentialId', label: 'Account', type: 'text', required: false },
      { key: 'scopeKey', label: 'Cell', type: 'text', required: false },
      {
        key: 'operationId',
        label: 'Authorized operation',
        type: 'text',
        required: false,
      },
      ...(id === CONTENT_LEARNING_ACTION_IDS.RECONCILE
        ? [
            {
              key: 'materializationOnly',
              label: 'Materialization only',
              type: 'boolean',
              required: false,
            },
            {
              key: 'accountCursor',
              label: 'Account cursor',
              type: 'text',
              required: false,
            },
            {
              key: 'scopeCursor',
              label: 'Scope cursor',
              type: 'text',
              required: false,
            },
            {
              key: 'refreshBucket',
              label: 'Refresh bucket',
              type: 'number',
              required: false,
            },
          ]
        : []),
    ],
    nodes: [
      createTemplateActionNode(id, {
        id: 'learning-action',
        position: { x: 0, y: 0 },
        data: {
          label: 'Process learning operation',
          ...(id === CONTENT_LEARNING_ACTION_IDS.RECONCILE ||
          id === CONTENT_LEARNING_ACTION_IDS.CHECKPOINT
            ? {
                config: {},
                inputVariableKeys: [
                  'postId',
                  'credentialId',
                  'scopeKey',
                  'operationId',
                  ...(id === CONTENT_LEARNING_ACTION_IDS.RECONCILE
                    ? [
                        'materializationOnly',
                        'accountCursor',
                        'scopeCursor',
                        'refreshBucket',
                      ]
                    : []),
                ],
              }
            : {
                config: {
                  postId: '{{inputs.postId}}',
                  credentialId: '{{inputs.credentialId}}',
                  scopeKey: '{{inputs.scopeKey}}',
                  operationId: '{{inputs.operationId}}',
                },
              }),
        },
      }),
    ],
    edges: [],
  }));
