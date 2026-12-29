import { once } from 'node:events';
import { createServer } from 'node:http';
import { LoggerService } from '@libs/logger/logger.service';
import { ConfigService } from '@mcp/config/config.service';
import { AuthService } from '@mcp/services/auth.service';
import { RateLimitService } from '@mcp/services/rate-limit.service';
import { StreamableHttpService } from '@mcp/services/streamable-http.service';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express from 'express';

vi.mock('@libs/bootstrap', () => ({
  bootstrap: vi.fn(),
  configureLoadBalancerKeepAlive: vi.fn(),
  HTTP_DRAIN_TIMEOUT_MS: 10_000,
  registerGracefulDrain: vi.fn(),
  setupServiceShell: vi.fn(),
}));
vi.mock('@mcp/instrument', () => ({}));
vi.mock('@mcp/app.module', () => ({ AppModule: class AppModule {} }));

it('correlates a POST failure that escapes the streamable HTTP service', async () => {
  const routes = express();
  const server = createServer(routes);
  const transport = {
    handlePost: async () => {
      throw new Error('private transport failure');
    },
    isTransportReady: () => true,
    markTransportMounted: vi.fn(),
  };
  const providers = new Map<unknown, unknown>([
    [AuthService, { extractBearerToken: () => null }],
    [ConfigService, { get: () => undefined }],
    [LoggerService, { debug: vi.fn(), error: vi.fn() }],
    [
      RateLimitService,
      {
        keyFor: () => 'test',
        consume: async () => ({
          allowed: true,
          limit: 60,
          remaining: 59,
          resetAt: 1,
        }),
      },
    ],
    [StreamableHttpService, transport],
  ]);
  const app = {
    enableCors: vi.fn(),
    get: (token: unknown) => providers.get(token),
    getHttpAdapter: () => ({ getInstance: () => routes }),
    getHttpServer: () => server,
    listen: () => server.listen(0, '127.0.0.1'),
    setGlobalPrefix: vi.fn(),
    use: vi.fn(),
  };
  const create = vi
    .spyOn(NestFactory, 'create')
    .mockResolvedValue(app as unknown as NestExpressApplication);
  try {
    const ready = once(server, 'listening');
    await import('./main');
    await ready;
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Expected TCP');
    const response = await fetch(`http://127.0.0.1:${address.port}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'catalog-9',
        method: 'tools/list',
      }),
    });
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      jsonrpc: '2.0',
      id: 'catalog-9',
      error: { code: -32603, message: 'Internal server error' },
    });
  } finally {
    create.mockRestore();
    server.close();
  }
});
