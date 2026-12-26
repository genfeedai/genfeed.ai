import { createHash } from 'node:crypto';
import {
  MCP_ACTION_ORIGIN_PROOF_HEADER,
  MCP_CONFIRMATION_PROOF_HEADER,
  MCP_WORKFLOW_REVIEW_PROOF_HEADER,
  MCP_YOUTUBE_APPROVAL_PROOF_HEADER,
} from '@genfeedai/contracts';
import {
  UNATTRIBUTED_FORWARDED_HEADER,
  UNATTRIBUTED_FORWARDED_VALUE,
} from '@genfeedai/contracts/constants';
import {
  isMcpToolRefusal,
  type McpUpstreamError,
} from '@mcp/tools/mcp-tool-error';
import { BaseApiClient } from './base-api-client';

function createClient() {
  const instance = {
    defaults: {
      headers: {} as Record<string, string>,
    },
  };
  const httpService = {
    axiosRef: {
      create: vi.fn(({ headers }: { headers: Record<string, string> }) => {
        instance.defaults.headers = { ...headers };
        return instance;
      }),
    },
  };
  const configService = {
    get: vi.fn((key: string) =>
      key === 'GENFEEDAI_API_KEY' ? 'internal-service-key' : undefined,
    ),
  };
  const logger = { error: vi.fn(), warn: vi.fn() };
  const client = new BaseApiClient(
    logger as never,
    httpService as never,
    configService as never,
  );

  return { client, instance, logger };
}

describe('BaseApiClient MCP origin proof', () => {
  it('keeps the service proof when a caller bearer token is installed', () => {
    const instance = {
      defaults: {
        headers: {} as Record<string, string>,
      },
    };
    const httpService = {
      axiosRef: {
        create: vi.fn(({ headers }: { headers: Record<string, string> }) => {
          instance.defaults.headers = { ...headers };
          return instance;
        }),
      },
    };
    const configService = {
      get: vi.fn((key: string) =>
        key === 'GENFEEDAI_API_KEY'
          ? 'internal-service-key'
          : 'https://api.genfeed.ai',
      ),
    };
    const logger = {
      error: vi.fn(),
      warn: vi.fn(),
    };
    const client = new BaseApiClient(
      logger as never,
      httpService as never,
      configService as never,
    );

    client.setBearerToken('gf_live_per_user_oauth_token');

    expect(instance.defaults.headers.Authorization).toBe(
      'Bearer gf_live_per_user_oauth_token',
    );
    expect(instance.defaults.headers[MCP_ACTION_ORIGIN_PROOF_HEADER]).toBe(
      'Qr4bP6k-qVZGg3vfc9dLxHTynsF-ZfeCH_0bjXWLlaA',
    );
  });
});

function createClientWithInterceptor() {
  let intercept:
    | ((config: { headers: Map<string, string> }) => unknown)
    | undefined;
  const instance = {
    defaults: { headers: {} as Record<string, string> },
    interceptors: { request: { use: vi.fn((fn) => (intercept = fn)) } },
  };
  const client = new BaseApiClient(
    { error: vi.fn(), warn: vi.fn() } as never,
    { axiosRef: { create: vi.fn(() => instance) } } as never,
    {
      get: vi.fn((key: string) =>
        key === 'GENFEEDAI_API_KEY' ? 'internal-service-key' : undefined,
      ),
    } as never,
  );
  const headersFor = () => {
    const headers = new Map<string, string>();
    (headers as unknown as { set: Map<string, string>['set'] }).set =
      headers.set.bind(headers);
    intercept?.({
      headers: Object.assign(headers, { set: headers.set.bind(headers) }),
    });
    return headers;
  };
  return { client, headersFor };
}

describe('BaseApiClient confirmation proof', () => {
  it('adds the confirmation proof only inside a confirmed scope', async () => {
    const { client, headersFor } = createClientWithInterceptor();

    expect(headersFor().has(MCP_CONFIRMATION_PROOF_HEADER)).toBe(false);
    await client.runConfirmed(async () => {
      expect(headersFor().get(MCP_CONFIRMATION_PROOF_HEADER)).toBe(
        createHash('sha256')
          .update('internal-service-key:confirmed-in-conversation')
          .digest('base64url'),
      );
    });
    expect(headersFor().has(MCP_CONFIRMATION_PROOF_HEADER)).toBe(false);
  });

  it('adds the YouTube approval proof only inside the scope of an approved approval', async () => {
    const { client, headersFor } = createClientWithInterceptor();

    expect(headersFor().has(MCP_YOUTUBE_APPROVAL_PROOF_HEADER)).toBe(false);
    await client.runYoutubeApproved('apr-1', async () => {
      expect(headersFor().get(MCP_YOUTUBE_APPROVAL_PROOF_HEADER)).toBe(
        `apr-1.${createHash('sha256')
          .update('internal-service-key:youtube-approved:apr-1')
          .digest('base64url')}`,
      );
      expect(headersFor().has(MCP_CONFIRMATION_PROOF_HEADER)).toBe(false);
    });
    expect(headersFor().has(MCP_YOUTUBE_APPROVAL_PROOF_HEADER)).toBe(false);
  });
});

