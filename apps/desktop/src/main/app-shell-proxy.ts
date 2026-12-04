import http, {
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import https from 'node:https';
import net from 'node:net';

const TRAILING_SLASHES_PATTERN = /\/+$/;

/**
 * The bundled Next.js shell bakes its `/v1` rewrite target at build time.
 * Desktop fronts it with this loopback proxy so `/v1/*` follows the server
 * selected at launch (Genfeed Cloud or self-hosted) while every other path
 * is served by the bundled Next server.
 */
export interface DesktopShellProxyTargets {
  apiEndpoint: string;
  nextOrigin: string;
}

export interface DesktopShellProxyOptions {
  upstreamTimeoutMs?: number;
}

const API_PATH_PREFIX = '/v1';
const PLACEHOLDER_ORIGIN = 'http://desktop-shell.invalid';
const DEFAULT_UPSTREAM_TIMEOUT_MS = 30_000;

function isApiPath(pathname: string): boolean {
  return (
    pathname === API_PATH_PREFIX || pathname.startsWith(`${API_PATH_PREFIX}/`)
  );
}

export function resolveDesktopShellProxyTarget(
  requestUrl: string,
  targets: DesktopShellProxyTargets,
): { isApi: boolean; url: URL } {
  const incoming = new URL(requestUrl, PLACEHOLDER_ORIGIN);

  if (incoming.origin !== PLACEHOLDER_ORIGIN) {
    throw new Error('Desktop shell proxy only accepts origin-relative paths.');
  }

  if (isApiPath(incoming.pathname)) {
    const api = new URL(targets.apiEndpoint);
    const basePath = api.pathname.replace(TRAILING_SLASHES_PATTERN, '');
    const suffix = incoming.pathname.slice(API_PATH_PREFIX.length);

    return {
      isApi: true,
      url: new URL(`${api.origin}${basePath}${suffix}${incoming.search}`),
    };
  }

  return {
    isApi: false,
    url: new URL(`${incoming.pathname}${incoming.search}`, targets.nextOrigin),
  };
}

function buildUpstreamHeaders(
  headers: IncomingHttpHeaders,
  target: URL,
  isApi: boolean,
): IncomingHttpHeaders {
  if (!isApi) {
    return headers;
  }

  return {
    ...headers,
    host: target.host,
    'x-forwarded-host': headers.host,
    'x-forwarded-proto': 'http',
  };
}

export function createDesktopShellProxyServer(
  targets: DesktopShellProxyTargets,
  onError: (message: string) => void,
  options: DesktopShellProxyOptions = {},
): http.Server {
  const upstreamTimeoutMs =
    options.upstreamTimeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const httpAgent = new http.Agent({ keepAlive: true });
  const httpsAgent = new https.Agent({ keepAlive: true });

  const server = http.createServer(
    (req: IncomingMessage, res: ServerResponse) => {
      let resolved: { isApi: boolean; url: URL };

      try {
        resolved = resolveDesktopShellProxyTarget(req.url ?? '/', targets);
      } catch {
        res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Bad request');
        return;
      }

      const isHttps = resolved.url.protocol === 'https:';
      const transport = isHttps ? https : http;
      let isFailed = false;

      const failRequest = (
        statusCode: number,
        body: string,
        logMessage: string,
      ): void => {
        if (isFailed) {
          return;
        }
        isFailed = true;
        onError(logMessage);
        if (!res.headersSent) {
          res.writeHead(statusCode, {
            'content-type': 'text/plain; charset=utf-8',
          });
        }
        if (!res.writableEnded) {
          res.end(body);
        }
      };

      const upstream = transport.request(
        resolved.url,
        {
          agent: isHttps ? httpsAgent : httpAgent,
          headers: buildUpstreamHeaders(
            req.headers,
            resolved.url,
            resolved.isApi,
          ),
          method: req.method,
          timeout: upstreamTimeoutMs,
        },
        (upstreamResponse) => {
          upstreamResponse.on('error', (error) => {
            failRequest(
              502,
              'Genfeed Desktop could not read the server response.',
              `[desktop-app] shell proxy response error from ${resolved.url.origin}: ${error.message}\n`,
            );
          });

          if (!res.headersSent) {
            res.writeHead(
              upstreamResponse.statusCode ?? 502,
              upstreamResponse.headers,
            );
          }
          upstreamResponse.pipe(res);
        },
      );

      upstream.on('timeout', () => {
        failRequest(
          504,
          'Genfeed Desktop timed out waiting for the server.',
          `[desktop-app] shell proxy timed out reaching ${resolved.url.origin}\n`,
        );
        upstream.destroy();
      });

      upstream.on('error', (error) => {
        failRequest(
          502,
          'Genfeed Desktop could not reach the server.',
          `[desktop-app] shell proxy could not reach ${resolved.url.origin}: ${error.message}\n`,
        );
      });

      req.on('error', () => {
        upstream.destroy();
      });

      res.on('error', () => {
        upstream.destroy();
      });

      res.on('close', () => {
        if (!res.writableFinished) {
          upstream.destroy();
        }
      });

      req.pipe(upstream);
    },
  );

  server.on('close', () => {
    httpAgent.destroy();
    httpsAgent.destroy();
  });

  return server;
}

/** Asks the OS for a free loopback port for the internal Next server. */
export async function findFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => {
        if (port > 0) {
          resolve(port);
        } else {
          reject(new Error('Could not allocate a loopback port.'));
        }
      });
    });
  });
}
