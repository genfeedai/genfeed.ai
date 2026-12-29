import { Writable } from 'node:stream';
import { LoggerService } from '@libs/logger/logger.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createLogger, format, transports } from 'winston';

const sentry = vi.hoisted(() => ({
  isDown: false,
  reports: [] as { error: unknown; hint: Record<string, unknown> }[],
}));

vi.mock('@sentry/nestjs', () => ({
  captureException: (error: unknown, hint: Record<string, unknown>) => {
    if (sentry.isDown) throw new Error('Sentry is down');
    sentry.reports.push({ error, hint });
  },
}));

/** The lines a real winston logger writes, parsed back from its output. */
let lines: Record<string, unknown>[];
let service: LoggerService;

function buildService(level = 'debug') {
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(JSON.parse(String(chunk)));
      done();
    },
  });
  return new LoggerService(
    createLogger({
      format: format.json(),
      level,
      transports: [new transports.Stream({ stream })],
    }),
  );
}

beforeEach(() => {
  lines = [];
  sentry.isDown = false;
  sentry.reports = [];
  service = buildService();
});

describe('LoggerService lines', () => {
  it.each([
    ['log', 'info'],
    ['warn', 'warn'],
  ] as const)('%s writes the message and its context', (method, level) => {
    service[method]('With context', { postId: 'post-1', service: 'posts' });
    service[method]('Without context');
    service[method]('Named by text', 'PostsService');
    service[method]('Ignored context', 42);

    expect(lines).toEqual([
      { level, message: 'With context', postId: 'post-1', service: 'posts' },
      { level, message: 'Without context' },
      { level, message: 'Named by text', service: 'PostsService' },
      { level, message: 'Ignored context' },
    ]);
  });

  it.each(['debug', 'error'] as const)(
    '%s puts the service and operation in front of the message',
    (level) => {
      const write = (message: string, context?: object) =>
        level === 'debug'
          ? service.debug(message, context)
          : service.error(message, undefined, context);
      write('Both', { operation: 'create', service: 'posts' });
      write('Service', { service: 'posts' });
      write('Operation', { operation: 'create' });
      write('Other', { other: 'data' });
      write('None');

      expect(lines.map((line) => line.message)).toEqual([
        '[posts.create] Both',
        '[posts] Service',
        '[create] Operation',
        'Other',
        'None',
      ]);
      expect(lines[3]).toEqual({ level, message: 'Other', other: 'data' });
    },
  );

  it('spends nothing on a debug line no transport prints', () => {
    let reads = 0;
    const context = {
      get service() {
        reads += 1;
        return 'posts';
      },
    };

    buildService('info').debug('Hidden', context);

    expect(lines).toEqual([]);
    expect(reads).toBe(0);
  });

  it('keeps secrets out of the message and the context', () => {
    service.log('Connected with access_token=raw-token', {
      body: { credential: 'opaque', installKey: 'installation' },
      nested: { oauthTokenSecret: 'raw-secret' },
      platform: 'twitter',
    });

    expect(lines[0]).toMatchObject({
      message: 'Connected with access_token=[REDACTED]',
      nested: { oauthTokenSecret: '[REDACTED]' },
      platform: 'twitter',
    });
    expect(JSON.stringify(lines)).not.toMatch(
      /opaque|installation|raw-secret|raw-token/,
    );
  });
});

describe('LoggerService wide events', () => {
  const event = {
    duration_ms: 12,
    kind: 'http',
    method: 'GET',
    outcome: 'success',
    request_id: 'req-1',
    route: '/v1/posts/:id',
    service: 'api',
    span_id: 'span-1',
    status_code: 200,
    timestamp: '2026-11-05T00:00:00.000Z',
    trace_id: 'trace-1',
  } as const;

  it('writes the whole event as one line, without its secrets', () => {
    service.wideEvent({ ...event, upstream: { apiKey: 'sk-live-123456' } });

    expect(lines).toEqual([
      {
        ...event,
        level: 'info',
        message: 'GET /v1/posts/:id 200 12ms',
        type: 'wide_event',
        upstream: { apiKey: '[REDACTED]' },
      },
    ]);
  });

  it('writes a failure as an error', () => {
    service.wideEvent({ ...event, outcome: 'error', status_code: 500 });

    expect(lines.map((line) => line.level)).toEqual(['error']);
  });
});

