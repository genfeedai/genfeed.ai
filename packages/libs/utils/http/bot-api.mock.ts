import type { HttpService } from '@nestjs/axios';
import { defer, from, type Observable } from 'rxjs';

const API_URL = 'https://api.test';
const API_KEY = 'internal-key';

interface StoredIntegration {
  botToken?: unknown;
  config?: Record<string, unknown>;
  id: string;
  organizationId: string;
  platform: string;
  status?: string;
}

interface StoredWorkflow {
  description?: string;
  id: string;
  name: string;
  nodes?: Record<string, { data?: object; type: string }>;
}

interface StoredExecution {
  error?: string;
  id: string;
  inputValues: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  nodeResults: Array<{ output: Record<string, unknown> }>;
  organizationId: string;
  status: string;
  workflowId: string;
}

interface BotApiRequest {
  authorization?: string;
  body?: unknown;
  route: string;
}

interface RefusalOptions {
  code?: string;
  status?: number;
}

/** What an HTTP client throws: it carries the request, credentials included. */
class RequestError extends Error {
  readonly code?: string;
  readonly config: { headers: { Authorization?: string } };
  readonly response?: { status: number };

  constructor(
    message: string,
    request: BotApiRequest,
    { code, status }: RefusalOptions = {},
  ) {
    super(message);
    this.code = code;
    this.config = { headers: { Authorization: request.authorization } };
    this.response = status ? { status } : undefined;
  }
}

/**
 * The part of the Genfeed API the chat bots call, kept in memory behind the
 * Nest `HttpService`, plus the Redis channels that tell them about changes.
 * Bots keep their real API clients; specs read what the API ended up storing.
 */
export function createBotApi({ apiKey = API_KEY }: { apiKey?: string } = {}) {
  const integrations: StoredIntegration[] = [];
  const workflows = new Map<string, StoredWorkflow[]>();
  const executions: StoredExecution[] = [];
  const mirrored: Array<{ fileUrl: string; organizationId: string }> = [];
  const requests: BotApiRequest[] = [];
  const refusals = new Map<string, { message: string } & RefusalOptions>();
  const replies = new Map<string, unknown>();
  const channels = new Map<string, Array<(data: unknown) => void>>();
  const published: Array<{ channel: string; data: unknown }> = [];

  function executionDocument(execution: StoredExecution) {
    const { error, id, nodeResults, status } = execution;
    return { data: { attributes: { error, nodeResults, status }, id } };
  }

  function answer(request: BotApiRequest): unknown {
    const [method, path = ''] = request.route.split(' ');
    const parts = path.split('/').slice(1);
    const notFound = () =>
      new RequestError('Not found', request, { status: 404 });

    if (path.startsWith('/v1/internal/')) {
      if (request.authorization !== `Bearer ${API_KEY}`) {
        throw new RequestError('Unauthorized', request, { status: 401 });
      }
    }

    if (path === '/v1/internal/integrations/telegram/media') {
      const file = request.body as { fileUrl: string; organizationId: string };
      mirrored.push(file);
      return {
        data: { url: `https://cdn.test/${file.organizationId}/photo.jpg` },
      };
    }

    if (path.startsWith('/v1/internal/integrations/')) {
      const [, , , platform, id] = parts;
      const own = integrations.filter((entry) => entry.platform === platform);
      if (!id) {
        return own.filter(({ status }) => (status ?? 'ACTIVE') === 'ACTIVE');
      }
      const found = own.find((entry) => entry.id === id);
      if (!found) throw notFound();
      return found;
    }

    if (path.startsWith('/v1/internal/orgs/')) {
      const [, , , organizationId = '', , id] = parts;
      if (method === 'POST') {
        const execution: StoredExecution = {
          ...(request.body as Pick<
            StoredExecution,
            'inputValues' | 'metadata' | 'workflowId'
          >),
          id: `execution-${executions.length + 1}`,
          nodeResults: [],
          organizationId,
          status: 'running',
        };
        executions.push(execution);
        return executionDocument(execution);
      }
      const execution = executions.find(
        (entry) => entry.id === id && entry.organizationId === organizationId,
      );
      if (!execution) throw notFound();
      if (method === 'PATCH') {
        Object.assign(execution, request.body);
      }
      return executionDocument(execution);
    }

    if (path.startsWith('/v1/orgs/')) {
      const [, , organizationId = '', , id] = parts;
      const own = workflows.get(organizationId) ?? [];
      if (!id) return own;
      const found = own.find((entry) => entry.id === id);
      if (!found) throw notFound();
      return found;
    }

    throw notFound();
  }

  function send(
    method: string,
    url: string,
    body?: unknown,
    config?: { headers?: Record<string, string> },
  ): Observable<{ data: unknown }> {
    return defer(() =>
      from(
        (async () => {
          const request: BotApiRequest = {
            authorization: config?.headers?.Authorization,
            body: structuredClone(body),
            route: `${method} ${url.replace(API_URL, '')}`,
          };
          requests.push(request);
          for (const [part, { message, ...options }] of refusals) {
            if (request.route.includes(part)) {
              throw new RequestError(message, request, options);
            }
          }
          for (const [part, data] of replies) {
            if (request.route.includes(part)) return { data };
          }
          return { data: structuredClone(answer(request)) };
        })(),
      ),
    );
  }

  return {
    config: { API_KEY: apiKey, API_URL },
    executions,
    http: {
      get: (url: string, config?: { headers?: Record<string, string> }) =>
        send('GET', url, undefined, config),
      patch: (
        url: string,
        body: unknown,
        config?: { headers?: Record<string, string> },
      ) => send('PATCH', url, body, config),
      post: (
        url: string,
        body: unknown,
        config?: { headers?: Record<string, string> },
      ) => send('POST', url, body, config),
    } as unknown as HttpService,
    integrations,
    /** Telegram files the API was asked to copy into our storage. */
    mirrored,
    published,
    redis: {
      publish: async (channel: string, data: unknown) => {
        published.push({ channel, data });
      },
      subscribe: async (channel: string, handler: (data: unknown) => void) => {
        channels.set(channel, [...(channels.get(channel) ?? []), handler]);
      },
      unsubscribe: async (channel: string) => {
        channels.delete(channel);
      },
    },
    requests,
    workflows,

    /** Every request whose route contains `part` fails until `restore()`. */
    refuse(part: string, message: string, options?: RefusalOptions) {
      refusals.set(part, { message, ...options });
    },
    /** Every request whose route contains `part` gets `data` until `restore()`. */
    reply(part: string, data: unknown) {
      replies.set(part, data);
    },
    restore() {
      refusals.clear();
      replies.clear();
    },
    /** Deliver an event to whoever subscribed to its channel. */
    emit(channel: string, data: unknown) {
      for (const handler of channels.get(channel) ?? []) handler(data);
    },
    /** The latest run ends, with these node outputs. */
    finishRun(
      outputs: Array<Record<string, unknown>>,
      status = 'completed',
      error?: string,
    ) {
      const execution = executions.at(-1);
      if (!execution) throw new Error('No run to finish');
      Object.assign(execution, {
        error,
        nodeResults: outputs.map((output) => ({ output })),
        status,
      });
    },
  };
}

export type BotApi = ReturnType<typeof createBotApi>;
