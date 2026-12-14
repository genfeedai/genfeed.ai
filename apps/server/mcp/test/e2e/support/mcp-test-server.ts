import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { LoggerService } from '@libs/logger/logger.service';
import type { ConfigService } from '@mcp/config/config.service';
import { AuthService } from '@mcp/services/auth.service';
import type { PostHogAnalyticsService } from '@mcp/services/posthog-analytics.service';
import { StreamableHttpService } from '@mcp/services/streamable-http.service';
import { asMergedToolCall } from '@mcp/services/tool-registry.endpoints.testing';
import { mcpAccessModeMiddleware } from '@mcp/shared/middleware/mcp-access-mode.middleware';
import { createMcpAuthMiddleware } from '@mcp/shared/middleware/mcp-auth.middleware';
import { HttpService } from '@nestjs/axios';
import express from 'express';

export interface McpToolCallResult {
  content?: Array<{ text?: string; type: string }>;
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}

export interface McpRpcResponse<TResult> {
  requestId: number;
  body: {
    id: number | null;
    error?: { code: number; message: string };
    result?: TResult;
  };
  headers: Headers;
  status: number;
}

export interface McpTestServer {
  callTool: (
    token: string | undefined,
    name: string,
    args?: Record<string, unknown>,
  ) => Promise<McpRpcResponse<McpToolCallResult>>;
  /** The same call over `/mcp/admin`, the endpoint that serves the admin-only tools. */
  callAdminTool: (
    token: string | undefined,
    name: string,
    args?: Record<string, unknown>,
  ) => Promise<McpRpcResponse<McpToolCallResult>>;
  close: () => Promise<void>;
  listAdminTools: (
    token: string | undefined,
  ) => Promise<McpRpcResponse<{ tools: Array<{ name: string }> }>>;
  initialize: (
    token: string | undefined,
  ) => Promise<
    McpRpcResponse<{ instructions?: string; serverInfo: { name: string } }>
  >;
  listTools: (
    token: string | undefined,
  ) => Promise<McpRpcResponse<{ tools: Array<{ name: string }> }>>;
}

const MODERN_PROTOCOL_VERSION = '2026-07-28';

const silentLogger = {
  debug: () => undefined,
  error: () => undefined,
  log: () => undefined,
  warn: () => undefined,
} as unknown as LoggerService;

function parseRpcBody(wire: string, contentType: string | null) {
  const text = contentType?.includes('text/event-stream')
    ? (wire
        .split('\n')
        .find((line) => line.startsWith('data: '))
        ?.slice(6) ?? wire)
    : wire;
  return JSON.parse(text);
}

/**
 * Boots the production MCP request path (access-mode middleware,
 * `AuthService` token resolution, `StreamableHttpService`, the real tool
 * registry and role guard) against a Genfeed API at `apiBaseUrl`. Only the
 * Nest bootstrap, Redis rate limiter and analytics are left out.
 */
export async function startMcpTestServer(
  apiBaseUrl: string,
): Promise<McpTestServer> {
  const configService = {
    get: (key: string) =>
      key === 'GENFEEDAI_API_URL' ? apiBaseUrl : undefined,
  } as unknown as ConfigService;
  const httpService = new HttpService();
  const authService = new AuthService(httpService, configService, silentLogger);
  const streamableHttpService = new StreamableHttpService(
    silentLogger,
    httpService,
    configService,
    { instrumentServer: () => undefined } as unknown as PostHogAnalyticsService,
  );

  const authenticate = createMcpAuthMiddleware({
    authService,
    rateLimitService: {
      keyFor: () => 'test',
      consume: async () => ({
        allowed: true,
        limit: 60,
        remaining: 59,
        resetAt: 0,
        retryAfterSeconds: 0,
      }),
    },
  });

  const app = express();
  app.post(
    ['/mcp', '/mcp/claude', '/mcp/admin'],
    express.json({ limit: '1mb' }),
    mcpAccessModeMiddleware,
    authenticate,
    (req, res) => {
      streamableHttpService.handlePost(req, res).catch(() => {
        if (!res.headersSent) {
          res.status(500).json({ error: 'unhandled' });
        }
      });
    },
  );

  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const { port } = server.address() as AddressInfo;
  const endpoint = `http://127.0.0.1:${port}/mcp`;
  const adminEndpoint = `http://127.0.0.1:${port}/mcp/admin`;
  let nextRequestId = 1;

  async function post<TResult>(
    token: string | undefined,
    body: Record<string, unknown>,
    extraHeaders: Record<string, string> = {},
    url: string = endpoint,
  ): Promise<McpRpcResponse<TResult>> {
    const requestId = nextRequestId++;
    const response = await fetch(url, {
      body: JSON.stringify({ id: requestId, jsonrpc: '2.0', ...body }),
      headers: {
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        ...extraHeaders,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      method: 'POST',
    });
    const wire = await response.text();
    return {
      requestId,
      body: parseRpcBody(wire, response.headers.get('content-type')),
      headers: response.headers,
      status: response.status,
    };
  }

  function statelessRpc<TResult>(
    token: string | undefined,
    method: string,
    params: Record<string, unknown>,
    url: string = endpoint,
  ): Promise<McpRpcResponse<TResult>> {
    const name = typeof params.name === 'string' ? params.name : undefined;
    return post<TResult>(
      token,
      {
        method,
        params: {
          ...params,
          _meta: {
            'io.modelcontextprotocol/clientCapabilities': {},
            'io.modelcontextprotocol/clientInfo': {
              name: 'mcp-e2e',
              version: '1.0.0',
            },
            'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
          },
        },
      },
      {
        'MCP-Protocol-Version': MODERN_PROTOCOL_VERSION,
        'Mcp-Method': method,
        ...(name ? { 'Mcp-Name': name } : {}),
      },
      url,
    );
  }

  return {
    callTool: (token, name, args = {}) =>
      statelessRpc<McpToolCallResult>(
        token,
        'tools/call',
        asMergedToolCall({ arguments: args, name }),
      ),
    callAdminTool: (token, name, args = {}) =>
      statelessRpc<McpToolCallResult>(
        token,
        'tools/call',
        { arguments: args, name },
        adminEndpoint,
      ),
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
    initialize: (token) =>
      post(token, {
        method: 'initialize',
        params: {
          capabilities: {},
          clientInfo: { name: 'mcp-e2e', version: '1.0.0' },
          protocolVersion: '2025-03-26',
        },
      }),
    listAdminTools: (token) =>
      statelessRpc(token, 'tools/list', {}, adminEndpoint),
    listTools: (token) => statelessRpc(token, 'tools/list', {}),
  };
}
