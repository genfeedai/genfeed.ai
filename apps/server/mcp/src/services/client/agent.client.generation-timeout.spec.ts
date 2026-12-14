import {
  agentToolTimeoutMs,
  GENERATION_TOOL_TIMEOUT_MS,
} from '@genfeedai/mcp-kit';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import { mcpToolFailureResult } from '@mcp/tools/requested-organization.util';
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { agentToolTimeoutRecovery } from '../agent-tool-timeouts';
import { AgentClient } from './agent.client';
import { BaseApiClient } from './base-api-client';

const LOAD_BALANCER_IDLE_TIMEOUT_MS = 60_000;
const NEVER = Number.POSITIVE_INFINITY;

/**
 * Real axios and the real clients; only the network is replaced. The API
 * "takes" `apiLatencyMs`: it answers when that fits the budget the request
 * carries, and otherwise the request fails the way axios fails a timeout.
 */
function build(apiLatencyMs: number) {
  const adapter = async (config: InternalAxiosRequestConfig) => {
    const budget = config.timeout || NEVER;
    if (apiLatencyMs > budget) {
      throw new AxiosError(
        `timeout of ${budget}ms exceeded`,
        AxiosError.ECONNABORTED,
        config,
      );
    }
    return {
      config,
      data: { data: { text: 'generated' }, success: true },
      headers: {},
      status: 200,
      statusText: 'OK',
    };
  };
  const base = new BaseApiClient(
    { debug: vi.fn(), error: vi.fn(), warn: vi.fn() } as never,
    {
      axiosRef: {
        create: (config: object) => axios.create({ ...config, adapter }),
      },
    } as never,
    { get: () => undefined } as never,
  );
  return new AgentClient(base);
}

describe('an agent tool that waits on a model', () => {
  it('gives generation its own budget, under what the load balancer allows', () => {
    expect(agentToolTimeoutMs('generate')).toBe(GENERATION_TOOL_TIMEOUT_MS);
    expect(agentToolTimeoutMs('generate_content')).toBe(
      GENERATION_TOOL_TIMEOUT_MS,
    );
    expect(GENERATION_TOOL_TIMEOUT_MS).toBeGreaterThan(30_000);
    expect(GENERATION_TOOL_TIMEOUT_MS).toBeLessThan(
      LOAD_BALANCER_IDLE_TIMEOUT_MS,
    );
    expect(agentToolTimeoutMs('get_brands')).toBeUndefined();
    expect(agentToolTimeoutMs('constructor')).toBeUndefined();
  });

  it('returns the result of a generation that answers after 40 s', async () => {
    const client = build(40_000);

    await expect(
      client.executeAgentTool(
        'generate_content',
        { topic: 'launch' },
        undefined,
        agentToolTimeoutMs('generate_content'),
      ),
    ).resolves.toMatchObject({ data: { text: 'generated' } });
  });

  it('returns a media transform after 40 s and still bounds a stalled request', async () => {
    const transform = (latency: number) =>
      build(latency).executeAgentTool(
        'transform_media',
        { operation: 'upscale' },
        undefined,
        agentToolTimeoutMs('transform_media'),
      );

    await expect(transform(40_000)).resolves.toMatchObject({
      data: { text: 'generated' },
    });
    await expect(transform(GENERATION_TOOL_TIMEOUT_MS + 1)).rejects.toThrow(
      /Do not send it again.*Library/,
    );
  });

  it('allows another status read for the same transform job after a timeout', async () => {
    const failure = await build(NEVER)
      .executeAgentTool('transform_media', {
        operation: 'transform_status',
        jobId: 'fal1.brand.job',
      })
      .catch((error: unknown) => error);
    expect(mcpToolFailureResult(failure)).toMatchObject({
      isError: true,
      structuredContent: {
        failure: {
          reason: 'TIMEOUT',
          isRetryable: true,
          recovery: expect.stringContaining('same job ID'),
        },
      },
    });
  });

  it('still cuts a call with no budget of its own at 30 s', async () => {
    const client = build(40_000);

    await expect(client.executeAgentTool('get_brands', {})).rejects.toThrow(
      McpUpstreamError,
    );
  });

  it('answers a 30 s call that has no budget of its own', async () => {
    const client = build(29_000);

    await expect(
      client.executeAgentTool('get_brands', {}),
    ).resolves.toMatchObject({ data: { text: 'generated' } });
  });

  it('tells the caller not to resend a draft that ran out of time', async () => {
    const client = build(NEVER);

    const failure = await client
      .executeAgentTool(
        'generate_content',
        { topic: 'launch' },
        undefined,
        agentToolTimeoutMs('generate_content'),
      )
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(McpUpstreamError);
    expect((failure as McpUpstreamError).message).toBe(
      agentToolTimeoutRecovery('generate_content'),
    );
    expect((failure as McpUpstreamError).message).toContain(
      'Do not send it again',
    );
  });

  it('tells the caller a timed-out generation may still be running and holding credits', async () => {
    const client = build(NEVER);

    const failure = await client
      .executeAgentTool(
        'generate',
        { prompt: 'a reel' },
        undefined,
        agentToolTimeoutMs('generate'),
      )
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(McpUpstreamError);
    const { message } = failure as McpUpstreamError;
    expect(message).toContain('may already be running');
    expect(message).toContain('Do not send it again');
    expect(message).toContain('Generating shelf');
  });

  it.each([408, 502])(
    'gives safe recovery only on an API deadline (HTTP %i)',
    async (status) => {
      const adapter = async (config: InternalAxiosRequestConfig) => {
        throw new AxiosError('Bad Gateway', 'ERR_BAD_RESPONSE', config, null, {
          config,
          data: {},
          headers: {},
          status,
          statusText: 'Bad Gateway',
        });
      };
      const base = new BaseApiClient(
        { debug: vi.fn(), error: vi.fn(), warn: vi.fn() } as never,
        {
          axiosRef: {
            create: (config: object) => axios.create({ ...config, adapter }),
          },
        } as never,
        { get: () => undefined } as never,
      );

      const failure = await new AgentClient(base)
        .executeAgentTool(
          'generate',
          {},
          undefined,
          agentToolTimeoutMs('generate'),
        )
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(McpUpstreamError);
      expect(
        (failure as McpUpstreamError).message.includes('Do not send it again'),
      ).toBe(status === 408);
      if (status === 408) {
        expect(mcpToolFailureResult(failure)).toMatchObject({
          isError: true,
          structuredContent: {
            failure: {
              isRetryable: false,
              reason: 'TIMEOUT',
              recovery: agentToolTimeoutRecovery('generate'),
            },
          },
        });
      }
    },
  );

  it('suggests no recovery for a tool that spends nothing', () => {
    expect(agentToolTimeoutRecovery('get_brands')).toBeUndefined();
    expect(agentToolTimeoutRecovery('constructor')).toBeUndefined();
  });

  it('fails a generation just over its budget, and not one just under it', async () => {
    const run = (latencyMs: number) =>
      build(latencyMs).executeAgentTool(
        'generate',
        {},
        undefined,
        agentToolTimeoutMs('generate'),
      );

    await expect(run(GENERATION_TOOL_TIMEOUT_MS)).resolves.toBeDefined();
    await expect(run(GENERATION_TOOL_TIMEOUT_MS + 1)).rejects.toThrow(
      McpUpstreamError,
    );
  });
});
