import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import { describe, expect, it } from 'vitest';

/**
 * The names of the API client methods a call reached, on an API whose catalog
 * answers a lookup with `lookupStatus`.
 */
async function callWorkflow(
  action: string,
  input: Record<string, unknown>,
  lookupStatus = 404,
) {
  const reached: string[] = [];
  const client = new Proxy(
    {},
    {
      get: (_target, method) => async () => {
        if (method === 'inspectWorkflowTemplate' && lookupStatus !== 200)
          throw new McpUpstreamError('Lookup failed', { status: lookupStatus });
        reached.push(String(method));
        return { creditsUsed: 0, data: {}, success: true };
      },
    },
  ) as ClientService;
  const registry = new ToolRegistryService(client, createMockLogger());
  const result = await registry.handleToolCall({
    arguments: { action, input },
    name: 'manage_workflow',
  });
  return { reached, result };
}

describe('manage_workflow runs only what the catalog has', () => {
  it.each([
    ['execute', { workflowId: 'clipper-analyze' }],
    ['install', { canonicalId: 'clipper-analyze' }],
  ])('%s refuses an internal id and starts nothing', async (action, input) => {
    const { reached, result } = await callWorkflow(action, input);
    expect(result).toMatchObject({ isError: true });
    expect(JSON.stringify(result.content)).toContain(
      'not a workflow this tool',
    );
    expect(reached).toEqual([]);
  });

  it.each([
    ['execute', { workflowId: 'ad-remix-review' }],
    ['execute', { workflowId: testId('workflow') }],
    ['install', { canonicalId: 'daily-trends-digest' }],
  ])('%s sends a listed or saved id to the API', async (action, input) => {
    const { reached } = await callWorkflow(action, input);
    expect(reached.length).toBeGreaterThan(0);
  });

  it('runs a workflow that joined the catalog after this build', async () => {
    const { reached } = await callWorkflow(
      'execute',
      { workflowId: 'brand-new-workflow' },
      200,
    );
    expect(reached[0]).toBe('inspectWorkflowTemplate');
    expect(reached.length).toBeGreaterThan(1);
  });

  it('starts nothing when the catalog cannot be read', async () => {
    const { reached, result } = await callWorkflow(
      'execute',
      { workflowId: 'brand-new-workflow' },
      503,
    );
    expect(result).toMatchObject({ isError: true });
    expect(JSON.stringify(result)).not.toContain('not a workflow this tool');
    expect(reached).toEqual([]);
  });
});
