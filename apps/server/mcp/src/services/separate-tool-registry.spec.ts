import type { McpWorkflowEffect } from '@genfeedai/actions';
import { McpApprovalStatus } from '@genfeedai/contracts';
import type { McpRole } from '@genfeedai/mcp-kit';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import type { McpPermissions } from '@mcp/services/mcp-permissions';
import { SeparateToolRegistry } from '@mcp/services/separate-tool-registry';
import { SeparateWorkflowCatalog } from '@mcp/services/separate-workflow-catalog';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import type { WorkflowTemplate } from '@mcp/shared/interfaces/workflow.interface';

const template = (
  id: string,
  effect: McpWorkflowEffect,
  isOpenWorld = effect !== 'internal',
): WorkflowTemplate => ({
  category: 'general',
  description: 'Makes one',
  effect,
  estimate: { credits: 1, status: 'quoted', unpricedNodeIds: [] },
  id,
  inputs: [{ key: 'topic', label: 'Topic', required: false, type: 'text' }],
  isDestructive: effect !== 'internal',
  isOpenWorld,
  name: id,
  outputs: [],
  variations: 1,
});

function build({
  permissions,
  requiresApproval = false,
  isRunDestructive = requiresApproval,
  isRunOpenWorld = requiresApproval,
  runEffect = requiresApproval ? 'external' : 'internal',
  role = 'user',
}: {
  isRunDestructive?: boolean;
  isRunOpenWorld?: boolean;
  permissions?: McpPermissions;
  requiresApproval?: boolean;
  runEffect?: McpWorkflowEffect | null;
  role?: McpRole;
} = {}) {
  const client = {
    createApproval: vi.fn().mockResolvedValue({
      id: 'approval-1',
      status: McpApprovalStatus.PENDING,
      toolName: 'execute_workflow',
    }),
    evaluateMcpToolResult: vi.fn(async (_name: string, content: string) => ({
      content,
      isBlocked: false,
    })),
    executeAgentTool: vi.fn().mockResolvedValue({
      creditsUsed: 0,
      data: { id: 'run-1' },
      success: true,
    }),
    inspectWorkflowTemplate: vi.fn().mockResolvedValue({}),
    isApprovalRequired: vi.fn().mockResolvedValue(true),
    listWorkflowTemplates: vi
      .fn()
      .mockResolvedValue([
        template('content-loop', 'external'),
        template('image-series', 'internal', true),
        template('founder-x-post', 'internal'),
        template('brand-new-workflow', 'internal'),
        template('mystery', 'unknown'),
      ]),
    readPublishApproval: vi.fn().mockResolvedValue({
      isRunDestructive,
      isRunOpenWorld,
      requiresApproval,
      runEffect,
      workflowFingerprint: 'graph-1',
    }),
    scheduler: { previewReleasePolicyHolds: vi.fn().mockResolvedValue([]) },
  };
  const registry = new ToolRegistryService(
    client as unknown as ClientService,
    createMockLogger(),
    role,
    undefined,
    'standard',
    false,
    undefined,
    undefined,
    undefined,
    permissions,
  );
  const separate = new SeparateToolRegistry({
    catalog: new SeparateWorkflowCatalog(),
    client: client as unknown as ClientService,
    listStandardTools: () => registry.getTools(),
    registry,
  });
  return { client, separate };
}

const names = async (registry: SeparateToolRegistry) =>
  (await registry.listTools()).map(({ name }) => name);

