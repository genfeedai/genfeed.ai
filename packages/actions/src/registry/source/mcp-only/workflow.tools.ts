import type { SourceTool } from '../../../interfaces/source-tool.interface';

export const MCP_WORKFLOW_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description:
      'Get the current status and progress of a workflow, including step completion details.',
    name: 'get_workflow_status',
    parameters: {
      properties: {
        workflowId: {
          description: 'ID of the workflow to check',
          type: 'string',
        },
      },
      required: ['workflowId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'List the catalog workflows, each with its key, inputs, outputs, number of variations and the price of one run. Pass query with the deliverable (such as youtube thumbnail) to find the workflow that makes it. Run one with execute_workflow and its key as workflowId.',
    name: 'get_workflow_templates',
    parameters: {
      properties: {
        query: {
          description:
            'The deliverable to find, such as "youtube thumbnail". Omit to list every catalog workflow.',
          type: 'string',
        },
      },
      type: 'object',
    },
    requiredRole: 'user',
  },
];
