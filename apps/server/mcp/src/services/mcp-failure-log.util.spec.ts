import { Writable } from 'node:stream';
import { asConfigService } from '@libs/config/config.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { BaseApiClient } from '@mcp/services/client/base-api-client';
import type { ClientService } from '@mcp/services/client.service';
import { logMcpFailure } from '@mcp/services/mcp-failure-log.util';
import { withMergedToolCalls } from '@mcp/services/tool-registry.endpoints.testing';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import type { HttpService } from '@nestjs/axios';
import * as Sentry from '@sentry/nestjs';
import axios, { AxiosError, type AxiosResponse } from 'axios';
import { createLogger, format, transports } from 'winston';

/**
 * Text a person sent. Built here because Sentry quotes the source lines of this
 * file around each call frame, and those must not contain it.
 */
const MARKER = ['private', 'request', 'text'].join('-');

const events: Sentry.ErrorEvent[] = [];

beforeAll(() => {
  Sentry.init({
    beforeSend: (event) => {
      events.push(event);
      return null;
    },
    dsn: 'https://public@sentry.invalid/1',
  });
});

afterAll(() => Sentry.close());

beforeEach(() => {
  events.length = 0;
});

/** The real logger, writing to memory. A new one has an empty Sentry throttle. */
function buildLogger() {
  const lines: string[] = [];
  const logger = new LoggerService(
    createLogger({
      format: format.json(),
      transports: [
        new transports.Stream({
          stream: new Writable({
            write(chunk, _encoding, done) {
              lines.push(String(chunk));
              done();
            },
          }),
        }),
      ],
    }),
  );
  return { lines, logger };
}

function buildApiClient(logger: LoggerService, status: number, marker: string) {
  const http = axios.create({
    adapter: async (config) => {
      const response = {
        config,
        data: {
          code: 'PROVIDER_UNAVAILABLE',
          errors: [{ detail: `body ${marker}` }],
        },
        headers: {},
        status,
        statusText: '',
      } as AxiosResponse;
      throw new AxiosError(
        `message ${marker}`,
        AxiosError.ERR_BAD_RESPONSE,
        config,
        undefined,
        response,
      );
    },
  });
  return new BaseApiClient(
    logger,
    {
      axiosRef: {
        create: (defaults: object) =>
          axios.create({ ...defaults, adapter: http.defaults.adapter }),
      },
    } as unknown as HttpService,
    asConfigService({ get: () => undefined }),
  );
}

async function callApi(logger: LoggerService, status: number, marker: string) {
  const client = buildApiClient(logger, status, marker);
  return client
    .request(
      'saving a post',
      (http) => http.post('/posts', { label: marker }),
      client.failWithDetail('Failed to save a post'),
    )
    .catch((error: unknown) => error);
}

const crashes = {
  billing: (marker: string) => crashInBilling(marker),
  scheduler: (marker: string) => crashInScheduler(marker),
};

/** Sentry prepares an event before `beforeSend` sees it. */
async function sentEvents() {
  await Sentry.flush();
  return events;
}

function crashInScheduler(marker: string): never {
  throw new TypeError(`cannot read ${marker}`, {
    cause: new Error(`nested ${marker}`),
  });
}

function crashInBilling(marker: string): never {
  throw new TypeError(`cannot read ${marker}`);
}

async function callCrashingTool(
  logger: LoggerService,
  fault: keyof typeof crashes,
  marker: string,
) {
  const registry = withMergedToolCalls(
    new ToolRegistryService(
      {
        executeAgentTool: async () => crashes[fault](marker),
        isApprovalRequired: async () => false,
      } as unknown as ClientService,
      logger,
      'user',
      undefined,
      'standard',
    ),
  );
  return registry.handleToolCall({ arguments: {}, name: 'get_brands' });
}

describe('MCP failure logs', () => {
  it('logs a 4xx refusal without its text, and still tells the caller', async () => {
    const { lines, logger } = buildLogger();

    const failure = await callApi(logger, 422, MARKER);

    expect(failure).toMatchObject({ message: `body ${MARKER}`, status: 422 });
    expect(lines).toHaveLength(1);
    expect(lines.join()).not.toContain(MARKER);
    expect(JSON.parse(lines[0])).toMatchObject({
      causeCode: 'PROVIDER_UNAVAILABLE',
      errorName: 'AxiosError',
      invocationId: expect.any(String),
      level: 'warn',
      status: 422,
    });
    expect(await sentEvents()).toEqual([]);
  });

  it('reports a 5xx with its status, code and id, without its text', async () => {
    const { lines, logger } = buildLogger();

    await callApi(logger, 503, MARKER);

    expect(lines.join()).not.toContain(MARKER);
    expect(JSON.parse(lines[0])).toMatchObject({
      causeCode: 'PROVIDER_UNAVAILABLE',
      invocationId: expect.any(String),
      level: 'error',
      status: 503,
    });
    expect(await sentEvents()).toHaveLength(1);
    expect(JSON.stringify(await sentEvents())).not.toContain(MARKER);
    expect(events[0].exception?.values?.[0].type).toBe('AxiosError');
  });

  it('reports an unexpected tool exception with its class and frames, without its text', async () => {
    const { lines, logger } = buildLogger();

    await callCrashingTool(logger, 'scheduler', MARKER);

    expect(lines.join()).not.toContain(MARKER);
    expect(lines.join()).toContain('crashInScheduler');
    expect(JSON.stringify(await sentEvents())).not.toContain(MARKER);
    expect(await sentEvents()).toHaveLength(1);
    const [exception, ...nested] = events[0].exception?.values ?? [];
    expect(nested).toEqual([]);
    expect(exception.type).toBe('TypeError');
    expect(
      exception.stacktrace?.frames?.map((frame) => frame.function),
    ).toContain('crashInScheduler');
  });

  it('groups one fault whatever the input, and keeps two origins apart', async () => {
    for (const [fault, marker] of [
      // Sentry drops a fault equal to the one before it, so they alternate, and
      // the first differs from the scheduler fault of the test above.
      ['billing', 'first'],
      ['scheduler', 'first'],
      ['billing', 'second'],
    ] as const) {
      await callCrashingTool(buildLogger().logger, fault, marker);
      // Events are prepared side by side, so wait to keep them in order.
      await sentEvents();
    }

    const groups = (await sentEvents()).map((event) =>
      event.fingerprint?.join('|'),
    );
    expect(groups).toHaveLength(3);
    expect(groups[2]).toBe(groups[0]);
    expect(groups[1]).not.toBe(groups[0]);
  });

  it('drops a message that spans lines and imitates a call frame', async () => {
    const { lines, logger } = buildLogger();

    logMcpFailure(
      logger,
      'error',
      'Failed',
      new Error(`first\n    at ${MARKER} (file.ts:1:2)`),
    );

    expect(lines.join()).not.toContain(MARKER);
    expect(JSON.stringify(await sentEvents())).not.toContain(MARKER);
  });
});
