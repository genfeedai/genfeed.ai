import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Journal } from './journal.js';

export interface ControlHandlers {
  journal: Journal;
  caCertificate: string;
  reset: () => Promise<void>;
}

export const CONTROL_PREFIX = '/__twins';

export interface ControlServer {
  url: string;
  close: () => Promise<void>;
}

/**
 * Plain HTTP on loopback, outside the proxy, so a test or a coding agent can
 * read the journal and reset the twins without trusting the test CA.
 */
export async function startControlServer(
  handlers: ControlHandlers,
  port: number,
): Promise<ControlServer> {
  const server: Server = createServer((request, response) => {
    let url: URL;
    try {
      url = new URL(request.url ?? '/', 'http://127.0.0.1');
    } catch {
      response.writeHead(400, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'invalid request target' }));
      return;
    }
    const send = (status: number, body: string, type: string) => {
      response.writeHead(status, { 'content-type': type });
      response.end(body);
    };
    const sendJson = (status: number, body: unknown) =>
      send(status, JSON.stringify(body, null, 2), 'application/json');

    if (
      request.method === 'GET' &&
      url.pathname === `${CONTROL_PREFIX}/journal`
    ) {
      const unmatched = url.searchParams.get('unmatched');
      sendJson(200, {
        entries: handlers.journal.list({
          host: url.searchParams.get('host') ?? undefined,
          twin: url.searchParams.get('twin') ?? undefined,
          unmatched: unmatched === null ? undefined : unmatched === 'true',
        }),
      });
      return;
    }
    if (
      request.method === 'POST' &&
      url.pathname === `${CONTROL_PREFIX}/reset`
    ) {
      handlers.reset().then(
        () => sendJson(200, { reset: true }),
        (error: unknown) =>
          sendJson(500, {
            error: error instanceof Error ? error.message : String(error),
          }),
      );
      return;
    }
    if (
      request.method === 'GET' &&
      url.pathname === `${CONTROL_PREFIX}/ca.pem`
    ) {
      send(200, handlers.caCertificate, 'application/x-pem-file');
      return;
    }
    if (
      request.method === 'GET' &&
      url.pathname === `${CONTROL_PREFIX}/health`
    ) {
      sendJson(200, { ok: true });
      return;
    }
    sendJson(404, { error: 'unknown control route', path: url.pathname });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
  const { port: boundPort } = server.address() as AddressInfo;
  return {
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
    url: `http://127.0.0.1:${boundPort}`,
  };
}