describe('BaseApiClient workflow review proof', () => {
  it('names the run, the step and the decision', () => {
    const { client } = createClientWithInterceptor();

    expect(client.workflowReviewProofHeaders('run-1', 'review', true)).toEqual({
      [MCP_WORKFLOW_REVIEW_PROOF_HEADER]: createHash('sha256')
        .update('internal-service-key:workflow-review:["run-1","review",true]')
        .digest('base64url'),
    });
  });
});

describe('BaseApiClient client attribution', () => {
  it('declares the end client unknown on every API call', () => {
    const { client, instance } = createClient();

    expect(instance.defaults.headers[UNATTRIBUTED_FORWARDED_HEADER]).toBe(
      UNATTRIBUTED_FORWARDED_VALUE,
    );

    client.setBearerToken('gf_live_per_user_oauth_token');
    expect(instance.defaults.headers[UNATTRIBUTED_FORWARDED_HEADER]).toBe(
      UNATTRIBUTED_FORWARDED_VALUE,
    );

    client.setBearerToken('');
    expect(instance.defaults.headers[UNATTRIBUTED_FORWARDED_HEADER]).toBe(
      UNATTRIBUTED_FORWARDED_VALUE,
    );
  });
});

describe('BaseApiClient failure logging', () => {
  it.each([400, 404, 409, 429])(
    'logs a %s refusal from the API as a warning',
    (status) => {
      const { client, logger } = createClient();

      client.logError('creating scheduled release', {
        message: `Request failed with status code ${status}`,
        response: { data: {}, status },
      } as never);

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.error).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      message: 'Request failed with status code 502',
      response: { status: 502 },
    },
    { message: 'socket hang up' },
  ])('logs $message as an error', (failure) => {
    const { client, logger } = createClient();

    client.logError('creating scheduled release', failure as never);

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe('BaseApiClient failWith', () => {
  it('keeps the upstream status so a 4xx is a refusal, with the fixed message', () => {
    const { client } = createClient();
    const fail = client.failWith('Failed to list Editor projects');

    let thrown: unknown;
    try {
      fail({
        message: 'Request failed with status code 404',
        response: {
          data: { errors: [{ detail: 'secret detail' }] },
          status: 404,
        },
      } as never);
    } catch (error) {
      thrown = error;
    }

    expect(isMcpToolRefusal(thrown)).toBe(true);
    expect((thrown as Error).message).toBe('Failed to list Editor projects');
  });

  it('keeps a 5xx a server fault', () => {
    const { client } = createClient();
    const fail = client.failWith('Failed to list Editor projects');

    let thrown: unknown;
    try {
      fail({ message: 'bad gateway', response: { status: 502 } } as never);
    } catch (error) {
      thrown = error;
    }

    expect(isMcpToolRefusal(thrown)).toBe(false);
  });
});

describe('BaseApiClient failure report', () => {
  function failing(data: unknown, status: number) {
    const { client, logger } = createClient();
    const upstream = Object.assign(new Error('Request failed'), {
      response: { data, status },
    });
    const run = () =>
      client.request(
        'executing agent tool generate',
        async () => {
          throw upstream;
        },
        client.failWithDetail('Failed to execute generate'),
      );
    return { logger, run };
  }

  it('logs once and hands the same id and a sanitized cause code to the tool layer', async () => {
    const { logger, run } = failing(
      { errors: [{ code: 'PROVIDER_UNAVAILABLE', detail: 'x' }] },
      502,
    );

    const failure = (await run().catch(
      (error: unknown) => error,
    )) as McpUpstreamError;

    expect(logger.error).toHaveBeenCalledTimes(1);
    const logged = logger.error.mock.calls[0][2];
    expect(logged.causeCode).toBe('PROVIDER_UNAVAILABLE');
    expect(failure.report).toEqual({
      causeCode: 'PROVIDER_UNAVAILABLE',
      invocationId: logged.invocationId,
    });
  });

  it.each([
    ['a sentence', { errors: [{ code: 'Provider said: no key for acme' }] }],
    ['digits only', { errors: [{ code: '500' }] }],
    ['no code', { message: 'boom' }],
  ])('keeps no cause code from %s', async (_label, data) => {
    const { run } = failing(data, 500);

    const failure = (await run().catch(
      (error: unknown) => error,
    )) as McpUpstreamError;

    expect(failure.report?.causeCode).toBeUndefined();
  });
});
