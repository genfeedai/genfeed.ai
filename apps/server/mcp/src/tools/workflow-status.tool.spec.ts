import type { ClientService } from '@mcp/services/client.service';
import { handleWorkflowStatusTool } from '@mcp/tools/workflow-status.tool';
import { describe, expect, it, vi } from 'vitest';

const template = {
  category: 'generation',
  description: 'Three YouTube thumbnails and a script',
  estimate: { credits: 21, status: 'quoted', unpricedNodeIds: [] },
  id: 'youtube-thumbnail-script',
  inputs: [{ key: 'titleText', label: 'Title', required: true, type: 'text' }],
  name: 'YouTube Thumbnail and Script Generator',
  outputs: ['image', 'text'],
  variations: 3,
};

function clientWith(templates: unknown[]) {
  const listWorkflowTemplates = vi.fn().mockResolvedValue(templates);
  return {
    client: { listWorkflowTemplates } as unknown as ClientService,
    listWorkflowTemplates,
  };
}

describe('get_workflow_templates', () => {
  it('searches the catalog by the deliverable', async () => {
    const { client, listWorkflowTemplates } = clientWith([template]);

    const result = await handleWorkflowStatusTool(
      client,
      'get_workflow_templates',
      { query: ' youtube thumbnail ' },
    );

    expect(listWorkflowTemplates).toHaveBeenCalledWith('youtube thumbnail');
    expect(result.content[0]?.text).toContain('(youtube-thumbnail-script)');
  });

  it('lists the whole catalog without a query', async () => {
    const { client, listWorkflowTemplates } = clientWith([template]);

    await handleWorkflowStatusTool(client, 'get_workflow_templates', {});

    expect(listWorkflowTemplates).toHaveBeenCalledWith(undefined);
  });

  it('answers without the fields only the ChatGPT tool list uses', async () => {
    const { client } = clientWith([
      {
        ...template,
        effect: 'internal',
        isDestructive: true,
        isOpenWorld: true,
      },
    ]);

    const result = await handleWorkflowStatusTool(
      client,
      'get_workflow_templates',
      {},
    );

    expect(result.structuredContent).toEqual({ data: [template] });
  });

  it('tells the agent to generate directly when nothing matches', async () => {
    const { client } = clientWith([]);

    const result = await handleWorkflowStatusTool(
      client,
      'get_workflow_templates',
      { query: 'xylophone' },
    );

    expect(result.content[0]?.text).toBe(
      'No catalog workflow matches "xylophone". Generate it directly.',
    );
  });
});
