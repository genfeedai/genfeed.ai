import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { startTwins, type TwinsEngine } from '../../engine.js';
import { proxiedRequest } from '../../testing/proxy-client.js';
import {
  COST_PER_TOKEN_USD,
  createLlmTwin,
  DEFAULT_EMBEDDING_DIMENSION,
} from './index.js';

let engine: TwinsEngine;

beforeAll(async () => {
  engine = await startTwins({ twins: [createLlmTwin()] });
});

afterAll(async () => {
  await engine.close();
});

beforeEach(async () => {
  await engine.reset();
});

const JSON_HEADERS = { 'content-type': 'application/json' };

function post(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return proxiedRequest(engine, url, {
    body: JSON.stringify(body),
    headers: { ...JSON_HEADERS, ...headers },
    method: 'POST',
  });
}

function script(body: unknown) {
  return proxiedRequest(engine, 'https://openrouter.ai/__twin/script', {
    body: JSON.stringify(body),
    headers: JSON_HEADERS,
    method: 'PUT',
  });
}

const chat = (content: string, extra: Record<string, unknown> = {}) => ({
  messages: [{ content, role: 'user' }],
  model: 'twin/model',
  ...extra,
});

describe('LLM twin: chat shapes', () => {
  it('answers OpenRouter chat completions from a trigger word', async () => {
    const response = await post(
      'https://openrouter.ai/api/v1/chat/completions',
      chat('twin-hello please'),
    );

    expect(response.status).toBe(200);
    expect(JSON.parse(response.body).choices[0].message.content).toBe(
      'Hello from the twin.',
    );
  });

  it('writes a post when the API asks for one', async () => {
    const response = await post(
      'https://openrouter.ai/api/v1/chat/completions',
      chat(
        'Write one twitter post.\nReturn only the finished post text, without explanations.',
      ),
    );

    const { content } = JSON.parse(response.body).choices[0].message;
    expect(content).not.toContain('Return only');
    // LinkedIn's shortest accepted first post, and the longest one X shows whole.
    expect(content.length).toBeGreaterThanOrEqual(200);
    expect(content.length).toBeLessThanOrEqual(280);
  });

  it('echoes the user text when no rule matches', async () => {
    const response = await post(
      'https://api.openai.com/v1/chat/completions',
      chat('an unscripted question'),
    );

    expect(JSON.parse(response.body).choices[0].message.content).toContain(
      'an unscripted question',
    );
  });

  it('streams chat completions as server-sent events', async () => {
    const response = await post(
      'https://openrouter.ai/api/v1/chat/completions',
      chat('twin-hello', { stream: true }),
    );

    expect(response.headers['content-type']).toContain('text/event-stream');
    expect(response.body).toContain('data: [DONE]');
    expect(response.body).toContain('Hello');
  });

  it('answers OpenAI Responses', async () => {
    const response = await post('https://api.openai.com/v1/responses', {
      input: 'twin-hello',
      model: 'twin/model',
    });

    expect(response.status).toBe(200);
    expect(response.body).toContain('Hello from the twin.');
  });

  it('answers Anthropic Messages', async () => {
    const response = await post(
      'https://api.anthropic.com/v1/messages',
      {
        max_tokens: 20,
        messages: [{ content: 'twin-hello', role: 'user' }],
        model: 'twin',
      },
      { 'anthropic-version': '2023-06-01', 'x-api-key': 'twin-key' },
    );

    expect(response.status).toBe(200);
    expect(JSON.parse(response.body).content[0].text).toBe(
      'Hello from the twin.',
    );
  });

  it('runs a scripted tool call and then answers the tool result', async () => {
    await script({
      rules: [
        {
          id: 'weather-call',
          match: {
            hasToolResult: false,
            textContains: 'weather',
            tool: 'get_weather',
          },
          reply: [
            {
              arguments: { city: 'Paris' },
              name: 'get_weather',
              type: 'tool_call',
            },
          ],
        },
        {
          id: 'weather-result',
          match: { hasToolResult: true },
          reply: [{ text: 'It is 20 C in Paris.', type: 'text' }],
        },
      ],
    });
    const tools = [
      {
        function: {
          description: 'Weather',
          name: 'get_weather',
          parameters: {
            properties: { city: { type: 'string' } },
            type: 'object',
          },
        },
        type: 'function',
      },
    ];

    const first = JSON.parse(
      (
        await post(
          'https://openrouter.ai/api/v1/chat/completions',
          chat('weather today', { tools }),
        )
      ).body,
    ).choices[0];
    const call = first.message.tool_calls[0];
    const second = JSON.parse(
      (
        await post(
          'https://openrouter.ai/api/v1/chat/completions',
          chat('weather today', {
            messages: [
              { content: 'weather today', role: 'user' },
              first.message,
              { content: '{"temp":20}', role: 'tool', tool_call_id: call.id },
            ],
            tools,
          }),
        )
      ).body,
    ).choices[0];

    expect(first.finish_reason).toBe('tool_calls');
    expect(JSON.parse(call.function.arguments)).toEqual({ city: 'Paris' });
    expect(second.message.content).toBe('It is 20 C in Paris.');
  });
});

