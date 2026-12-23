import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import { describe, expect, it } from 'vitest';

/** The names of the API client methods a call reached. */
async function callWorkflow(action: string, input: Record<string, unknown>) {
  const reached: string[] = [];
  const client = new Proxy(
    {},
    {
      get: (_target, method) => async () => {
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

describe('manage_workflow runs only what its definition lists', () => {
  it.each([
    ['execute', { workflowId: 'clipper-analyze' }],
    ['install', { canonicalId: 'clipper-analyze' }],
  ])(
    '%s refuses an unlisted id before the API is called',
    async (action, input) => {
      const { reached, result } = await callWorkflow(action, input);
      expect(result).toMatchObject({ isError: true });
      expect(JSON.stringify(result.content)).toContain(
        'not a workflow this tool',
      );
      expect(reached).toEqual([]);
    },
  );

  it.each([
    ['execute', { workflowId: 'ad-remix-review' }],
    ['execute', { workflowId: testId('workflow') }],
    ['install', { canonicalId: 'daily-trends-digest' }],
  ])('%s sends a listed or saved id to the API', async (action, input) => {
    const { reached } = await callWorkflow(action, input);
    expect(reached.length).toBeGreaterThan(0);
  });
});