describe('LoggerService errors', () => {
  /** The `error` part of the one line written. */
  const loggedError = () => {
    expect(lines).toHaveLength(1);
    return lines[0]?.error as Record<string, unknown>;
  };

  it('writes the name, message and stack of an error', () => {
    service.error('Saving failed', new TypeError('No title'), { postId: '1' });

    expect(lines[0]).toMatchObject({
      level: 'error',
      message: 'Saving failed',
      postId: '1',
    });
    expect(loggedError()).toEqual({
      message: 'No title',
      name: 'TypeError',
      stack: expect.stringContaining('TypeError: No title'),
    });
  });

  it('accepts an error as the message, as Nest passes it on shutdown', () => {
    service.error(new TypeError('Shutdown failed'));

    expect(lines[0]?.message).toBe('Shutdown failed');
    expect(loggedError()).toMatchObject({ name: 'TypeError' });
  });

  it('accepts an object as the message, without its secrets', () => {
    service.error({ apiKey: 'raw-secret', message: 'Provider failed' });

    expect(lines[0]?.message).toBe('Provider failed');
    expect(loggedError()).toEqual({
      apiKey: '[REDACTED]',
      message: 'Provider failed',
    });
  });

  it('writes a text trace as it is, and nothing when there is none', () => {
    service.error('With trace', 'string trace');
    service.error('Without trace');

    expect(lines).toEqual([
      { error: 'string trace', level: 'error', message: 'With trace' },
      { level: 'error', message: 'Without trace' },
    ]);
  });

  it('writes what the provider answered', () => {
    const refused = Object.assign(new Error('Request failed'), {
      code: 401,
      data: { title: 'Unauthorized' },
      status: 401,
    });

    service.error('Provider refused', refused);

    expect(loggedError()).toMatchObject({
      code: 401,
      data: { title: 'Unauthorized' },
      status: 401,
    });
  });

  it('writes the request and response of an HTTP client error, without secrets', () => {
    const failed = Object.assign(new Error('Rejected api_key=raw-key'), {
      code: 'ERR_BAD_REQUEST',
      config: { headers: {}, method: 'get', url: 'https://api.example/things' },
      isAxiosError: true,
      response: {
        data: { accessToken: 'raw-token' },
        headers: {},
        status: 404,
      },
      status: 404,
    });

    service.error('Failed with Bearer raw-bearer-token', failed);

    expect(lines[0]?.message).toBe('Failed with Bearer [REDACTED]');
    expect(loggedError()).toEqual({
      code: 'ERR_BAD_REQUEST',
      message: 'Rejected api_key=[REDACTED]',
      name: 'Error',
      request: { method: 'get', url: 'https://api.example/things' },
      response: { data: { accessToken: '[REDACTED]' }, status: 404 },
      stack: expect.any(String),
      status: 404,
    });
  });

  it('writes an HTTP client error that never got an answer', () => {
    const failed = Object.assign(new Error('Network down'), {
      isAxiosError: true,
    });

    service.error('No answer', failed);

    expect(loggedError()).toMatchObject({ message: 'Network down' });
  });

  it('reports an error to Sentry once, and still writes every line', () => {
    const failure = new Error('Request failed with code 401');

    service.error('getTrends failed', failure, { service: 'TwitterService' });
    service.error('getTrends failed', failure, { service: 'TwitterService' });

    expect(lines).toHaveLength(2);
    expect(sentry.reports).toEqual([
      {
        error: failure,
        hint: expect.objectContaining({
          fingerprint: ['logger.error', 'getTrends failed'],
          level: 'error',
        }),
      },
    ]);
  });

  it('writes the line when Sentry is down', () => {
    sentry.isDown = true;

    expect(() => service.error('Failed', new Error('x'))).not.toThrow();
    expect(lines).toHaveLength(1);
  });
});
