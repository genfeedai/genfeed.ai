import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { createEmulator } from 'emulate';
import type { Twin, TwinRuntime } from '../../twin.js';
import { embeddingsResponse } from './embeddings.js';
import {
  type Generation,
  generationResponse,
  readGeneration,
} from './generations.js';
import { DEFAULT_LLM_RULES, type LlmScript, mergeScript } from './script.js';

export {
  DEFAULT_EMBEDDING_DIMENSION,
  embed,
} from './embeddings.js';
export {
  COST_PER_TOKEN_USD,
  type Generation,
} from './generations.js';
export {
  DEFAULT_LLM_RULES,
  HOLD_MS,
  type LlmRule,
  type LlmScript,
  TRIGGER_WORDS,
} from './script.js';

export const LLM_HOSTS = [
  'openrouter.ai',
  'api.openai.com',
  'api.anthropic.com',
] as const;

/** A key that starts with this is refused, so BYOK validation can be failed. */
export const INVALID_KEY_PREFIX = 'twin-invalid';

type Provider = 'anthropic' | 'openai' | 'openrouter';

const BEARER_PREFIX = /^Bearer\s+/iu;
const API_PREFIX = /^\/api(?=\/)/u;
const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'anthropic-version',
  'content-type',
];
const DROPPED_RESPONSE_HEADERS = new Set([
  'connection',
  'content-encoding',
  'content-length',
  'keep-alive',
  'transfer-encoding',
]);

function providerOf(request: IncomingMessage): Provider {
  const host = String(request.headers['x-forwarded-host'] ?? '').toLowerCase();
  if (host.startsWith('api.anthropic.com')) {
    return 'anthropic';
  }
  return host.startsWith('api.openai.com') ? 'openai' : 'openrouter';
}

function apiKeyOf(request: IncomingMessage): string {
  const bearer = String(request.headers.authorization ?? '').replace(
    BEARER_PREFIX,
    '',
  );
  return bearer || String(request.headers['x-api-key'] ?? '');
}

function errorEnvelope(provider: Provider, status: number, message: string) {
  if (provider === 'anthropic') {
    return {
      error: { message, type: 'authentication_error' },
      type: 'error',
    };
  }
  if (provider === 'openai') {
    return {
      error: {
        code: 'invalid_api_key',
        message,
        type: 'invalid_request_error',
      },
    };
  }
  return { error: { code: status, message } };
}

