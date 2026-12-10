import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { generateCACertificate, getLocal } from 'mockttp';
import { getCA } from 'mockttp/dist/util/certificates';
import {
  CONTROL_PREFIX,
  type ControlServer,
  startControlServer,
} from './control-server.js';
import { buildHostRoutes, hostPattern, resolveTwin } from './host-routes.js';
import {
  Journal,
  type JournalEntry,
  redactHeaders,
  truncateBody,
} from './journal.js';
import { createMediaTwin } from './media-twin.js';
import type { Twin, TwinRuntime } from './twin.js';

/** Status for a request that reaches a host no twin serves. */
export const UNMATCHED_HOST_STATUS = 599;

/**
 * A loopback port in front of one twin, for a client that connects straight
 * to the address its URL names and so never reaches the proxy. The twin sees
 * the request as if it had come for `host`.
 */
export interface DirectListener {
  twin: string;
  host: string;
  port: number;
  /** Serve HTTPS on localhost using the engine's test CA. */
  https?: boolean;
}

export interface StartTwinsOptions {
  twins: readonly Twin[];
  /** Loopback ports for clients that bypass the proxy. */
  directListeners?: readonly DirectListener[];
  /** Directory of fixture files served on `media.example.com`. */
  fixturesDirectory?: string;
  /** Port of the HTTPS proxy. Default: any free port. */
  proxyPort?: number;
  /** Port of the control server. Default: any free port. */
  controlPort?: number;
}

export interface TwinsEngine {
  /** URL to put in `HTTPS_PROXY`. */
  proxyUrl: string;
  /** Plain HTTP URL of `GET /__twins/journal` and `POST /__twins/reset`. */
  controlUrl: string;
  /** Path of the generated test CA, for `NODE_EXTRA_CA_CERTS`. */
  caCertificatePath: string;
  caCertificate: string;
  /** Environment that routes a Node process through the twins. */
  env: Record<string, string>;
  journal(filter?: { host?: string; twin?: string }): JournalEntry[];
  /** Requests that reached a host no twin serves. */
  unmatched(): JournalEntry[];
  /** State of a written twin; `undefined` for a built-in one. */
  state<State = unknown>(twinName: string): State | undefined;
  reset(): Promise<void>;
  close(): Promise<void>;
}

const EXACT_PRIORITY = 20;
const WILDCARD_PRIORITY = 10;
const LOCAL_NO_PROXY = 'localhost,127.0.0.1,::1,.localhost';

