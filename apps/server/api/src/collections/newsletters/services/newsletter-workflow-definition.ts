import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import { createGenfeedActionNode } from '@genfeedai/actions';

export const NEWSLETTER_DRAFT_ACTION_ID = 'newsletter.generate-draft';
export const NEWSLETTER_TOPICS_ACTION_ID = 'newsletter.generate-topics';
export const NEWSLETTER_LOAD_DRAFT_ACTION_ID = 'newsletter.load-draft-context';
export const NEWSLETTER_LOAD_TOPICS_ACTION_ID = 'newsletter.load-topic-context';
export const NEWSLETTER_PERSIST_DRAFT_ACTION_ID = 'newsletter.persist-draft';
export const NEWSLETTER_DRAFT_WORKFLOW_ID = 'newsletter.draft-generation';
export const NEWSLETTER_TOPICS_WORKFLOW_ID = 'newsletter.topic-generation';

export function newsletterTopicsWorkflow(): SystemWorkflowGraphDefinition {
  return {
    canonicalId: NEWSLETTER_TOPICS_WORKFLOW_ID,
    organizationModule: 'publishing',
    definition: {
      edges: [
        {
          id: 'load-generate',
          source: 'load-context',
          target: 'generate-topics',
          targetHandle: 'state',
        },
      ],
      inputVariables: [
        { key: 'brandId', label: 'Brand', required: true, type: 'string' },
        {
          key: 'dto',
          label: 'Newsletter request',
          required: true,
          type: 'json',
        },
      ],
      nodes: [
        createGenfeedActionNode({
          actionId: NEWSLETTER_LOAD_TOPICS_ACTION_ID,
          id: 'load-context',
          inputVariableKeys: ['brandId', 'dto'],
        }),
        createGenfeedActionNode({
          actionId: NEWSLETTER_TOPICS_ACTION_ID,
          id: 'generate-topics',
        }),
      ],
    },
    description: 'Loads brand continuity and generates newsletter topics.',
    label: 'Newsletter Topic Generation',
    resultNodeId: 'generate-topics',
    retention: SystemWorkflowRetention.KEPT,
    version: 1,
  };
}

export function newsletterDraftWorkflow(): SystemWorkflowGraphDefinition {
  return {
    canonicalId: NEWSLETTER_DRAFT_WORKFLOW_ID,
    organizationModule: 'publishing',
    definition: {
      edges: [
        {
          id: 'load-generate',
          source: 'load-context',
          target: 'generate-draft',
          targetHandle: 'state',
        },
        {
          id: 'generate-persist',
          source: 'generate-draft',
          target: 'persist-draft',
          targetHandle: 'state',
        },
      ],
      inputVariables: [
        { key: 'brandId', label: 'Brand', required: true, type: 'string' },
        {
          key: 'dto',
          label: 'Newsletter request',
          required: true,
          type: 'json',
        },
      ],
      nodes: [
        createGenfeedActionNode({
          actionId: NEWSLETTER_LOAD_DRAFT_ACTION_ID,
          id: 'load-context',
          inputVariableKeys: ['brandId', 'dto'],
        }),
        createGenfeedActionNode({
          actionId: NEWSLETTER_DRAFT_ACTION_ID,
          id: 'generate-draft',
        }),
        createGenfeedActionNode({
          actionId: NEWSLETTER_PERSIST_DRAFT_ACTION_ID,
          id: 'persist-draft',
        }),
      ],
    },
    description:
      'Loads context, generates markdown, and persists a newsletter draft.',
    label: 'Newsletter Draft Generation',
    resultNodeId: 'persist-draft',
    retention: SystemWorkflowRetention.KEPT,
    version: 1,
  };
}
