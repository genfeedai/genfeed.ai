import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import type { TwinsEngine } from '../engine.js';

export interface ProxiedResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/**
 * Sends one HTTPS request through the engine's proxy, trusting its test CA,
 * the way an app started with `engine.env` would. For specs that do not start
 * a second process.
 */
export function proxiedRequest(
  engine: Pick<TwinsEngine, 'proxyUrl' | 'caCertificate'>,
  target: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    /** Cancels the request, the way a client that presses Stop does. */
    signal?: AbortSignal;
  } = {},
): Promise<ProxiedResponse> {
  const url = new URL(target);
  const proxy = new URL(engine.proxyUrl);
  return new Promise((resolve, reject) => {
    const tunnel = http.request({
      host: proxy.hostname,
      method: 'CONNECT',
      path: `${url.hostname}:${url.port || 443}`,
      port: Number(proxy.port),
    });
    tunnel.once('error', reject);
    tunnel.once('connect', (_response, socket) => {
      const request = https.request(
        {
          createConnection: () =>
            tls.connect({
              ca: engine.caCertificate,
              servername: url.hostname,
              socket,
            }),
          headers: init.headers,
          host: url.hostname,
          method: init.method ?? 'GET',
          path: `${url.pathname}${url.search}`,
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => {
            socket.destroy();
            resolve({
              body: Buffer.concat(chunks).toString('utf8'),
              headers: response.headers,
              status: response.statusCode ?? 0,
            });
          });
        },
      );
      request.once('error', reject);
      init.signal?.addEventListener('abort', () => {
        request.destroy(new Error('aborted'));
        socket.destroy();
      });
      request.end(init.body);
    });
    tunnel.end();
  });
}
