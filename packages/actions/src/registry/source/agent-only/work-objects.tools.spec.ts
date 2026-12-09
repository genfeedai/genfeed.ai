import { describe, expect, it } from 'vitest';
import { getActionDefinition } from '../../action-registry';
import { getToolsForSurface } from '../../tool-registry';
import { AGENT_WORK_OBJECT_TOOLS } from './work-objects.tools';

describe('Agent work-object contracts', () => {
  it('exposes one to nine selectable choices and optional batched questions in request_input', () => {
    expect(getActionDefinition('request_input')?.inputSchema).toMatchObject({
      properties: {
        dismissible: { type: 'boolean' },
        options: {
          items: { required: ['id', 'label'], type: 'object' },
          maxItems: 9,
          minItems: 1,
          type: 'array',
        },
        questions: {
          items: { required: ['id', 'prompt', 'options'], type: 'object' },
          maxItems: 5,
          minItems: 1,
          type: 'array',
        },
      },
      required: expect.arrayContaining(['requestId', 'title']),
    });
  });

  it('keeps every extracted work-object tool available exactly once to Agent', () => {
    const names = getToolsForSurface('agent').map((tool) => tool.name);
    expect(AGENT_WORK_OBJECT_TOOLS.map((tool) => tool.name)).toEqual([
      'request_input',
      'present_work_object',
      'ingest_source_media',
      'update_task_list',
    ]);
    for (const tool of AGENT_WORK_OBJECT_TOOLS) {
      expect(names.filter((name) => name === tool.name)).toHaveLength(1);
    }
  });
});
