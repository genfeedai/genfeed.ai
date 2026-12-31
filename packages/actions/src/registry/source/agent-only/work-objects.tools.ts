import type { SourceTool } from '../../../interfaces/source-tool.interface';

export const AGENT_WORK_OBJECT_TOOLS: SourceTool[] = [
  {
    name: 'request_input',
    creditCost: 0,
    requiredRole: 'user',
    description:
      'Ask one or more consequential format, source, variant or path choices in a docked question drawer. Always use this instead of asking in prose. When 2 to 5 brief details are missing, pass them together in `questions` in one call instead of splitting across turns. Stop and wait for the answer before spending.',
    parameters: {
      type: 'object',
      required: ['requestId', 'title'],
      properties: {
        requestId: { type: 'string' },
        title: { type: 'string' },
        prompt: {
          type: 'string',
          description:
            'Single-question prompt text. Required unless `questions` is provided.',
        },
        recommendedOptionId: { type: 'string' },
        dismissible: {
          type: 'boolean',
          description:
            'Allow dismissing the question drawer without answering; defaults to false.',
        },
        allowFreeText: {
          type: 'boolean',
          description: 'Allow a typed answer; defaults to true.',
        },
        isMultiSelect: {
          type: 'boolean',
          description:
            'Allow multiple options before confirmation; defaults to false.',
        },
        maxSelections: { type: 'integer', minimum: 1, maximum: 9 },
        options: {
          type: 'array',
          maxItems: 9,
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              label: { type: 'string' },
              description: { type: 'string' },
            },
            required: ['id', 'label'],
          },
        },
        questions: {
          type: 'array',
          maxItems: 5,
          minItems: 1,
          description:
            'Optional batch of 1 to 5 sequential questions answered in one drawer before the run continues.',
          items: {
            type: 'object',
            required: ['id', 'prompt', 'options'],
            properties: {
              id: { type: 'string' },
              header: { type: 'string' },
              title: { type: 'string' },
              prompt: { type: 'string' },
              recommendedOptionId: { type: 'string' },
              allowFreeText: { type: 'boolean' },
              isMultiSelect: { type: 'boolean' },
              maxSelections: { type: 'integer', minimum: 1, maximum: 9 },
              options: {
                type: 'array',
                maxItems: 9,
                minItems: 1,
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    label: { type: 'string' },
                    description: { type: 'string' },
                  },
                  required: ['id', 'label'],
                },
              },
            },
          },
        },
      },
    },
  },
  {
    name: 'present_work_object',
    creditCost: 0,
    requiredRole: 'user',
    description:
      'Persist a script, table or brief in Library and show it inline for editing and review before generation. Reuse objectKey on retries. Generation stays blocked until reviewed or explicitly skipped.',
    parameters: {
      type: 'object',
      required: ['objectKey', 'kind', 'title'],
      properties: {
        objectKey: { type: 'string' },
        kind: { type: 'string', enum: ['table', 'script', 'brief'] },
        title: { type: 'string' },
        body: { type: 'string' },
        columns: {
          type: 'array',
          items: {
            type: 'object',
            properties: { key: { type: 'string' }, label: { type: 'string' } },
            required: ['key', 'label'],
          },
        },
        rows: {
          type: 'array',
          maxItems: 500,
          items: { type: 'object', additionalProperties: { type: 'string' } },
        },
      },
    },
  },
  {
    name: 'ingest_source_media',
    creditCost: 0,
    requiredRole: 'user',
    description:
      'Import a direct file URL or attach an existing canonical Library image, audio or video to this session. This creates a scoped Library asset with extracted metadata before generation. YouTube links are refused: ask the person to upload the file. Failed imports are recoverable; do not generate until source ingest succeeds.',
    parameters: {
      type: 'object',
      properties: {
        ingredientId: { type: 'string' },
        url: { type: 'string' },
        title: { type: 'string' },
        kind: { type: 'string', enum: ['video', 'image', 'audio'] },
      },
    },
  },
  {
    name: 'update_task_list',
    creditCost: 0,
    requiredRole: 'user',
    description:
      'Show the person the named phases of a multi-step build (three or more steps) and which one is running. Send the whole list each time with a status per task. Call it before the first step, send it in the same round as the next tool call when a phase finishes, and mark every task completed at the end. Skip it for a single quick action.',
    parameters: {
      type: 'object',
      required: ['tasks'],
      properties: {
        tasks: {
          type: 'array',
          maxItems: 12,
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              label: {
                type: 'string',
                description: 'Short phase name, such as "Write the script".',
              },
              status: {
                type: 'string',
                enum: ['pending', 'active', 'completed', 'failed', 'cancelled'],
              },
              detail: { type: 'string' },
            },
            required: ['id', 'label', 'status'],
          },
        },
      },
    },
  },
];
