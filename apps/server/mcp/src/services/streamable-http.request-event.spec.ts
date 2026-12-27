import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpApprovalStatus } from '@genfeedai/contracts';
import { createWideEventMiddleware } from '@libs/logger/wide-event/wide-event.http';
import type { WideEventRecord } from '@libs/logger/wide-event/wide-event.interface';
import { ClientService } from '@mcp/services/client.service';
import { StreamableHttpService } from '@mcp/services/streamable-http.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import type { McpApprovalResource } from '@mcp/shared/interfaces/approval.interface';
import type { McpRequest } from '@mcp/shared/interfaces/mcp-request.interface';
import { approvalPendingToolResult } from '@mcp/tools/mcp-tool-error';
import express from 'express';

const SECRET_PROMPT = 'launch-plan-for-the-secret-customer';

/** The real handler behind the real wide event middleware; only the API is stubbed. */
async function withMcpServer(
  fn: (
    call: (body: unknown) => Promise<string>,
    events: WideEventRecord[],
  ) => Promise<void>,
  routeEndpoint: McpRequest['routeEndpoint'] = 'standard',
): Promise<void> {
  const events: WideEventRecord[] = [];
  const logger = {
    debug: () => undefined,
    error: () => undefined,
    log: () => undefined,
    warn: () => undefined,
  } as never;
  const service = new StreamableHttpService(
    logger,
    { axiosRef: { create: () => ({ defaults: { headers: {} } }) } } as never,
    { get: () => '' } as never,
    { instrumentServer: () => undefined } as never,
  );
  const app = express();
  app.use(
    createWideEventMiddleware({
      identity: { service: 'mcp', version: 'test' },
      sink: { error: () => {}, wideEvent: (event) => events.push(event) },
    }),
  );
  app.use(express.json());
  app.post('/mcp', (req: McpRequest, res) => {
    req.authContext = {
      token: 'fixture-token',
      role: 'user',
      organizationId: 'fixture-org',
      hasBrandKitEditAccess: true,
    };
    req.routeEndpoint = routeEndpoint;
    service.handlePost(req, res).catch(() => res.status(500).end());
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  const call = async (body: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    // The event is emitted when the response finishes.
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    return text;
  };
  try {
    await fn(call, events);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('the request event of a POST /mcp', () => {
  beforeEach(() => {
    // Fast successes are sampled at 5%; pin the draw so the event is kept.
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('names the tool of a tools/call and carries none of its arguments', async () => {
    vi.spyOn(ClientService.prototype, 'executeAgentTool').mockResolvedValue({
      success: true,
      creditsUsed: 0,
      data: {},
    });

    await withMcpServer(async (call, events) => {
      await call({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'get_brands',
          arguments: { prompt: SECRET_PROMPT, brandId: 'brand-123' },
        },
      });

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        kind: 'http',
        mcp: { method: 'tools/call', tool_name: 'get_brands' },
        path: '/mcp',
      });
      expect(JSON.stringify(events[0])).not.toContain(SECRET_PROMPT);
      expect(JSON.stringify(events[0])).not.toContain('brand-123');
    });
  });

  it('keeps fast tool failures under HTTP 200 without logging their details', async () => {
    vi.mocked(Math.random).mockReturnValue(0.99);
    vi.spyOn(ClientService.prototype, 'executeAgentTool').mockResolvedValue({
      success: false,
      creditsUsed: 0,
      error: `Insufficient credits ${SECRET_PROMPT}`,
    });
    await withMcpServer(async (call, events) => {
      await call({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'get_context',
          arguments: { action: 'brands', input: {} },
        },
      });
      expect(events[0]).toMatchObject({
        status_code: 200,
        sample_rate: 1,
        mcp: {
          method: 'tools/call',
          tool_name: 'get_context',
          is_error: true,
          error_code: 'insufficient_credits',
        },
      });
      expect(JSON.stringify(events)).not.toContain(SECRET_PROMPT);
    });
  });

  it.each([
    ['chatgpt', 'schedule_post'],
    ['standard', 'schedule_release'],
  ] as const)(
    'records an approval that waits as not done on the %s endpoint',
    async (endpoint, name) => {
      vi.mocked(Math.random).mockReturnValue(0.99);
      vi.spyOn(
        ToolRegistryService.prototype,
        'handleToolCall',
      ).mockResolvedValue(
        approvalPendingToolResult({
          id: 'approval-1',
          status: McpApprovalStatus.PENDING,
          toolName: 'create_scheduled_release',
        } as McpApprovalResource) as never,
      );
      await withMcpServer(async (call, events) => {
        const answer = await call({
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: { name, arguments: {} },
        });
        expect(answer).toContain('approval-1');
        // Only `/mcp/chatgpt` drops the error mark.
        expect(answer.includes('"isError":true')).toBe(endpoint === 'standard');
        expect(events[0]?.mcp).toMatchObject({
          is_error: true,
          error_code: 'approval_pending',
        });
      }, endpoint);
    },
  );

  it('records the method alone for tools/list', async () => {
    await withMcpServer(async (call, events) => {
      await call({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });

      expect(events[0]?.mcp).toEqual({ method: 'tools/list' });
    });
  });

  it('does not copy a tool name that is not a name', async () => {
    await withMcpServer(async (call, events) => {
      await call({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: `${SECRET_PROMPT} with spaces and more`,
          arguments: {},
        },
      });

      expect(events[0]?.mcp).toMatchObject({
        method: 'tools/call',
        tool_name: 'invalid',
      });
      expect(JSON.stringify(events[0])).not.toContain(SECRET_PROMPT);
    });
  });
});