export async function startTwins(
  options: StartTwinsOptions,
): Promise<TwinsEngine> {
  const twins: Twin[] = [...options.twins];
  if (options.fixturesDirectory !== undefined) {
    twins.push(createMediaTwin(options.fixturesDirectory));
  }
  const routes = buildHostRoutes(twins);

  const runtimes = new Map<string, TwinRuntime>();
  const journal = new Journal();
  const authority = await generateCACertificate({
    subject: { commonName: 'Genfeed Twins Test CA' },
  });
  const directory = await mkdtemp(path.join(tmpdir(), 'genfeed-twins-'));
  const caCertificatePath = path.join(directory, 'ca.pem');
  await writeFile(caCertificatePath, authority.cert);

  const proxy = getLocal({
    https: { cert: authority.cert, key: authority.key },
    recordTraffic: false,
  });
  let control: ControlServer | undefined;
  const directServers: Server[] = [];

  async function resetAll(): Promise<void> {
    await Promise.all([...runtimes.values()].map((runtime) => runtime.reset()));
    journal.clear();
  }

  async function close(): Promise<void> {
    await Promise.all(
      directServers.map(
        (server) =>
          new Promise<void>((resolve) => {
            server.closeAllConnections();
            server.close(() => resolve());
          }),
      ),
    );
    await proxy.stop().catch(() => undefined);
    await control?.close().catch(() => undefined);
    await Promise.all(
      [...runtimes.values()].map((runtime) =>
        runtime.close().catch(() => undefined),
      ),
    );
    await rm(directory, { force: true, recursive: true });
  }

  try {
    for (const twin of twins) {
      runtimes.set(twin.name, await twin.start());
    }

    for (const listener of options.directListeners ?? []) {
      const runtime = runtimes.get(listener.twin);
      if (runtime === undefined) {
        throw new Error(
          `No twin named "${listener.twin}" for a direct listener.`,
        );
      }
      directServers.push(await listenDirect(listener, runtime.url, authority));
    }

    await proxy.start(options.proxyPort);
    for (const twin of twins) {
      const runtime = runtimes.get(twin.name) as TwinRuntime;
      for (const host of twin.hosts) {
        // Exact hosts outrank wildcards, and `always()` keeps a rule in play
        // after its first request (Mockttp otherwise moves on to the next).
        await proxy
          .forAnyRequest()
          .withUrlMatching(
            new RegExp(
              `^https?://${hostPattern(host)}(?::\\d+)?(?:[/?#]|$)`,
              'iu',
            ),
          )
          .asPriority(
            host.startsWith('*.') ? WILDCARD_PRIORITY : EXACT_PRIORITY,
          )
          .always()
          .thenPassThrough({
            beforeRequest: (request) => {
              const original = new URL(request.url);
              const target = new URL(
                `${original.pathname}${original.search}`,
                runtime.url,
              );
              const { host: _host, ...headers } = request.headers;
              return {
                headers: {
                  ...headers,
                  host: target.host,
                  'x-forwarded-host': original.host.toLowerCase(),
                },
                url: target.toString(),
              };
            },
          });
      }
    }
    await proxy.forUnmatchedRequest().thenCallback((request) => {
      const url = new URL(request.url);
      return {
        headers: { 'content-type': 'application/json' },
        json: {
          error: 'twin_not_found',
          hint: 'No twin serves this host. Add one, or list the host as not twinned.',
          host: url.hostname,
          path: url.pathname,
        },
        statusCode: UNMATCHED_HOST_STATUS,
      };
    });

    await proxy.on('request-initiated', (request) => {
      const url = new URL(request.url);
      const entry: JournalEntry = {
        at: new Date().toISOString(),
        host: url.hostname,
        id: request.id,
        isAborted: false,
        method: request.method,
        path: url.pathname,
        query: url.search,
        requestBody: null,
        requestHeaders: redactHeaders(request.headers),
        responseBody: null,
        status: null,
        twin: resolveTwin(routes, url.hostname)?.name ?? null,
      };
      journal.add(entry);
    });
    await proxy.on('request', (request) => {
      const entry = journal.get(request.id);
      if (entry === undefined) {
        return;
      }
      void request.body.getText().then((text) => {
        entry.requestBody = text ? truncateBody(text) : null;
      });
    });
    await proxy.on('response', (response) => {
      const entry = journal.get(response.id);
      if (entry === undefined) {
        return;
      }
      entry.status = response.statusCode;
      void response.body.getText().then((text) => {
        entry.responseBody = text ? truncateBody(text) : null;
      });
    });
    await proxy.on('abort', (request) => {
      const entry = journal.get(request.id);
      if (entry !== undefined) {
        entry.isAborted = true;
      }
    });

    control = await startControlServer(
      {
        caCertificate: authority.cert,
        journal,
        reset: resetAll,
      },
      options.controlPort ?? 0,
    );
  } catch (error) {
    await close();
    throw error;
  }

  const proxyUrl = `http://127.0.0.1:${proxy.port}`;
  return {
    caCertificate: authority.cert,
    caCertificatePath,
    close,
    controlUrl: `${control.url}${CONTROL_PREFIX}`,
    env: {
      HTTPS_PROXY: proxyUrl,
      HTTP_PROXY: proxyUrl,
      NODE_EXTRA_CA_CERTS: caCertificatePath,
      NODE_USE_ENV_PROXY: '1',
      NO_PROXY: LOCAL_NO_PROXY,
      http_proxy: proxyUrl,
      https_proxy: proxyUrl,
      no_proxy: LOCAL_NO_PROXY,
    },
    journal: (filter) => journal.list(filter),
    proxyUrl,
    reset: resetAll,
    state: <State>(twinName: string) =>
      runtimes.get(twinName)?.state() as State | undefined,
    unmatched: () => journal.list({ unmatched: true }),
  };
}

async function listenDirect(
  listener: DirectListener,
  target: string,
  authority: { key: string; cert: string },
): Promise<Server> {
  const upstream = new URL(target);
  const server = listener.https
    ? createHttpsServer(
        await (await getCA(authority)).generateCertificate('localhost'),
      )
    : createServer();
  server.on('request', (request, response) => {
    const forwarded = httpRequest(
      {
        headers: {
          ...request.headers,
          host: upstream.host,
          'x-forwarded-host': listener.host,
        },
        host: upstream.hostname,
        method: request.method,
        path: request.url,
        port: upstream.port,
      },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(response);
      },
    );
    forwarded.once('error', () => {
      response.writeHead(502).end();
    });
    request.pipe(forwarded);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(
      listener.port,
      listener.https ? 'localhost' : '127.0.0.1',
      () => resolve(server),
    );
  });
}
