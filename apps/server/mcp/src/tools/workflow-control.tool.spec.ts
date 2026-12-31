import { testId } from '@helpers/testing/test-id.helper';
import type { ClientService } from '@mcp/services/client.service';
import { handleWorkflowControlTool } from '@mcp/tools/workflow-control.tool';

function buildClient() {
  return {
    installSystemWorkflow: vi
      .fn()
      .mockResolvedValue({ id: 'workflow-1', name: 'Daily Trends Digest' }),
    listSystemWorkflowCatalog: vi
      .fn()
      .mockResolvedValue([
        { canonicalId: 'daily-trends-digest', installed: false },
      ]),
  };
}

function call(
  client: ReturnType<typeof buildClient>,
  name: string,
  args: Record<string, unknown>,
) {
  return handleWorkflowControlTool(
    client as unknown as ClientService,
    name,
    args,
  );
}

describe('handleWorkflowControlTool system workflow catalog', () => {
  it('lists the catalog with installable-only defaults', async () => {
    const client = buildClient();

    const result = await call(client, 'get_system_workflow_catalog', {});

    expect(client.listSystemWorkflowCatalog).toHaveBeenCalledWith({
      family: undefined,
      includeNonInstallable: false,
      installedOnly: false,
    });
    expect(result).toMatchObject({
      structuredContent: { data: [{ canonicalId: 'daily-trends-digest' }] },
    });
    expect(result.content[0].text).not.toContain('daily-trends-digest');
  });

  it('forwards catalog filters', async () => {
    const client = buildClient();

    await call(client, 'get_system_workflow_catalog', {
      family: 'reply-polling',
      includeNonInstallable: true,
      installedOnly: true,
    });

    expect(client.listSystemWorkflowCatalog).toHaveBeenCalledWith({
      family: 'reply-polling',
      includeNonInstallable: true,
      installedOnly: true,
    });
  });

  it('installs a catalog entry with an optional brand', async () => {
    const client = buildClient();

    const result = await call(client, 'install_system_workflow', {
      brandId: 'brand-1',
      canonicalId: 'daily-trends-digest',
    });

    expect(client.installSystemWorkflow).toHaveBeenCalledWith({
      brandId: 'brand-1',
      canonicalId: 'daily-trends-digest',
    });
    expect(result).toMatchObject({
      structuredContent: { data: { id: 'workflow-1' } },
    });
    expect(result.content[0].text).not.toContain('workflow-1');
  });

  it('rejects an install without a canonicalId', async () => {
    const client = buildClient();

    await expect(call(client, 'install_system_workflow', {})).rejects.toThrow(
      /canonicalId required/,
    );
    expect(client.installSystemWorkflow).not.toHaveBeenCalled();
  });

  it('rejects an unknown tool name', () => {
    const client = buildClient();
    expect(() => call(client, 'not_a_workflow_tool', {})).toThrow(
      /Unknown workflow control tool/,
    );
  });

  it('reads a catalog workflow without the fields only the ChatGPT tool list uses', async () => {
    const template = { description: 'Makes one', id: 'image-series' };
    const inspectWorkflowTemplate = vi.fn().mockResolvedValue({
      ...template,
      effect: 'internal',
      isDestructive: true,
      isOpenWorld: true,
    });

    const result = await handleWorkflowControlTool(
      { inspectWorkflowTemplate } as unknown as ClientService,
      'inspect_workflow',
      { workflowId: 'image-series' },
    );

    expect(result).toHaveProperty('structuredContent.data', template);
  });
});

describe('a workflow whose last run failed', () => {
  const workflowId = testId('failed-workflow');
  const failed = { id: workflowId, name: 'Shorts cover', status: 'failed' };

  it('is still read without an error', async () => {
    const client = { inspectWorkflow: vi.fn().mockResolvedValue(failed) };
    const result = await handleWorkflowControlTool(
      client as unknown as ClientService,
      'inspect_workflow',
      { workflowId },
    );
    expect(result).not.toHaveProperty('isError');
    expect(result).toMatchObject({ structuredContent: { data: failed } });
  });

  it('keeps the error on the failed run itself', async () => {
    const client = {
      getWorkflowRun: vi
        .fn()
        .mockResolvedValue({ id: 'run-1', status: 'FAILED' }),
    };
    const result = await handleWorkflowControlTool(
      client as unknown as ClientService,
      'get_workflow_run',
      { runId: 'run-1' },
    );
    expect(result).toMatchObject({ isError: true });
  });
});
