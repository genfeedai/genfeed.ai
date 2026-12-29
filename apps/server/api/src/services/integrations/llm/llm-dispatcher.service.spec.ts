import { BrandPolicyJudgeService } from '@api/services/brand-publish-policy/brand-policy-judge.service';
import {
  answer,
  ask,
  createDispatcherWorld,
  type DispatcherWorld,
  ORG,
} from '@api/services/integrations/llm/llm-dispatcher.world.testing';
import { LlmStructuredOutputError } from '@api/services/integrations/llm/llm-structured-output.error';
import { ByokProvider } from '@genfeedai/contracts';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import axios from 'axios';
import { z } from 'zod';

vi.unmock('@genfeedai/prisma');
vi.mock('axios');

const fail = (error: unknown) => () => {
  throw error;
};

const route = (world: DispatcherWorld) =>
  world.calls.map(({ apiKey, params, provider }) => ({
    apiKey,
    model: params.model,
    provider,
  }));

const chat = (world: DispatcherWorld, model: string, organizationId?: string) =>
  world.service.chatCompletion(ask(model), organizationId);

const stream = (
  world: DispatcherWorld,
  model: string,
  organizationId?: string,
) => world.service.streamChatCompletionAggregated(ask(model), organizationId);

const METHODS = [
  ['chat', chat],
  ['stream', stream],
] as const;

