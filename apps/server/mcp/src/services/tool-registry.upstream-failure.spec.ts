import { readdirSync, readFileSync } from 'node:fs';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { withMergedToolCalls } from '@mcp/services/tool-registry.endpoints.testing';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';

function build(failure: unknown) {
  const client = {
    executeAgentTool: vi.fn().mockRejectedValue(failure),
    isApprovalRequired: vi.fn().mockResolvedValue(false),
  };
  const logger = createMockLogger();
  const registry = withMergedToolCalls(
    new ToolRegistryService(
      client as unknown as ClientService,
      logger,
      'user',
      undefined,
      'standard',
    ),
  );
  return { logger, registry };
}

function upstream500(report?: { causeCode?: string; invocationId: string }) {
  const error = new McpUpstreamError('Failed to execute get_brands', {
    status: 500,
  });
  error.report = report;
  return error;
}

describe('a tool call whose upstream request failed', () => {
  it('never forwards raw errors or request identifiers to the MCP logger', () => {
    const root = new URL('../', import.meta.url);
    const leaks: string[] = [];
    for (const file of readdirSync(root, {
      encoding: 'utf8',
      recursive: true,
    })) {
      if (!file.endsWith('.ts') || file.endsWith('.spec.ts')) continue;
      const source = readFileSync(new URL(file, root), 'utf8');
      for (const [call] of source.matchAll(
        /\blogger\.(?:debug|log|error|warn)\([\s\S]*?\);/g,
      )) {
        if (
          /,\s*(?:err|error|errorObj)\b|\b(?:err|error|errorObj)\b[^;]*?\.message|\$\{(?:resourceUri|uri|(?:answer\.|approval\.)?approvalId|approval\.id)\}/.test(
            call,
          )
        ) {
          leaks.push(file);
        }
      }
    }
    expect(leaks).toEqual([]);
  });

  it('does not log upstream detail again when a tool is refused', async () => {
    const { logger, registry } = build(
      new McpUpstreamError('private-request-value', {
        status: 400,
        body: { errors: [{ detail: 'private-request-value' }] },
      }),
    );
    const result = await registry.handleToolCall({
      arguments: {},
      name: 'get_brands',
    });
    expect(result).toMatchObject({ isError: true });
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(
      'private-request-value',
    );
  });

  it('logs the follow-up as a warning with the id the API client reported, not a second fault', async () => {
    const { logger, registry } = build(
      upstream500({
        causeCode: 'PROVIDER_UNAVAILABLE',
        invocationId: 'call-1',
      }),
    );

    await registry.handleToolCall({ arguments: {}, name: 'get_brands' });

    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      'Tool call get_brands failed upstream:',
      {
        causeCode: 'PROVIDER_UNAVAILABLE',
        invocationId: 'call-1',
        status: 500,
      },
    );
  });

  it('keeps a failure nobody reported an error', async () => {
    const { logger, registry } = build(upstream500());

    await registry.handleToolCall({ arguments: {}, name: 'get_brands' });

    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('tells the caller the sanitized cause code beside the failure', async () => {
    const { registry } = build(
      upstream500({
        causeCode: 'PROVIDER_UNAVAILABLE',
        invocationId: 'call-1',
      }),
    );

    const result = await registry.handleToolCall({
      arguments: {},
      name: 'get_brands',
    });

    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        failure: { causeCode: 'PROVIDER_UNAVAILABLE' },
      },
    });
  });
});
