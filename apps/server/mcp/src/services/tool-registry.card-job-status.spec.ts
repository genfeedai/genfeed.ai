import type { LoggerService } from '@libs/logger/logger.service';
import type { ClientService } from '@mcp/services/client.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import { jobStatusCall } from '@mcp/ui/use-card-media';
import { describe, expect, it, vi } from 'vitest';

/**
 * A card reads its job again (to poll a pending generation or to sign an
 * expired preview) through the real registry, with no legacy-name translation:
 * the call it sends must be one the server runs.
 */

function build() {
  const client = {
    getJobStatus: vi.fn().mockResolvedValue({
      category: 'VIDEO',
      id: 'job_1',
      status: 'COMPLETED',
    }),
    isApprovalRequired: vi.fn().mockResolvedValue(false),
  };
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const registry = new ToolRegistryService(
    client as unknown as ClientService,
    logger as unknown as LoggerService,
    'user',
    undefined,
    'standard',
    false,
  );
  return { client, registry };
}

type Result = {
  isError?: boolean;
  content: { text?: string }[];
  structuredContent?: Record<string, unknown>;
};

describe('the call a card sends to read its job again', () => {
  it('reads the job through check_job', async () => {
    const { client, registry } = build();

    const result = (await registry.handleToolCall(
      jobStatusCall('job_1'),
    )) as Result;

    expect(result.isError).not.toBe(true);
    expect(client.getJobStatus).toHaveBeenCalledWith('job_1');
  });

  it('is refused under the retired get_job_status name', async () => {
    const { client, registry } = build();

    const result = (await registry.handleToolCall({
      arguments: { jobId: 'job_1' },
      name: 'get_job_status',
    })) as Result;

    expect(result.isError).toBe(true);
    expect(result.content.map((part) => part.text).join('\n')).toContain(
      'removed from MCP',
    );
    expect(client.getJobStatus).not.toHaveBeenCalled();
  });
});