describe('LLM twin: failure and hold', () => {
  it('fails a turn with a native error', async () => {
    const response = await post(
      'https://openrouter.ai/api/v1/chat/completions',
      chat('twin-fail'),
    );

    expect(response.status).toBe(500);
    expect(response.body).toContain('Injected upstream failure');
  });

  it('answers 429 with retry-after', async () => {
    const response = await post(
      'https://api.openai.com/v1/chat/completions',
      chat('twin-rate-limit'),
    );

    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('1');
  });

  it('holds a turn until the client stops it', async () => {
    const controller = new AbortController();
    const held = proxiedRequest(
      engine,
      'https://openrouter.ai/api/v1/chat/completions',
      {
        body: JSON.stringify(chat('twin-hold')),
        headers: JSON_HEADERS,
        method: 'POST',
        signal: controller.signal,
      },
    ).catch((error: Error) => error.message);
    await vi.waitFor(() =>
      expect(engine.journal({ host: 'openrouter.ai' })).toHaveLength(1),
    );

    controller.abort();

    expect(await held).toBe('aborted');
    await vi.waitFor(async () => {
      const calls = JSON.parse(
        (await proxiedRequest(engine, 'https://openrouter.ai/__twin/calls'))
          .body,
      ) as Array<{ delivery: string }>;
      expect(calls.map((call) => call.delivery)).toEqual(['client_aborted']);
    });
  });
});

describe('LLM twin: gaps emulate does not cover', () => {
  it('returns deterministic embeddings of the app dimension', async () => {
    const request = { input: ['a context', 'another'], model: 'twin/embed' };
    const first = JSON.parse(
      (await post('https://openrouter.ai/api/v1/embeddings', request)).body,
    );
    const again = JSON.parse(
      (await post('https://openrouter.ai/api/v1/embeddings', request)).body,
    );

    expect(first.data).toHaveLength(2);
    expect(first.data[0].embedding).toHaveLength(DEFAULT_EMBEDDING_DIMENSION);
    expect(first.data[0].embedding).toEqual(again.data[0].embedding);
    expect(first.data[0].embedding).not.toEqual(first.data[1].embedding);
    expect(first.usage.total_tokens).toBeGreaterThan(0);
  });

  it('rejects embeddings without input', async () => {
    const response = await post('https://openrouter.ai/api/v1/embeddings', {
      model: 'twin/embed',
    });

    expect(response.status).toBe(400);
  });

  it('looks up the cost of a generation by id', async () => {
    const completed = JSON.parse(
      (
        await post(
          'https://openrouter.ai/api/v1/chat/completions',
          chat('twin-hello'),
        )
      ).body,
    );
    const lookup = JSON.parse(
      (
        await proxiedRequest(
          engine,
          `https://openrouter.ai/api/v1/generation?id=${completed.id}`,
        )
      ).body,
    ).data;

    expect(lookup).toMatchObject({
      id: completed.id,
      is_byok: false,
      model: 'twin/model',
    });
    expect(lookup.total_cost).toBeCloseTo(
      (completed.usage.prompt_tokens + completed.usage.completion_tokens) *
        COST_PER_TOKEN_USD,
    );
  });

  it('looks up a streamed generation too', async () => {
    const streamed = await post(
      'https://openrouter.ai/api/v1/chat/completions',
      chat('twin-hello', { stream: true }),
    );
    const id = /"id":"([^"]+)"/u.exec(streamed.body)?.[1] ?? '';
    const lookup = await proxiedRequest(
      engine,
      `https://openrouter.ai/api/v1/generation?id=${id}`,
    );

    expect(lookup.status).toBe(200);
  });

  it('answers 404 for an unknown generation', async () => {
    const lookup = await proxiedRequest(
      engine,
      'https://openrouter.ai/api/v1/generation?id=gen-unknown',
    );

    expect(lookup.status).toBe(404);
  });

  it('lists models in each provider shape and refuses an invalid key', async () => {
    await post(
      'https://api.openai.com/v1/chat/completions',
      chat('twin-hello'),
    );
    const openai = JSON.parse(
      (
        await proxiedRequest(engine, 'https://api.openai.com/v1/models', {
          headers: { authorization: 'Bearer twin-key' },
        })
      ).body,
    );
    const anthropic = JSON.parse(
      (
        await proxiedRequest(engine, 'https://api.anthropic.com/v1/models', {
          headers: {
            'anthropic-version': '2023-06-01',
            'x-api-key': 'twin-key',
          },
        })
      ).body,
    );
    const refused = await proxiedRequest(
      engine,
      'https://api.openai.com/v1/models',
      {
        headers: { authorization: 'Bearer twin-invalid-key' },
      },
    );

    expect(openai.object).toBe('list');
    expect(anthropic).toMatchObject({ has_more: false });
    expect(anthropic.data[0]).toMatchObject({ type: 'model' });
    expect(refused.status).toBe(401);
    expect(JSON.parse(refused.body).error.code).toBe('invalid_api_key');
  });
});

describe('LLM twin: scripting and reset', () => {
  it('lets a spec replace the rules and clears them on reset', async () => {
    await script({
      replaceDefaults: true,
      rules: [
        {
          id: 'only',
          match: { textContains: 'ping' },
          reply: [{ text: 'pong', type: 'text' }],
        },
      ],
    });
    const scripted = await post(
      'https://openrouter.ai/api/v1/chat/completions',
      chat('ping'),
    );
    const defaultsGone = await post(
      'https://openrouter.ai/api/v1/chat/completions',
      chat('twin-fail'),
    );
    await engine.reset();
    const restored = await post(
      'https://openrouter.ai/api/v1/chat/completions',
      chat('twin-fail'),
    );

    expect(JSON.parse(scripted.body).choices[0].message.content).toBe('pong');
    expect(defaultsGone.status).toBe(200);
    expect(restored.status).toBe(500);
  });

  it('records each call for assertions', async () => {
    await post(
      'https://openrouter.ai/api/v1/chat/completions',
      chat('twin-hello'),
    );
    const calls = JSON.parse(
      (await proxiedRequest(engine, 'https://openrouter.ai/__twin/calls')).body,
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      format: 'openai-chat',
      model: 'twin/model',
    });
  });
});
