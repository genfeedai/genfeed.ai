import type { SourceTool } from '../../interfaces/source-tool.interface';
import { JSON_OBJECT_SCHEMA } from '../contracts/schema-builders';
import {
  WORKFLOW_EDGE_SCHEMA,
  WORKFLOW_INPUT_VARIABLE_SCHEMA,
  WORKFLOW_NODE_SCHEMA,
} from './schemas/workflow-input.schemas';

export const OVERLAP_WORKFLOW_TOOLS: SourceTool[] = [
  {
    creditCost: 0,
    description:
      'Create a workflow: direct graph, a recurring scaffold, or natural-language generation. Editable in the Workflows app.',
    name: 'create_workflow',
    parameters: {
      properties: {
        aspectRatio: {
          description: 'Aspect ratio for recurring assets.',
          enum: ['1:1', '4:5', '9:16', '16:9'],
          type: 'string',
        },
        brandId: {
          description: 'Brand ID; defaults to the selected brand.',
          type: 'string',
        },
        contentType: {
          description: 'Content type for the recurring scaffold.',
          enum: ['image', 'video', 'post', 'newsletter'],
          type: 'string',
        },
        count: {
          description: 'Assets to generate per scheduled run.',
          type: 'number',
        },
        description: {
          description: 'Natural-language description.',
          type: 'string',
        },
        diversityMode: {
          description: 'Variation level for recurring assets.',
          enum: ['low', 'medium', 'high'],
          type: 'string',
        },
        edges: {
          items: WORKFLOW_EDGE_SCHEMA,
          type: 'array',
        },
        inputVariables: {
          description: 'Input variable definitions.',
          items: WORKFLOW_INPUT_VARIABLE_SCHEMA,
          type: 'array',
        },
        isScheduleEnabled: {
          type: 'boolean',
        },
        label: {
          description: 'Label shown in the Workflows app.',
          type: 'string',
        },
        metadata: {
          ...JSON_OBJECT_SCHEMA,
        },
        model: {
          description: 'Model override for recurring flows.',
          type: 'string',
        },
        negativePrompt: {
          description: 'What recurring generations should avoid.',
          type: 'string',
        },
        nodes: {
          items: WORKFLOW_NODE_SCHEMA,
          type: 'array',
        },
        prompt: {
          description: 'Recurring generation brief (with schedule).',
          type: 'string',
        },
        schedule: {
          description: 'Cron expression for recurrence.',
          type: 'string',
        },
        sourceAssetId: {
          description: 'Source asset ID for the brief.',
          type: 'string',
        },
        styleNotes: {
          description: 'Creative direction or brand guardrails.',
          type: 'string',
        },
        targetPlatforms: {
          description: 'Platform hints for generation.',
          items: { type: 'string' },
          type: 'array',
        },
        templateId: {
          type: 'string',
        },
        timezone: {
          description: 'Schedule timezone.',
          type: 'string',
        },
        trigger: {
          type: 'string',
        },
      },
      required: ['label'],
      type: 'object',
    },
    requiredRole: 'user',
  },
  {
    creditCost: 0,
    description:
      'Execute an existing workflow immediately. Select nodeIds to rerun edited steps while reusing locked outputs; pass required variables for full or partial execution. Pass items and itemInputKey to run it once per item (up to 100): each item feeds that input and variables hold the inputs every item shares. Add quote to get the price of one item and of the whole batch without starting anything. A catalog key as workflowId installs and runs it in one call. Pass variations to make fewer than all of the variations the workflow declares.',
    mcpDescription:
      'Run a workflow now. nodeIds reruns edited steps using locked outputs; supply required variables for full/partial runs. items + itemInputKey runs it once per item (max 100; Library asset ids or URLs for media inputs); quote prices the batch and starts nothing. workflowId may be a catalog key: it installs and runs in this one call. variations: 1 makes a single version (each variation is a separate charge); get_workflow_run lists every variation with its Library asset id.',
    name: 'execute_workflow',
    parameters: {
      properties: {
        itemInputKey: {
          description:
            'With items: key of the workflow input each item feeds, such as sourceImage.',
          type: 'string',
        },
        items: {
          description:
            'Run the workflow once per item (1 to 100). For an image, video or audio input pass Library asset ids or URLs; for a text input pass strings.',
          items: { type: 'string' },
          maxItems: 100,
          minItems: 1,
          type: 'array',
        },
        nodeIds: {
          description:
            'Nonempty list of node IDs to rerun. Include affected downstream steps; unavailable dependencies fail explicitly.',
          items: { minLength: 1, type: 'string' },
          minItems: 1,
          uniqueItems: true,
          type: 'array',
        },
        quote: {
          description:
            'With items: return the price of one item and of the batch, and start nothing.',
          type: 'boolean',
        },
        respectLocks: {
          default: true,
          description:
            'Reuse locked outputs by default; set false to regenerate selected locked nodes.',
          type: 'boolean',
        },
        variables: {
          description:
            'Variables to pass to the workflow (e.g., topic, style, platforms). With items these are the inputs every item shares.',
          ...JSON_OBJECT_SCHEMA,
        },
        variations: {
          description:
            'How many variations to make, from 1 to the number the workflow declares (find_workflows shows it). Omit for all of them; each one is a separate charge, so pass 1 when the user wants a single version. The branches not run are reported as skipped.',
          minimum: 1,
          type: 'integer',
        },
        workflowId: {
          description:
            'ID of a saved workflow, or the key of a catalog workflow (such as youtube-thumbnail-script), which is installed into the workspace on first use and then run, in this one call.',
          type: 'string',
        },
      },
      required: ['workflowId'],
      type: 'object',
    },
    requiredRole: 'user',
  },
];
