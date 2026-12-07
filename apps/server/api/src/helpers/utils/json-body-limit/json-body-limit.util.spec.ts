import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createApiJsonBodyParser,
  resolveJsonBodyLimit,
} from '@api/helpers/utils/json-body-limit/json-body-limit.util';
import express from 'express';

describe('API JSON body limit', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(createApiJsonBodyParser('v1'));
    app.post('/v1/*path', (request, response) => {
      response.json({ length: JSON.stringify(request.body).length });
    });
    app.use(
      (
        error: { status?: number },
        _request: express.Request,
        response: express.Response,
        _next: express.NextFunction,
      ) => {
        response.status(error.status ?? 500).json({ error: true });
      },
    );
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  // global.fetch is stubbed in unit tests, so talk to the server directly.
  const post = (path: string, size: number) =>
    new Promise<{ status: number }>((resolve, reject) => {
      const body = JSON.stringify({ text: 'a'.repeat(size) });
      const clientRequest = httpRequest(
        `${baseUrl}${path}`,
        {
          headers: {
            'content-length': Buffer.byteLength(body),
            'content-type': 'application/json',
          },
          method: 'POST',
        },
        (response) => {
          response.resume();
          response.on('end', () =>
            resolve({ status: response.statusCode ?? 0 }),
          );
        },
      );
      clientRequest.on('error', reject);
      clientRequest.end(body);
    });

  it('answers 413 for an oversized body on an ordinary route', async () => {
    const response = await post('/v1/brands', 2 * 1024 * 1024);
    expect(response.status).toBe(413);
  });

  it('accepts a body under the default limit on an ordinary route', async () => {
    const response = await post('/v1/brands', 512 * 1024);
    expect(response.status).toBe(200);
  });

  it('accepts a larger body on a route that names its own limit', async () => {
    const response = await post('/v1/workflows', 2 * 1024 * 1024);
    expect(response.status).toBe(200);
  });

  it('still refuses a body above the limit of a route that names one', async () => {
    const response = await post('/v1/workflows', 6 * 1024 * 1024);
    expect(response.status).toBe(413);
  });

  it('resolves the limit without regard to case or a trailing slash', () => {
    expect(resolveJsonBodyLimit('/V1/Skills/Import/', 'v1')).toBe('2mb');
    expect(resolveJsonBodyLimit('/v1/skills/imports', 'v1')).toBe('1mb');
  });
});
