import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  drainHttpApplication,
  isShutdownDraining,
  type RegisterGracefulDrainOptions,
  registerGracefulDrain,
} from './graceful-drain';

/** What the process did, in order: closing, log lines and the exit code. */
let events: unknown[];
let servers: Server[];

/** A service on a real HTTP server whose app reports when it closes. */
function buildService(
  overrides: Partial<RegisterGracefulDrainOptions> = {},
): RegisterGracefulDrainOptions {
  return {
    app: {
      close: async () => {
        events.push('app closed');
      },
    },
    httpServer: createServer(),
    logger: {
      error: (message, trace) => events.push([message, trace]),
      warn: (message) => events.push(message),
    },
    serviceName: 'files',
    ...overrides,
  };
}

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}

/** A server whose close fails, which a real one only does when not running. */
function brokenServer(close: Server['close']): Server {
  return Object.assign(createServer(), { close });
}

const RECEIVED = 'Received SIGTERM, shutting down files gracefully';
const FAILED = 'Failed to shut down files gracefully';

beforeEach(() => {
  events = [];
  servers = [];
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    events.push(`exit ${code}`);
    return undefined as never;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

describe('drainHttpApplication', () => {
  it('lets an open request finish before it closes the app and exits 0', async () => {
    let finish = () => {};
    const httpServer = createServer((_request, response) => {
      finish = () => {
        events.push('request answered');
        response.end('saved');
      };
      response.writeHead(200, { connection: 'close' });
      response.write('');
      response.flushHeaders();
    });
    const url = await listen(httpServer);
    const response = await fetch(url);

    const drain = drainHttpApplication({
      ...buildService({ httpServer }),
      signal: 'SIGTERM',
    });
    await expect(fetch(url)).rejects.toThrow();
    expect(events).toEqual([RECEIVED]);
    expect(isShutdownDraining()).toBe(true);

    finish();
    await drain;

    expect(await response.text()).toBe('saved');
    expect(events).toEqual([
      RECEIVED,
      'request answered',
      'app closed',
      'exit 0',
    ]);
  });

  it('drops a response that never ends once the drain bound passes', async () => {
    const httpServer = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('data: open\n\n');
    });
    const response = await fetch(await listen(httpServer));
    const streamed = response.text().then(
      () => 'ended',
      () => 'dropped',
    );

    await drainHttpApplication({
      ...buildService({ httpDrainTimeoutMs: 50, httpServer }),
      signal: 'SIGTERM',
    });

    expect(events).toEqual([RECEIVED, 'app closed', 'exit 0']);
    await expect(streamed).resolves.toBe('dropped');
  });

  it('counts a server that is not running as drained', async () => {
    await drainHttpApplication({ ...buildService(), signal: 'SIGTERM' });

    expect(events).toEqual([RECEIVED, 'app closed', 'exit 0']);
  });

  it('counts a server that throws because it is not running as drained', async () => {
    const httpServer = brokenServer(() => {
      throw Object.assign(new Error('Server is not running'), {
        code: 'ERR_SERVER_NOT_RUNNING',
      });
    });

    await drainHttpApplication({
      ...buildService({ httpServer }),
      signal: 'SIGTERM',
    });

    expect(events).toEqual([RECEIVED, 'app closed', 'exit 0']);
  });

  const failure = new Error('socket hang');

  it.each<[string, Partial<RegisterGracefulDrainOptions>, unknown]>([
    [
      'the server reports an error',
      {
        httpServer: brokenServer(function (this: Server, callback) {
          callback?.(failure);
          return this;
        }),
      },
      failure,
    ],
    [
      'the server throws',
      {
        httpServer: brokenServer(() => {
          throw failure;
        }),
      },
      failure,
    ],
    [
      'the app fails to close',
      { app: { close: () => Promise.reject(failure) } },
      failure,
    ],
    [
      'the app rejects with a text',
      { app: { close: () => Promise.reject('queue close failed') } },
      'queue close failed',
    ],
  ])('logs the reason and exits 1 when %s', async (_, overrides, reason) => {
    await drainHttpApplication({
      ...buildService(overrides),
      signal: 'SIGTERM',
    });

    expect(events).toEqual([RECEIVED, [FAILED, reason], 'exit 1']);
  });
});

describe('registerGracefulDrain', () => {
  it.each(['SIGTERM', 'SIGINT'] as const)(
    'shuts down once on %s, even when a second signal follows',
    async (signal) => {
      const signals = ['SIGTERM', 'SIGINT'] as const;
      const before = signals.map((name) => process.listeners(name));
      registerGracefulDrain(buildService());
      const added = signals.map((name, index) =>
        process
          .listeners(name)
          .filter((item) => !before[index]?.includes(item)),
      );
      signals.forEach((name, index) => {
        for (const item of added[index] ?? []) process.off(name, item);
      });
      expect(events).toEqual([]);

      // Run only the service's own handlers: the test runner has some too.
      const isInterrupt = signal === 'SIGINT';
      const [first, second] = isInterrupt ? [added[1], added[0]] : added;
      first?.[0]?.(signal);
      second?.[0]?.(isInterrupt ? 'SIGTERM' : 'SIGINT');

      await vi.waitFor(() => expect(events).toContain('exit 0'));
      expect(events).toEqual([
        `Received ${signal}, shutting down files gracefully`,
        'app closed',
        'exit 0',
      ]);
    },
  );
});