describe('SeparateToolRegistry', () => {
  it('lists a workflow the catalog has and this build has never heard of', async () => {
    const listed = await names(build().separate);
    expect(listed).toContain('run_brand_new_workflow');
    expect(listed).toContain('run_content_loop');
    expect(listed).not.toContain('run_mystery');
  });

  it('runs the operation a tool is named after', async () => {
    const { client, separate } = build();
    await separate.handleToolCall({ arguments: {}, name: 'get_account' });
    expect(client.executeAgentTool).toHaveBeenCalledWith(
      'get_account',
      expect.anything(),
      undefined,
    );
  });

  it('starts a workflow that stays inside the workspace', async () => {
    const { client, separate } = build();
    await separate.handleToolCall({
      arguments: { brandId: 'brand-1', inputs: { topic: 'Rockets' } },
      name: 'run_image_series',
    });
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.executeAgentTool).toHaveBeenCalledWith(
      'execute_workflow',
      expect.objectContaining({
        brandId: 'brand-1',
        variables: { topic: 'Rockets' },
        workflowId: 'image-series',
      }),
      undefined,
    );
  });

  it('starts nothing when the run would publish: it waits for approval', async () => {
    const { client, separate } = build({ requiresApproval: true });
    // Even with "Require approval for MCP requests" switched off.
    client.isApprovalRequired.mockResolvedValue(false);

    const result = await separate.handleToolCall({
      arguments: { brandId: 'brand-1', inputs: { topic: 'Rockets' } },
      name: 'run_content_loop',
    });

    const call = {
      brandId: 'brand-1',
      variables: { topic: 'Rockets' },
      workflowId: 'content-loop',
    };
    expect(client.readPublishApproval).toHaveBeenCalledWith(
      'execute_workflow',
      call,
    );
    expect(client.createApproval).toHaveBeenCalledWith('execute_workflow', {
      ...call,
      workflowFingerprint: 'graph-1',
    });
    expect(client.executeAgentTool).not.toHaveBeenCalledWith(
      'execute_workflow',
      expect.anything(),
      undefined,
    );
    expect(result.isError).toBeUndefined();
    expect(JSON.stringify(result.content)).toContain('Not done yet');
    expect(result.structuredContent).toMatchObject({
      approvalId: 'approval-1',
    });
  });

  it.each([
    ['run_image_series', 'external', 'now publishes or sends'],
    ['run_image_series', 'unknown', 'cannot tell'],
    ['run_content_loop', 'unknown', 'cannot tell'],
  ] as const)(
    'refuses %s when the copy it would run is %s',
    async (name, runEffect, reason) => {
      const { client, separate } = build({ requiresApproval: true, runEffect });
      const result = await separate.handleToolCall({
        arguments: { brandId: 'brand-1' },
        name,
      });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).toContain(reason);
      expect(JSON.stringify(result)).toContain('Run it in the Genfeed app.');
      // Not even an approval: approving it would still run an untrue tool.
      expect(client.createApproval).not.toHaveBeenCalled();
      expect(client.executeAgentTool).not.toHaveBeenCalled();
    },
  );

  it('refuses a copy that now uses the public web when its tool does not say so', async () => {
    const { client, separate } = build({ isRunOpenWorld: true });
    const run = (name: string) =>
      separate.handleToolCall({ arguments: { brandId: 'brand-1' }, name });

    const refused = await run('run_founder_x_post');
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused)).toContain('may now use public web content');
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.executeAgentTool).not.toHaveBeenCalled();

    // A tool that says so starts, and still asks for no approval.
    await run('run_image_series');
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.executeAgentTool).toHaveBeenCalledTimes(1);
  });

  it('refuses a copy that can now change saved content when its tool does not say so', async () => {
    const { client, separate } = build({ isRunDestructive: true });
    const result = await separate.handleToolCall({
      arguments: { brandId: 'brand-1' },
      name: 'run_image_series',
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain('change saved content');
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.executeAgentTool).not.toHaveBeenCalled();
  });

  it('refuses a run when the API does not say what it does', async () => {
    const { client, separate } = build();
    client.readPublishApproval.mockResolvedValue({ requiresApproval: false });
    const result = await separate.handleToolCall({
      arguments: { brandId: 'brand-1' },
      name: 'run_image_series',
    });
    expect(result.isError).toBe(true);
    expect(client.executeAgentTool).not.toHaveBeenCalled();
  });

  it('starts nothing when the approval check fails', async () => {
    const { client, separate } = build();
    client.readPublishApproval.mockRejectedValue(new Error('unavailable'));
    const result = await separate.handleToolCall({
      arguments: { brandId: 'brand-1' },
      name: 'run_image_series',
    });
    expect(result.isError).toBe(true);
    expect(client.executeAgentTool).not.toHaveBeenCalled();
  });

  it('asks the person before it publishes a post', async () => {
    const { client, separate } = build();
    const result = await separate.handleToolCall({
      arguments: { releaseId: 'release-1' },
      name: 'publish_post_now',
    });
    expect(result.structuredContent).toMatchObject({
      code: 'confirmation_required',
      toolName: 'publish_post_now',
    });
    expect(client.executeAgentTool).not.toHaveBeenCalled();
  });

  it.each([
    'execute_workflow',
    'find_tools',
    'get_context',
    'manage_workflow',
    'run_daily_trends_digest',
    'run_mystery',
    'run_not_in_the_catalog',
  ])('refuses %s, which it does not list', async (name) => {
    const { client, separate } = build();
    const result = await separate.handleToolCall({
      arguments: { action: 'execute', input: { workflowId: 'content-loop' } },
      name,
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain('Unknown tool');
    expect(client.executeAgentTool).not.toHaveBeenCalled();
  });

  it('lists and runs only what the connection was granted', async () => {
    const { client, separate } = build({
      permissions: { scopes: ['brands:read'] },
    });
    const listed = await names(separate);
    expect(listed).toContain('get_brands');
    expect(listed).not.toContain('create_post');
    expect(listed.filter((name) => name.startsWith('run_'))).toEqual([]);
    expect(client.listWorkflowTemplates).not.toHaveBeenCalled();

    for (const name of ['create_post', 'run_content_loop']) {
      const result = await separate.handleToolCall({ arguments: {}, name });
      expect(result.isError, name).toBe(true);
    }
    expect(client.executeAgentTool).not.toHaveBeenCalled();
  });
});

describe('the workflow reads of SeparateToolRegistry', () => {
  const catalog = [
    template('daily-trends-digest', 'external'),
    template('daily-trend-loop', 'internal'),
    template('mystery', 'unknown'),
  ];
  const automations = catalog.map(({ id }) => ({
    canonicalId: id,
    family: 'product',
    installable: true,
    installed: false,
    label: id,
  }));

  function buildReads(permissions?: McpPermissions) {
    const built = build({ permissions });
    built.client.listWorkflowTemplates.mockResolvedValue(catalog);
    Object.assign(built.client, {
      listSystemWorkflowCatalog: vi.fn().mockResolvedValue(automations),
    });
    return built;
  }

  it.each([
    ['get_workflow_templates', { query: 'trend' }],
    ['get_automation_catalog', {}],
  ])(
    '%s answers only with workflows that have a run_ tool',
    async (name, args) => {
      const { separate } = buildReads();
      const result = await separate.handleToolCall({ arguments: args, name });

      const answer = JSON.stringify(result);
      expect(await names(separate)).toContain('run_daily_trend_loop');
      expect(answer).toContain('daily-trend-loop');
      expect(answer).not.toContain('daily-trends-digest');
      expect(answer).not.toContain('mystery');
    },
  );

  it.each([
    ['get_workflow_templates', { query: 'trend' }],
    ['get_automation_catalog', {}],
  ])(
    '%s answers a connection that may read workflows but not run them',
    async (name, args) => {
      const { client, separate } = buildReads({ scopes: ['workflows:read'] });
      const result = await separate.handleToolCall({ arguments: args, name });

      const answer = JSON.stringify(result);
      expect(answer).toContain('daily-trend-loop');
      expect(answer).not.toContain('daily-trends-digest');
      expect(answer).not.toContain('mystery');

      expect(await names(separate)).not.toContain('run_daily_trend_loop');
      const run = await separate.handleToolCall({
        arguments: {},
        name: 'run_daily_trend_loop',
      });
      expect(run.isError).toBe(true);
      expect(client.executeAgentTool).not.toHaveBeenCalled();
    },
  );

  it('lets a connection that may only read inspect a catalog workflow', async () => {
    const { separate } = buildReads({ scopes: ['workflows:read'] });
    const result = await separate.handleToolCall({
      arguments: { workflowId: 'daily-trend-loop' },
      name: 'inspect_workflow',
    });
    expect(result.isError).not.toBe(true);
  });

  it('does not show a workflow with no run_ tool to inspect_workflow', async () => {
    const { client, separate } = buildReads();
    const result = await separate.handleToolCall({
      arguments: { workflowId: 'daily-trends-digest' },
      name: 'inspect_workflow',
    });

    expect(result.isError).toBe(true);
    expect(client.inspectWorkflowTemplate).not.toHaveBeenCalled();
  });
});