function modelsEnvelope(provider: Provider, ids: string[]): unknown {
  if (provider === 'anthropic') {
    return {
      data: ids.map((id) => ({
        created_at: '2024-01-01T00:00:00Z',
        display_name: id,
        id,
        type: 'model',
      })),
      first_id: ids[0] ?? null,
      has_more: false,
      last_id: ids.at(-1) ?? null,
    };
  }
  return {
    data: ids.map((id) => ({
      created: 0,
      id,
      object: 'model',
      owned_by: 'twin',
    })),
    object: 'list',
  };
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

/**
 * One twin for the three LLM hosts the app calls: OpenRouter, OpenAI and
 * Anthropic. `emulate`'s AI service answers the chat shapes (Chat Completions,
 * Responses, Anthropic Messages) from scripted rules, with streaming, tool
 * calls, errors and stalls. It has no embeddings route, no generation lookup
 * and no provider-shaped model list or key check, so this twin adds them in
 * front of it and records each generation's cost.
 *
 * Script a turn with a trigger word (`twin-fail`, `twin-rate-limit`,
 * `twin-hold`, `twin-hello`), or replace the rules with
 * `PUT https://openrouter.ai/__twin/script`.
 */
export function createLlmTwin(): Twin {
  return {
    hosts: LLM_HOSTS,
    name: 'llm',
    async start(): Promise<TwinRuntime> {
      const inner = await createEmulator({
        port: 0,
        seed: { ai: { rules: DEFAULT_LLM_RULES } },
        service: 'ai',
      });
      const generations = new Map<string, Generation>();

      async function innerRequest(
        path: string,
        init: RequestInit,
      ): Promise<Response> {
        return fetch(`${inner.url}${path}`, init);
      }

      async function proxy(
        request: IncomingMessage,
        response: ServerResponse,
        path: string,
        body: Buffer,
      ): Promise<void> {
        const aborter = new AbortController();
        response.once('close', () => aborter.abort());
        const headers: Record<string, string> = {};
        for (const name of FORWARDED_REQUEST_HEADERS) {
          const value = request.headers[name];
          if (typeof value === 'string') {
            headers[name] = value;
          }
        }
        let upstream: Response;
        try {
          upstream = await innerRequest(path, {
            body: body.length > 0 ? new Uint8Array(body) : undefined,
            headers,
            method: request.method,
            signal: aborter.signal,
          });
        } catch {
          if (!response.headersSent) {
            sendJson(response, 502, {
              error: { message: 'The LLM twin could not reach its engine.' },
            });
          }
          return;
        }
        const responseHeaders: Record<string, string> = {};
        for (const [name, value] of upstream.headers) {
          if (!DROPPED_RESPONSE_HEADERS.has(name)) {
            responseHeaders[name] = value;
          }
        }
        response.writeHead(upstream.status, responseHeaders);
        const contentType = upstream.headers.get('content-type') ?? '';
        let text = '';
        try {
          for await (const chunk of upstream.body ?? []) {
            text += Buffer.from(chunk).toString('utf8');
            response.write(chunk);
          }
        } catch {
          // The client closed, or the scripted fault cut the stream.
        }
        response.end();
        if (upstream.status === 200 && path.endsWith('/chat/completions')) {
          const generation = readGeneration(contentType, text);
          if (generation !== undefined) {
            generations.set(generation.id, generation);
          }
        }
      }

      async function handle(
        request: IncomingMessage,
        response: ServerResponse,
      ): Promise<void> {
        const provider = providerOf(request);
        const url = new URL(request.url ?? '/', 'http://twin.local');
        const pathname = url.pathname.replace(API_PREFIX, '');
        const method = request.method ?? 'GET';
        const body = await readBody(request);

        if (pathname === '/__twin/script') {
          if (method === 'GET') {
            const rules = await innerRequest('/_ai/rules', {});
            sendJson(response, rules.status, await rules.json());
            return;
          }
          let script: LlmScript;
          try {
            script = JSON.parse(body.toString('utf8')) as LlmScript;
          } catch {
            sendJson(response, 400, { error: 'the script is not valid JSON' });
            return;
          }
          const replaced = await innerRequest('/_ai/rules', {
            body: JSON.stringify(mergeScript(script)),
            headers: { 'content-type': 'application/json' },
            method: 'PUT',
          });
          sendJson(response, replaced.status, await replaced.json());
          return;
        }
        if (pathname === '/__twin/calls') {
          const calls = await innerRequest('/_ai/calls', {});
          sendJson(response, calls.status, await calls.json());
          return;
        }

        if (apiKeyOf(request).startsWith(INVALID_KEY_PREFIX)) {
          sendJson(
            response,
            401,
            errorEnvelope(provider, 401, 'Incorrect API key provided.'),
          );
          return;
        }
        if (method === 'GET' && pathname === '/v1/models') {
          const listed = (await (
            await innerRequest('/v1/models', {})
          ).json()) as { data?: Array<{ id: string }> };
          sendJson(
            response,
            200,
            modelsEnvelope(
              provider,
              (listed.data ?? []).map((model) => model.id),
            ),
          );
          return;
        }
        if (
          method === 'POST' &&
          pathname === '/v1/embeddings' &&
          provider !== 'anthropic'
        ) {
          let payload: unknown;
          try {
            payload = JSON.parse(body.toString('utf8'));
          } catch {
            sendJson(response, 400, {
              error: { code: 400, message: 'The body is not valid JSON.' },
            });
            return;
          }
          const embedded = embeddingsResponse(
            payload !== null && typeof payload === 'object' ? payload : {},
          );
          sendJson(response, embedded.status, embedded.body);
          return;
        }
        if (method === 'GET' && pathname === '/v1/generation') {
          const generation = generations.get(url.searchParams.get('id') ?? '');
          if (generation === undefined) {
            sendJson(response, 404, {
              error: { code: 404, message: 'Generation not found.' },
            });
            return;
          }
          sendJson(response, 200, generationResponse(generation));
          return;
        }
        await proxy(request, response, `${pathname}${url.search}`, body);
      }

      const server = createServer((request, response) => {
        handle(request, response).catch(() => {
          if (!response.headersSent) {
            sendJson(response, 500, {
              error: { message: 'The LLM twin failed.' },
            });
          } else {
            response.end();
          }
        });
      });
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', resolve);
      });
      const port = (server.address() as AddressInfo).port;

      return {
        close: async () => {
          server.closeAllConnections();
          await new Promise<void>((resolve) => server.close(() => resolve()));
          await inner.close();
        },
        reset: async () => {
          generations.clear();
          await innerRequest('/_ai/reset', { method: 'POST' });
        },
        state: () => ({ generations: [...generations.values()] }),
        url: `http://127.0.0.1:${port}`,
      };
    },
  };
}