describe('LlmDispatcherService', () => {
  describe.each(METHODS)('provider routing (%s)', (method, send) => {
    it.each([
      ['anthropic/claude-sonnet-5', 'anthropic'],
      ['openai/gpt-5.6-terra', 'openai'],
      ['deepseek/deepseek-v4.1-flash-1017', 'openrouter'],
      ['google/gemini-2.5-pro', 'openrouter'],
      ['x-ai/grok-3', 'openrouter'],
      ['local/my-model', 'openrouter'],
    ])('sends %s to %s on the platform key', async (model, provider) => {
      const world = createDispatcherWorld();

      const result = await send(world, model, ORG);

      // No key is handed over: the client uses the platform's own.
      expect(route(world)).toEqual([{ apiKey: undefined, model, provider }]);
      expect(world.calls[0]?.method).toBe(method);
      expect(result.usage.is_byok).toBe(false);
    });

    it.each([
      ['anthropic/claude-sonnet-5', ByokProvider.ANTHROPIC, 'anthropic'],
      ['openai/gpt-5.6-terra', ByokProvider.OPENAI, 'openai'],
      ['x-ai/grok-3', ByokProvider.OPENROUTER, 'openrouter'],
    ] as const)(
      'runs %s on the organization key',
      async (model, byok, provider) => {
        const world = createDispatcherWorld();
        world.connectKey(byok, 'own-key');

        const result = await send(world, model, ORG);

        expect(route(world)).toEqual([{ apiKey: 'own-key', model, provider }]);
        expect(result.usage.is_byok).toBe(true);
      },
    );

    it('never uses an organization key for a call without an organization', async () => {
      const world = createDispatcherWorld();
      world.connectKey(ByokProvider.ANTHROPIC, 'own-key');

      await send(world, 'anthropic/claude-sonnet-5');

      expect(world.calls[0]?.apiKey).toBeUndefined();
    });

    it.each([
      [undefined, false],
      ['own-router-key', true],
    ])(
      'falls back to the router when there is no OpenAI key (own router key: %s)',
      async (ownKey, isByok) => {
        const world = createDispatcherWorld();
        delete world.platformKeys.OPENAI_API_KEY;
        if (ownKey) world.connectKey(ByokProvider.OPENROUTER, ownKey);

        const result = await send(world, 'openai/gpt-5.6-terra', ORG);

        expect(route(world)).toEqual([
          {
            apiKey: ownKey,
            model: 'openai/gpt-5.6-terra',
            provider: 'openrouter',
          },
        ]);
        expect(result.usage.is_byok).toBe(isByok);
      },
    );

    it('swaps the free router for DeepSeek when it cannot serve the request', async () => {
      const world = createDispatcherWorld();
      world.replies.push(
        fail({ response: { status: 404 } }),
        answer('Hello!', { model: 'deepseek/deepseek-v4.1-flash-1017' }),
      );

      const result = await send(world, 'openrouter/free', ORG);

      expect(world.calls.map((call) => call.params.model)).toEqual([
        'openrouter/free',
        'deepseek/deepseek-v4.1-flash-1017',
      ]);
      expect(result.model).toBe('deepseek/deepseek-v4.1-flash-1017');
    });

    it('does not start a paid fallback when Stop races the routing error', async () => {
      const world = createDispatcherWorld();
      const controller = new AbortController();
      const unavailable = { response: { status: 404 } };
      world.replies.push(() => {
        controller.abort();
        throw unavailable;
      });
      const params = { ...ask('openrouter/free'), signal: controller.signal };

      await expect(
        method === 'chat'
          ? world.service.chatCompletion(params, ORG)
          : world.service.streamChatCompletionAggregated(params, ORG),
      ).rejects.toBe(unavailable);

      expect(world.calls).toHaveLength(1);
      // The stopped round keeps a receipt whose cost is still unknown.
      expect(world.costs()).toMatchObject([
        {
          costEvidence: 'unknown',
          model: 'openrouter/free',
          organizationId: ORG,
          provider: 'openrouter',
          vendorCostMicros: 0,
        },
      ]);
    });
  });

  it('hands stream deltas to the caller as they arrive', async () => {
    const world = createDispatcherWorld();
    const tokens: string[] = [];

    await world.service.streamChatCompletionAggregated(
      ask('anthropic/claude-sonnet-5'),
      undefined,
      async (delta) => {
        tokens.push(delta);
      },
    );

    expect(tokens).toEqual(['Hello!']);
  });

  describe('a call Genfeed pays for', () => {
    it('uses the platform key and route for a call Genfeed pays for', async () => {
      const world = createDispatcherWorld();
      world.connectKey(ByokProvider.ANTHROPIC, 'own-key');
      world.addDedicatedModel('dedicated/org-model');

      const result = await world.service.chatCompletion(
        ask('anthropic/claude-sonnet-5'),
        ORG,
        { isPlatformPaid: true },
      );

      expect(route(world)).toEqual([
        {
          apiKey: undefined,
          model: 'anthropic/claude-sonnet-5',
          provider: 'anthropic',
        },
      ]);
      expect(result.usage.is_byok).toBe(false);
    });
  });

  describe('an expired OpenAI sign-in', () => {
    const signedIn = () => {
      const world = createDispatcherWorld();
      world.connectKey(ByokProvider.OPENAI, 'old-token', 'refresh-token');
      return world;
    };

    it.each(METHODS)(
      'is refreshed once, stored and retried (%s)',
      async (_method, send) => {
        const world = signedIn();
        world.replies.push(fail({ status: 401 }));

        const result = await send(world, 'openai/gpt-5.6-terra', ORG);

        expect(world.refreshes).toEqual(['refresh-token']);
        expect(world.calls.map((call) => call.apiKey)).toEqual([
          'old-token',
          'new-token',
        ]);
        expect(result.usage.is_byok).toBe(true);
        await expect(
          world.byok.lookupApiKey(ORG, ByokProvider.OPENAI),
        ).resolves.toEqual({ apiKey: 'new-token', apiSecret: 'new-refresh' });
      },
    );

    it('keeps the provider error when the refresh fails', async () => {
      const world = signedIn();
      world.oauth.failure = new Error('Refresh failed');
      world.replies.push(fail({ status: 401 }));

      await expect(chat(world, 'openai/gpt-5.6-terra', ORG)).rejects.toEqual({
        status: 401,
      });

      expect(world.calls).toHaveLength(1);
      await expect(
        world.byok.lookupApiKey(ORG, ByokProvider.OPENAI),
      ).resolves.toMatchObject({ apiKey: 'old-token' });
    });

    it('is not refreshed for another provider', async () => {
      const world = signedIn();
      world.connectKey(ByokProvider.ANTHROPIC, 'own-key', 'secret');
      world.replies.push(fail({ status: 401 }));

      await expect(
        chat(world, 'anthropic/claude-sonnet-5', ORG),
      ).rejects.toEqual({ status: 401 });

      expect(world.refreshes).toEqual([]);
    });
  });

  describe('the cost record', () => {
    it('stores one row per completion with tokens and attribution, never the text', async () => {
      const world = createDispatcherWorld();

      await world.service.chatCompletion(
        ask('deepseek/deepseek-v4.1-flash-1017'),
        ORG,
        { brandId: 'brand-1', runId: 'run-1', threadId: 'thread-1' },
      );

      expect(world.costs()).toMatchObject([
        {
          brandId: 'brand-1',
          completionTokens: 5,
          isByok: false,
          model: 'test-model',
          organizationId: ORG,
          promptTokens: 10,
          provider: 'openrouter',
          runId: 'run-1',
          threadId: 'thread-1',
        },
      ]);
      const stored = JSON.stringify(world.costs());
      expect(stored).not.toContain('Secret question');
      expect(stored).not.toContain('Hello!');
    });

    it("records the router's exact cost and the model that answered", async () => {
      const world = createDispatcherWorld();
      world.replies.push(
        answer('Hello!', {
          model: 'openai/gpt-5.6-terra',
          usage: {
            completion_tokens: 5,
            cost: 0.012345,
            prompt_tokens: 10,
            total_tokens: 15,
          },
        }),
      );

      await chat(world, 'openrouter/auto', ORG);

      expect(world.costs()).toMatchObject([
        {
          costEvidence: 'observed',
          model: 'openai/gpt-5.6-terra',
          vendorCostMicros: 12_345,
        },
      ]);
    });

    it('costs the platform nothing when the organization key paid', async () => {
      const world = createDispatcherWorld();
      world.connectKey(ByokProvider.OPENROUTER, 'own-key');
      world.replies.push(
        answer('Hello!', {
          usage: {
            completion_tokens: 5,
            cost: 0.5,
            prompt_tokens: 10,
            total_tokens: 15,
          },
        }),
      );

      await chat(world, 'x-ai/grok-3', ORG);

      expect(world.costs()).toMatchObject([
        {
          completionTokens: 5,
          costEvidence: 'byok',
          isByok: true,
          promptTokens: 10,
          vendorCostMicros: 0,
        },
      ]);
    });

    it('never takes the provider word that a platform round was BYOK', async () => {
      const world = createDispatcherWorld();
      world.replies.push(
        answer('Hello!', {
          usage: {
            completion_tokens: 5,
            cost: 0.01,
            is_byok: true,
            prompt_tokens: 10,
            total_tokens: 15,
          },
        }),
      );

      const result = await chat(world, 'openrouter/auto', ORG);

      expect(result.usage.is_byok).toBe(false);
      expect(world.costs()).toMatchObject([
        { isByok: false, vendorCostMicros: 10_000 },
      ]);
    });

    it('keeps the answer when the cost row cannot be written', async () => {
      const world = createDispatcherWorld();
      world.ledger.isDown = true;

      await expect(chat(world, 'x-ai/grok-3', ORG)).resolves.toMatchObject({
        id: 'gen-123',
      });
      expect(world.costs()).toEqual([]);
    });

    it('opens no receipt when Stop arrives before dispatch', async () => {
      const world = createDispatcherWorld();
      const stopped = new Error('Stopped');

      await expect(
        world.service.chatCompletion(
          { ...ask('x-ai/grok-3'), signal: AbortSignal.abort(stopped) },
          ORG,
        ),
      ).rejects.toBe(stopped);

      expect(world.calls).toEqual([]);
      expect(world.costs()).toEqual([]);
    });

    it('keeps the cost of a reply that arrives after Stop', async () => {
      const world = createDispatcherWorld();
      const controller = new AbortController();
      world.replies.push(() => {
        controller.abort();
        return answer('Hello!', {
          usage: {
            completion_tokens: 5,
            cost: 0.012345,
            prompt_tokens: 10,
            total_tokens: 15,
          },
        });
      });

      await world.service.chatCompletion(
        { ...ask('x-ai/grok-3'), signal: controller.signal },
        ORG,
        { runId: 'stopped' },
      );

      expect(world.costs()).toMatchObject([
        { runId: 'stopped', vendorCostMicros: 12_345 },
      ]);
    });

    it('settles only the recovered policy check and reuses its cached verdict', async () => {
      const world = createDispatcherWorld();
      world.replies.push(
        fail({
          response: {
            data: {
              error: {
                message:
                  'No endpoints found matching your data policy (Zero data retention).',
              },
            },
            status: 404,
          },
        }),
        answer('{"findings":[]}', {
          model: LLM_DEFAULTS.volumeAgent,
          usage: {
            completion_tokens: 5,
            cost: 0.0001,
            prompt_tokens: 10,
            total_tokens: 15,
          },
        }),
      );
      const judge = new BrandPolicyJudgeService(world.service, world.logger);
      const request = {
        bannedClaims: [],
        bannedTopics: ['Politics'],
        brandId: 'brand-1',
        guardrails: [],
        isModerationRequired: false,
        organizationId: ORG,
        text: 'Launch note',
      };

      await expect(judge.judge(request)).resolves.toMatchObject([
        { rule: 'policy_judge_unavailable' },
      ]);
      expect(world.costs()).toEqual([]);
      await expect(judge.judge(request)).resolves.toEqual([]);
      await expect(judge.judge(request)).resolves.toEqual([]);
      expect(world.costs()).toMatchObject([
        {
          completionTokens: 5,
          model: LLM_DEFAULTS.volumeAgent,
          promptTokens: 10,
          vendorCostMicros: 100,
        },
      ]);
    });
  });

  describe('telling who pays before a call', () => {
    it('says whether the model runs on the organization key', async () => {
      const world = createDispatcherWorld();
      const model = 'anthropic/claude-sonnet-5';

      await expect(world.service.usesOwnKey(model, ORG)).resolves.toBe(false);
      world.connectKey(ByokProvider.ANTHROPIC, 'own-key');
      await expect(world.service.usesOwnKey(model, ORG)).resolves.toBe(true);
    });

    it('does not count a billed dedicated model as the organization key', async () => {
      const world = createDispatcherWorld();
      world.connectKey(ByokProvider.OPENROUTER, 'own-key');
      world.addDedicatedModel('dedicated/org-model');

      await expect(
        world.service.usesOwnKey('dedicated/org-model', ORG),
      ).resolves.toBe(false);
    });

    it('does not guess when the key cannot be read', async () => {
      const world = createDispatcherWorld();
      world.keyStore.isDown = true;

      await expect(
        world.service.usesOwnKey('anthropic/claude-sonnet-5', ORG),
      ).rejects.toThrow('key store down');
    });
  });

  describe('structured answers', () => {
    const planSchema = z.object({
      items: z.array(z.object({ topic: z.string() })),
      name: z.string(),
    });
    const good = '{"items":[{"topic":"Launch"}],"name":"Q1"}';
    const plan = (world: DispatcherWorld, model = 'google/gemini-2.0-flash') =>
      world.service.completeStructured({
        messages: [{ content: 'Plan it', role: 'user' }],
        model,
        schema: planSchema,
        schemaName: 'content_plan',
      });

    it.each(['google/gemini-2.0-flash', 'anthropic/claude-sonnet-5'])(
      'asks %s for the schema and returns validated data',
      async (model) => {
        const world = createDispatcherWorld();
        world.replies.push(answer(good));

        await expect(plan(world, model)).resolves.toEqual({
          items: [{ topic: 'Launch' }],
          name: 'Q1',
        });
        expect(world.calls).toHaveLength(1);
        expect(world.calls[0]?.params.response_format).toMatchObject({
          json_schema: { name: 'content_plan', strict: true },
          type: 'json_schema',
        });
      },
    );

    it('repairs once, replaying the bad answer and the failing fields', async () => {
      const world = createDispatcherWorld();
      world.replies.push(answer('{"items":[]}'), answer(good));

      await expect(plan(world)).resolves.toMatchObject({ name: 'Q1' });

      const messages = world.calls[1]?.params.messages ?? [];
      expect(messages).toHaveLength(3);
      expect(messages[1]).toEqual({
        content: '{"items":[]}',
        role: 'assistant',
      });
      expect(String(messages[2]?.content)).toContain('name');
    });

    it('throws a typed error after a second invalid answer', async () => {
      const world = createDispatcherWorld();
      world.replies.push(answer('{"items":[]}'), answer(null));

      await expect(plan(world)).rejects.toBeInstanceOf(
        LlmStructuredOutputError,
      );
      expect(world.calls).toHaveLength(2);
    });

    it.each([
      ['input_video', 'openai/gpt-5.6-terra', 'openai', 'video'],
      ['input_video', 'google/gemini-2.5-pro', 'openrouter', 'media'],
      ['input_audio', 'openai/gpt-5.6-terra', 'openrouter', 'media'],
    ])(
      'reviews %s with %s on %s and records its cost',
      async (type, model, provider, method) => {
        const world = createDispatcherWorld();
        world.connectKey(
          provider === 'openai' ? ByokProvider.OPENAI : ByokProvider.OPENROUTER,
          'own-key',
        );
        world.replies.push(answer(good));

        await world.service.completeMediaStructured(
          {
            instructions: 'Judge the plan',
            maxOutputTokens: 500,
            media:
              type === 'input_video'
                ? { type, video_url: 'https://cdn.example/clip.mp4' }
                : {
                    input_audio: { data: 'UklGRg==', format: 'wav' },
                    type: 'input_audio',
                  },
            model,
            prompt: 'Review it',
            schema: planSchema,
            schemaName: 'content_plan',
          },
          ORG,
        );

        expect(world.calls).toMatchObject([
          { apiKey: 'own-key', method, provider },
        ]);
        expect(world.costs()).toMatchObject([{ isByok: true, provider }]);
      },
    );
  });

  describe('a quoted route', () => {
    const params = ask('openai/test');

    it('is found from stored keys without calling a provider', async () => {
      const world = createDispatcherWorld();

      await expect(
        world.service.getCompletionRoute(params.model, ORG),
      ).resolves.toEqual({
        isAvailable: true,
        isByok: false,
        modelKey: params.model,
        provider: 'openai',
      });
      expect(world.calls).toEqual([]);
      expect(world.refreshes).toEqual([]);
    });

    it('uses the native organization key, then the router for the same model', async () => {
      const world = createDispatcherWorld();
      delete world.platformKeys.OPENAI_API_KEY;
      delete world.platformKeys.OPENROUTER_API_KEY;
      world.connectKey(ByokProvider.OPENROUTER, 'router-key');

      const router = await world.service.getCompletionRoute(params.model, ORG);
      expect(router).toMatchObject({
        isByok: true,
        modelKey: params.model,
        provider: 'openrouter',
      });
      await world.service.chatCompletionForRoute(params, ORG, router);
      expect(route(world)).toEqual([
        { apiKey: 'router-key', model: params.model, provider: 'openrouter' },
      ]);

      world.connectKey(ByokProvider.OPENAI, 'own-key');
      await expect(
        world.service.getCompletionRoute(params.model, ORG),
      ).resolves.toMatchObject({ isByok: true, provider: 'openai' });
    });

    it('is unavailable without any key and refuses to run', async () => {
      const world = createDispatcherWorld();
      delete world.platformKeys.OPENAI_API_KEY;
      delete world.platformKeys.OPENROUTER_API_KEY;

      const quoted = await world.service.getCompletionRoute(params.model, ORG);

      expect(quoted.isAvailable).toBe(false);
      await expect(
        world.service.chatCompletionForRoute(params, ORG, quoted),
      ).rejects.toThrow('route_unavailable');
      expect(world.calls).toEqual([]);
    });

    it('refuses to run once the organization key it was quoted on is gone', async () => {
      const world = createDispatcherWorld();

      await expect(
        world.service.chatCompletionForRoute(params, ORG, {
          isAvailable: true,
          isByok: true,
          modelKey: params.model,
          provider: 'openai',
        }),
      ).rejects.toThrow('quote_changed');
      expect(world.calls).toEqual([]);
    });

    it('neither refreshes a sign-in nor swaps the model', async () => {
      const world = createDispatcherWorld();
      const free = ask('openrouter/free');
      const quoted = await world.service.getCompletionRoute(free.model, ORG);
      world.replies.push(fail({ status: 404 }));

      await expect(
        world.service.chatCompletionForRoute(free, ORG, quoted),
      ).rejects.toEqual({ status: 404 });

      expect(world.calls).toHaveLength(1);
    });
  });

  describe("an organization's dedicated instance", () => {
    const model = 'dedicated/org-model';
    const instanceAnswer = () =>
      vi.mocked(axios.post).mockResolvedValue({
        data: {
          choices: [
            {
              finish_reason: 'stop',
              message: { content: 'from the instance', role: 'assistant' },
            },
          ],
          usage: { completion_tokens: 3, prompt_tokens: 5 },
        },
      });
    const dedicated = () => {
      const world = createDispatcherWorld();
      world.addDedicatedModel(model);
      return world;
    };

    beforeEach(() => {
      vi.mocked(axios.post).mockReset();
    });

    it.each(METHODS)(
      'answers from the instance, never a hosted provider (%s)',
      async (_method, send) => {
        const world = dedicated();
        instanceAnswer();

        const response = await send(world, model, ORG);

        expect(response.choices[0]?.message.content).toBe('from the instance');
        expect(response.usage).toMatchObject({
          is_byok: false,
          total_tokens: 8,
        });
        expect(vi.mocked(axios.post).mock.calls[0]?.[0]).toBe(
          'https://llm.org.example.com/v1/chat/completions',
        );
        expect(world.calls).toEqual([]);
        expect(world.costs()).toMatchObject([{ provider: 'dedicated' }]);
      },
    );

    it('streams the instance answer as one token event', async () => {
      const world = dedicated();
      instanceAnswer();
      const tokens: string[] = [];

      await world.service.streamChatCompletionAggregated(
        ask(model),
        ORG,
        async (delta) => {
          tokens.push(delta);
        },
      );

      expect(tokens).toEqual(['from the instance']);
    });

    it('fails without a fallback when the instance is not running', async () => {
      const world = dedicated();
      world.instance.apiUrl = null;

      await expect(chat(world, model, ORG)).rejects.toThrow('not running');
      expect(world.calls).toEqual([]);
    });

    it('fails without a fallback when the instance call fails', async () => {
      const world = dedicated();
      vi.mocked(axios.post).mockRejectedValue(new Error('down'));

      await expect(chat(world, model, ORG)).rejects.toThrow('down');
      expect(world.calls).toEqual([]);
    });

    it('is refused a quote on a hosted route', async () => {
      const world = dedicated();

      await expect(
        world.service.getCompletionRoute(model, ORG),
      ).rejects.toThrow('route_unavailable');
    });
  });
});
