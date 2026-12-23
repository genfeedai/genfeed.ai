import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createBrowserRedirectMiddleware,
  resolveBrowserRedirect,
} from '@mcp/mcp/browser-redirect';
import express from 'express';

const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,*/*;q=0.8';
const SITE = 'https://genfeed.ai';

describe('resolveBrowserRedirect', () => {
  it.each([
    ['/mcp', 'https://genfeed.ai/mcp'],
    ['/mcp/', 'https://genfeed.ai/mcp'],
    ['/mcp/claude', 'https://genfeed.ai/claude'],
    ['/mcp/chatgpt', 'https://genfeed.ai/mcp'],
  ])('sends a browser opening %s to %s', (path, expected) => {
    expect(
      resolveBrowserRedirect(
        { headers: { accept: BROWSER_ACCEPT }, path },
        SITE,
      ),
    ).toBe(expected);
  });

  it('keeps an MCP client on the endpoint', () => {
    const cases = [
      { accept: 'text/event-stream' },
      { accept: 'application/json, text/event-stream' },
      { accept: '*/*' },
      {},
      { accept: BROWSER_ACCEPT, authorization: 'Bearer token' },
      { accept: BROWSER_ACCEPT, 'mcp-session-id': 'session-1' },
    ];
    expect(
      cases.map((headers) =>
        resolveBrowserRedirect({ headers, path: '/mcp' }, SITE),
      ),
    ).toEqual(cases.map(() => null));
  });

  it('never redirects the admin endpoint or other paths', () => {
    expect(
      ['/mcp/admin', '/mcp/linkedin', '/', '/v1/docs'].map((path) =>
        resolveBrowserRedirect(
          { headers: { accept: BROWSER_ACCEPT }, path },
          SITE,
        ),
      ),
    ).toEqual([null, null, null, null]);
  });

  it('tolerates a trailing slash on the website URL', () => {
    expect(
      resolveBrowserRedirect(
        { headers: { accept: BROWSER_ACCEPT }, path: '/mcp' },
        'https://genfeed.ai/',
      ),
    ).toBe('https://genfeed.ai/mcp');
  });
});

describe('createBrowserRedirectMiddleware', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.get(
      ['/mcp', '/mcp/claude'],
      createBrowserRedirectMiddleware(() => SITE),
      (_req, res) => {
        res.status(401).json({ error: 'unauthorized' });
      },
    );
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const VARY = 'Accept, Authorization, Mcp-Session-Id';

  it('answers a browser with a 302 that no cache may store or share', async () => {
    const response = await fetch(`${baseUrl}/mcp/claude`, {
      headers: { accept: BROWSER_ACCEPT },
      redirect: 'manual',
    });
    expect({
      cacheControl: response.headers.get('cache-control'),
      location: response.headers.get('location'),
      status: response.status,
      vary: response.headers.get('vary'),
    }).toEqual({
      cacheControl: 'no-store',
      location: 'https://genfeed.ai/claude',
      status: 302,
      vary: VARY,
    });
  });

  it('gives an MCP client its 401 with the same headers, so no cache replays the redirect', async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      headers: { accept: 'text/event-stream' },
      redirect: 'manual',
    });
    expect({
      cacheControl: response.headers.get('cache-control'),
      location: response.headers.get('location'),
      status: response.status,
      vary: response.headers.get('vary'),
    }).toEqual({
      cacheControl: 'no-store',
      location: null,
      status: 401,
      vary: VARY,
    });
  });
});
