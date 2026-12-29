import { Readable } from 'node:stream';
import { MissingProviderKeyException } from '@api/helpers/exceptions/missing-provider-key/missing-provider-key.exception';
import { ProviderCreditReporter } from '@api/services/integrations/_shared/provider-credit-reporter';
import type {
  OpenRouterChatCompletionParams,
  OpenRouterChatCompletionResponse,
} from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { axiosResponse } from '@api-test/helpers/axios-response';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { Test, type TestingModule } from '@nestjs/testing';
import { of, throwError } from 'rxjs';
import type { Mocked } from 'vitest';
import { OpenRouterService } from './openrouter.service';

describe('OpenRouterService', () => {
  let service: OpenRouterService;
  const outage = new Set<string>();
  let configService: Mocked<ConfigService>;
  let loggerService: Mocked<LoggerService>;
  let httpService: Mocked<HttpService>;

  const defaultParams: OpenRouterChatCompletionParams = {
    messages: [{ content: 'Hello', role: 'user' }],
    model: 'anthropic/claude-sonnet-5',
    provider: { data_collection: 'deny', zdr: true },
  };

  const mockResponse: OpenRouterChatCompletionResponse = {
    choices: [
      {
        finish_reason: 'stop',
        message: { content: 'Hi there!', role: 'assistant' },
      },
    ],
    id: 'gen-123',
    model: 'anthropic/claude-sonnet-5',
    usage: { completion_tokens: 5, prompt_tokens: 10, total_tokens: 15 },
  };

  beforeEach(async () => {
    configService = {
      get: vi.fn().mockReturnValue('test-api-key'),
    } as unknown as Mocked<ConfigService>;

    outage.clear();
    loggerService = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    } as unknown as Mocked<LoggerService>;

    httpService = {
      get: vi
        .fn()
        .mockReturnValue(
          of(axiosResponse({ data: { model: mockResponse.model } })),
        ),
      post: vi.fn(),
    } as unknown as Mocked<HttpService>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OpenRouterService,
        {
          provide: ProviderCreditReporter,
          useValue: {
            refused: (provider: string) => outage.add(provider),
            recovered: (provider: string) => outage.delete(provider),
          },
        },
        { provide: ConfigService, useValue: configService },
        { provide: LoggerService, useValue: loggerService },
        { provide: HttpService, useValue: httpService },
      ],
    }).compile();

    service = module.get<OpenRouterService>(OpenRouterService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('only a platform refusal opens an outage and only a platform success closes it', async () => {
    const failure = { response: { status: 402 } };
    httpService.post.mockReturnValue(throwError(() => failure));
    await expect(
      service.chatCompletion(defaultParams, 'customer'),
    ).rejects.toBe(failure);
    expect(outage.size).toBe(0);
    await expect(service.chatCompletion(defaultParams)).rejects.toBe(failure);
    expect(outage.has('openrouter')).toBe(true);
    httpService.post.mockReturnValue(of(axiosResponse(mockResponse)));
    await service.chatCompletion(defaultParams, 'customer');
    expect(outage.has('openrouter')).toBe(true);
    await service.chatCompletion(defaultParams);
    expect(outage.size).toBe(0);
  });

  it.each([
    'Workspace monthly budget of $5.00 exceeded. $5.05 of $5.00 used.',
    'Key limit exceeded (monthly limit).',
  ])('reports a used-up spending limit on our own key: %s', async (message) => {
    const failure = {
      response: { data: { error: { code: 403, message } }, status: 403 },
    };
    httpService.post.mockReturnValue(throwError(() => failure));

    await expect(
      service.chatCompletion(defaultParams, 'customer'),
    ).rejects.toBe(failure);
    expect(outage.size).toBe(0);
    expect(loggerService.error).not.toHaveBeenCalled();

    await expect(service.chatCompletion(defaultParams)).rejects.toBe(failure);
    expect(outage.has('openrouter')).toBe(true);
    expect(loggerService.error).toHaveBeenCalledWith(
      expect.stringContaining('chatCompletion failed'),
      expect.objectContaining({ status: 403 }),
    );
  });

  it('keeps any other 403 a handled answer', async () => {
    const failure = {
      response: {
        data: { error: { code: 403, message: 'Model requires moderation.' } },
        status: 403,
      },
    };
    httpService.post.mockReturnValue(throwError(() => failure));

    await expect(service.chatCompletion(defaultParams)).rejects.toBe(failure);
    expect(outage.size).toBe(0);
    expect(loggerService.error).not.toHaveBeenCalled();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it.each(['chatCompletion', 'streamChatCompletionAggregated'] as const)(
    'passes Stop only to HTTP for %s',
    async (method) => {
      const { signal } = new AbortController();
      httpService.post.mockReturnValue(
        throwError(() => new Error('test transport')),
      );
      await expect(
        service[method]({ ...defaultParams, signal }),
      ).rejects.toThrow('test transport');
      const [, body, options] = httpService.post.mock.calls[0];
      expect(options?.signal).toBe(signal);
      expect(body).not.toHaveProperty('signal');
    },
  );

  describe('mediaCompletion', () => {
    it('sends actual media with enforced retention and schema policy and preserves provider usage', async () => {
      httpService.post.mockReturnValue(
        of(
          axiosResponse({
            id: 'media',
            model: 'served-version',
            status: 'completed',
            output: [
              {
                type: 'message',
                content: [{ type: 'output_text', text: '{"score":7}' }],
              },
            ],
            usage: {
              input_tokens: 50,
              output_tokens: 10,
              total_tokens: 60,
              cost: 0.001,
            },
          }),
        ),
      );
      const media = {
        type: 'input_audio' as const,
        input_audio: { data: 'YXVkaW8=', format: 'wav' },
      };
      const response = await service.mediaCompletion({
        model: 'google/test',
        instructions: 'Judge audio',
        prompt: 'brief',
        media,
        maxOutputTokens: 200,
        maxPrice: { completion: 2, prompt: 1 },
        format: { name: 'quality', strict: true, schema: { type: 'object' } },
      });
      expect(response.usage.total_tokens).toBe(60);
      expect(response.model).toBe('served-version');
      expect(httpService.post).toHaveBeenCalledWith(
        'https://openrouter.ai/api/v1/responses',
        expect.objectContaining({
          input: [
            {
              role: 'user',
              content: [{ type: 'input_text', text: 'brief' }, media],
            },
          ],
          provider: {
            data_collection: 'deny',
            zdr: true,
            require_parameters: true,
            max_price: { completion: 2, prompt: 1 },
          },
          max_output_tokens: 200,
          text: {
            format: {
              type: 'json_schema',
              name: 'quality',
              strict: true,
              schema: { type: 'object' },
            },
          },
        }),
        expect.anything(),
      );
    });
  });

  describe('chatCompletion', () => {
    it('returns response data from the API', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(mockResponse)));

      const result = await service.chatCompletion(defaultParams);

      expect(result).toEqual(mockResponse);
    });

    it('falls back to generation metadata for exact cost and actual model', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(mockResponse)));
      httpService.get.mockReturnValue(
        of(
          axiosResponse({
            data: {
              is_byok: false,
              model: 'openai/gpt-5.6-terra',
              total_cost: 0.0142,
            },
          }),
        ),
      );

      const result = await service.chatCompletion({
        ...defaultParams,
        model: 'openrouter/auto',
      });

      expect(httpService.get).toHaveBeenCalledWith(
        'https://openrouter.ai/api/v1/generation',
        expect.objectContaining({ params: { id: 'gen-123' } }),
      );
      expect(result).toMatchObject({
        model: 'openai/gpt-5.6-terra',
        usage: { cost: 0.0142, cost_source: 'generation' },
      });
    });

    it('uses OPENROUTER_API_KEY from config by default', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(mockResponse)));

      await service.chatCompletion(defaultParams);

      expect(configService.get).toHaveBeenCalledWith('OPENROUTER_API_KEY');
    });

    it('uses apiKeyOverride instead of config key when provided', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(mockResponse)));

      await service.chatCompletion(defaultParams, 'override-key');

      expect(configService.get).not.toHaveBeenCalled();
    });

    it('posts with stream: false forced on', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(mockResponse)));

      await service.chatCompletion(defaultParams);

      const body = httpService.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.stream).toBe(false);
    });

    describe('when the model thinks at medium effort by default', () => {
      const neon = 'google/gemini-4-neon';

      async function sentReasoning(
        params: OpenRouterChatCompletionParams,
      ): Promise<unknown> {
        httpService.post.mockReturnValueOnce(of(axiosResponse(mockResponse)));
        await service.chatCompletion(params);
        const body = httpService.post.mock.calls[0][1] as Record<
          string,
          unknown
        >;
        return body.reasoning;
      }

      it('asks for low effort so thinking leaves room in max_tokens', async () => {
        expect(
          await sentReasoning({
            ...defaultParams,
            max_tokens: 1000,
            model: neon,
          }),
        ).toEqual({ effort: 'low' });
      });

      it('keeps a reasoning preference the caller set', async () => {
        expect(
          await sentReasoning({
            ...defaultParams,
            model: neon,
            reasoning: { effort: 'high' },
          }),
        ).toEqual({ effort: 'high' });
      });

      it('leaves other models alone', async () => {
        expect(await sentReasoning(defaultParams)).toBeUndefined();
      });
    });

    describe('request parameters a model does not list', () => {
      async function sentBody(
        params: OpenRouterChatCompletionParams,
      ): Promise<Record<string, unknown>> {
        httpService.post.mockReturnValueOnce(of(axiosResponse(mockResponse)));
        await service.chatCompletion(params);
        return httpService.post.mock.calls[0][1] as Record<string, unknown>;
      }

      it.each([
        'anthropic/claude-sonnet-5.5',
        'anthropic/claude-haiku-5.5',
        'openai/gpt-6.1-terra',
        'openai/gpt-6-luna',
      ])('leaves temperature out for %s', async (model) => {
        const body = await sentBody({
          ...defaultParams,
          model,
          temperature: 0.7,
        });

        expect(body).not.toHaveProperty('temperature');
      });

      it.each([
        'google/gemini-4-neon',
        'x-ai/grok-4.7',
        'deepseek/deepseek-v4.1-flash-1017',
      ])('keeps temperature for %s', async (model) => {
        const body = await sentBody({
          ...defaultParams,
          model,
          temperature: 0.7,
        });

        expect(body.temperature).toBe(0.7);
      });

      it('requires listed parameters when the call sends a schema', async () => {
        const body = await sentBody({
          ...defaultParams,
          response_format: {
            json_schema: { name: 'verdict', schema: { type: 'object' } },
            type: 'json_schema',
          },
        });

        expect(body.provider).toMatchObject({ require_parameters: true });
      });

      it('does not narrow providers for a plain completion', async () => {
        const body = await sentBody(defaultParams);

        expect(body.provider).not.toHaveProperty('require_parameters');
      });
    });

    describe('when a caller turns reasoning off for a model that cannot', () => {
      async function sentReasoning(
        params: OpenRouterChatCompletionParams,
      ): Promise<unknown> {
        httpService.post.mockReturnValueOnce(of(axiosResponse(mockResponse)));
        await service.chatCompletion(params);
        expect(httpService.post).toHaveBeenCalledTimes(1);
        const body = httpService.post.mock.calls[0][1] as Record<
          string,
          unknown
        >;
        return body.reasoning;
      }

      it('sends Hydrogen at its default effort, with no reasoning field', async () => {
        expect(
          await sentReasoning({
            ...defaultParams,
            model: 'google/gemini-4-hydrogen',
            reasoning: { enabled: false },
          }),
        ).toBeUndefined();
      });

      it('sends Neon at low effort instead of the rejected flag', async () => {
        expect(
          await sentReasoning({
            ...defaultParams,
            model: 'google/gemini-4-neon',
            reasoning: { enabled: false },
          }),
        ).toEqual({ effort: 'low' });
      });

      it('keeps the flag for a model that can turn reasoning off', async () => {
        expect(
          await sentReasoning({
            ...defaultParams,
            model: 'x-ai/grok-4.7',
            reasoning: { enabled: false },
          }),
        ).toEqual({ enabled: false });
      });

      it('keeps an effort the caller chose on Hydrogen', async () => {
        expect(
          await sentReasoning({
            ...defaultParams,
            model: 'google/gemini-4-hydrogen',
            reasoning: { effort: 'high' },
          }),
        ).toEqual({ effort: 'high' });
      });
    });

    describe('when the model makes reasoning mandatory', () => {
      const reasoningMandatoryError = Object.assign(
        new Error('Request failed with status code 400'),
        {
          response: {
            data: {
              error: {
                code: 400,
                message:
                  'Reasoning is mandatory for this endpoint and cannot be disabled.',
              },
            },
            status: 400,
          },
        },
      );

      it('retries once at minimal effort instead of failing', async () => {
        httpService.post
          .mockReturnValueOnce(throwError(() => reasoningMandatoryError))
          .mockReturnValueOnce(of(axiosResponse(mockResponse)));

        const result = await service.chatCompletion({
          ...defaultParams,
          reasoning: { enabled: false },
        });

        expect(result).toEqual(mockResponse);
        expect(httpService.post).toHaveBeenCalledTimes(2);
        const retryBody = httpService.post.mock.calls[1][1] as Record<
          string,
          unknown
        >;
        expect(retryBody.reasoning).toEqual({ effort: 'minimal' });
      });

      it('does not retry when the caller never disabled reasoning', async () => {
        httpService.post.mockReturnValue(
          throwError(() => reasoningMandatoryError),
        );

        await expect(service.chatCompletion(defaultParams)).rejects.toBe(
          reasoningMandatoryError,
        );
        expect(httpService.post).toHaveBeenCalledTimes(1);
      });

      it('does not retry unrelated 400 errors', async () => {
        const otherError = Object.assign(new Error('bad request'), {
          response: {
            data: { error: { code: 400, message: 'Invalid model' } },
            status: 400,
          },
        });
        httpService.post.mockReturnValue(throwError(() => otherError));

        await expect(
          service.chatCompletion({
            ...defaultParams,
            reasoning: { enabled: false },
          }),
        ).rejects.toBe(otherError);
        expect(httpService.post).toHaveBeenCalledTimes(1);
      });
    });

    it('posts OpenRouter zdr and deny data_collection on first-party requests', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(mockResponse)));

      await service.chatCompletion(defaultParams);

      const body = httpService.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.provider).toEqual({
        data_collection: 'deny',
        zdr: true,
      });
    });

    it('keeps zdr and deny data_collection when a BYOK key is supplied', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(mockResponse)));

      await service.chatCompletion(defaultParams, 'override-key');

      const body = httpService.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.provider).toEqual({
        data_collection: 'deny',
        zdr: true,
      });
    });

    it('overwrites weaker caller provider prefs with the first-party policy', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(mockResponse)));
      const params: OpenRouterChatCompletionParams = {
        ...defaultParams,
        provider: { data_collection: 'allow', zdr: false },
      };

      await service.chatCompletion(params);

      const body = httpService.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.provider).toEqual({
        data_collection: 'deny',
        zdr: true,
      });
    });

    it('includes correct Authorization header', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(mockResponse)));

      await service.chatCompletion(defaultParams);

      const headers = (
        httpService.post.mock.calls[0][2] as { headers: Record<string, string> }
      ).headers;
      expect(headers.Authorization).toBe('Bearer test-api-key');
    });

    it('throws a missing-provider-key error when OPENROUTER_API_KEY is not configured', async () => {
      configService.get.mockReturnValue(undefined as unknown as string);

      await expect(service.chatCompletion(defaultParams)).rejects.toThrow(
        'Missing provider key: OPENROUTER_API_KEY',
      );
    });

    it('fails fast with a 503 that names the variable before any request', () => {
      configService.get.mockReturnValue(undefined as unknown as string);

      expect(() => service.assertApiKeyAvailable()).toThrow(
        MissingProviderKeyException,
      );
      expect(httpService.post).not.toHaveBeenCalled();
    });

    it('accepts an organization key when the server key is absent', () => {
      configService.get.mockReturnValue(undefined as unknown as string);

      expect(() => service.assertApiKeyAvailable('org-key')).not.toThrow();
    });

    it('logs and rethrows error on HTTP failure', async () => {
      const err = Object.assign(new Error('502 Bad Gateway'), {
        response: {
          data: 'upstream error',
          status: 502,
          statusText: 'Bad Gateway',
        },
      });
      httpService.post.mockReturnValue(throwError(() => err));

      await expect(service.chatCompletion(defaultParams)).rejects.toThrow(
        '502 Bad Gateway',
      );
      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('chatCompletion failed'),
        expect.objectContaining({ status: 502 }),
      );
    });

    it('warns, not errors, when the provider refuses a call as a client error', async () => {
      const err = Object.assign(new Error('400 Bad Request'), {
        response: {
          data: {
            error: {
              code: 400,
              message: 'Request contains an invalid argument.',
            },
          },
          status: 400,
          statusText: 'Bad Request',
        },
      });
      httpService.post.mockReturnValue(throwError(() => err));

      await expect(service.chatCompletion(defaultParams)).rejects.toThrow(
        '400 Bad Request',
      );
      expect(loggerService.error).not.toHaveBeenCalled();
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('chatCompletion failed'),
        expect.objectContaining({ status: 400 }),
      );
    });

    it('does not retry after an upstream rate limit', async () => {
      const rateLimitError = Object.assign(new Error('Provider rate limited'), {
        response: { status: 429, statusText: 'Too Many Requests' },
      });
      httpService.post.mockReturnValue(throwError(() => rateLimitError));

      await expect(service.chatCompletion(defaultParams)).rejects.toMatchObject(
        {
          response: { status: 429 },
        },
      );
      expect(httpService.post).toHaveBeenCalledTimes(1);
    });

    it('does not retry a route-unavailable 404', async () => {
      const unavailableRouteError = Object.assign(
        new Error('Request failed with status code 404'),
        {
          response: {
            data: {
              error: {
                code: 404,
                message:
                  'No endpoints found matching your data policy (Zero data retention).',
              },
            },
            status: 404,
            statusText: 'Not Found',
          },
        },
      );
      httpService.post.mockReturnValue(throwError(() => unavailableRouteError));

      await expect(service.chatCompletion(defaultParams)).rejects.toMatchObject(
        { response: { status: 404 } },
      );
      expect(httpService.post).toHaveBeenCalledTimes(1);
    });

    it('spreads original params into request body', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(mockResponse)));
      const params: OpenRouterChatCompletionParams = {
        ...defaultParams,
        max_tokens: 200,
        model: 'x-ai/grok-4.7',
        temperature: 0.7,
      };

      await service.chatCompletion(params);

      const body = httpService.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.temperature).toBe(0.7);
      expect(body.max_tokens).toBe(200);
    });

    it('passes plugins through unchanged', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(mockResponse)));
      const params: OpenRouterChatCompletionParams = {
        ...defaultParams,
        plugins: [{ id: 'web' }],
      };

      await service.chatCompletion(params);

      const body = httpService.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.plugins).toEqual([{ id: 'web' }]);
    });
  });

  describe('prompt caching', () => {
    const cacheControl = { type: 'ephemeral' };
    const toolRound: OpenRouterChatCompletionParams = {
      ...defaultParams,
      messages: [
        { content: 'System prompt', role: 'system' },
        { content: 'Hello', role: 'user' },
      ],
      tools: [
        {
          function: {
            description: 'Look something up',
            name: 'lookup',
            parameters: { type: 'object' },
          },
          type: 'function',
        },
      ],
    };
    const cachedUsage = {
      completion_tokens: 5,
      cost: 0.001,
      prompt_tokens: 9_000,
      prompt_tokens_details: {
        cache_write_tokens: 500,
        cached_tokens: 8_000,
      },
      total_tokens: 9_005,
    };
    const sentBody = () =>
      httpService.post.mock.calls[0]?.[1] as OpenRouterChatCompletionParams;

    it('sends cache breakpoints for an Anthropic tool round', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(mockResponse)));

      await service.chatCompletion(toolRound);

      expect(sentBody().tools?.[0]).toEqual(
        expect.objectContaining({ cache_control: cacheControl }),
      );
      expect(sentBody().messages).toEqual([
        {
          content: [
            {
              cache_control: cacheControl,
              text: 'System prompt',
              type: 'text',
            },
          ],
          role: 'system',
        },
        {
          content: [
            { cache_control: cacheControl, text: 'Hello', type: 'text' },
          ],
          role: 'user',
        },
      ]);
    });

    it('sends a non-Anthropic tool round as it received it', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(mockResponse)));

      await service.chatCompletion({
        ...toolRound,
        model: 'deepseek/deepseek-v4.1-flash',
      });

      expect(sentBody().messages).toEqual(toolRound.messages);
      expect(sentBody().tools).toEqual(toolRound.tools);
    });

    it('returns the cached and reasoning token details of a streamed round', async () => {
      const detailedUsage = {
        ...cachedUsage,
        completion_tokens_details: { reasoning_tokens: 3 },
      };
      httpService.post.mockReturnValue(
        of(
          axiosResponse(
            Readable.from([
              `data: ${JSON.stringify({ choices: [], id: 'gen-1', usage: detailedUsage })}\n\n`,
              'data: [DONE]\n\n',
            ]),
          ),
        ),
      );

      const result = await service.streamChatCompletionAggregated(toolRound);

      expect(result.usage.prompt_tokens_details).toEqual(
        detailedUsage.prompt_tokens_details,
      );
      expect(result.usage.completion_tokens_details).toEqual(
        detailedUsage.completion_tokens_details,
      );
      const body = httpService.post.mock.calls[0]?.[1] as Record<
        string,
        unknown
      >;
      expect(body.usage).toEqual({ include: true });
    });
  });

  describe('embeddings', () => {
    const embeddingResponse = {
      data: [{ embedding: [0.1, 0.2, 0.3], index: 0 }],
      model: 'baai/bge-large-en-v1.5',
      usage: { prompt_tokens: 3, total_tokens: 3 },
    };

    it('posts to the OpenRouter embeddings endpoint and returns the raw response', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(embeddingResponse)));

      const result = await service.embeddings({
        input: 'hello world',
        model: 'baai/bge-large-en-v1.5',
      });

      expect(result).toEqual(embeddingResponse);
      expect(httpService.post).toHaveBeenCalledWith(
        'https://openrouter.ai/api/v1/embeddings',
        expect.objectContaining({
          input: 'hello world',
          model: 'baai/bge-large-en-v1.5',
          provider: { data_collection: 'deny', zdr: true },
        }),
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer test-api-key',
          }),
        }),
      );
    });

    it('sends the first-party ZDR/no-retention policy on every request', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(embeddingResponse)));

      await service.embeddings({
        input: 'hello',
        model: 'baai/bge-large-en-v1.5',
      });

      const body = httpService.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.provider).toEqual({ data_collection: 'deny', zdr: true });
    });

    it('uses apiKeyOverride instead of config key when provided', async () => {
      httpService.post.mockReturnValue(of(axiosResponse(embeddingResponse)));

      await service.embeddings(
        { input: 'hello', model: 'baai/bge-large-en-v1.5' },
        'override-key',
      );

      expect(configService.get).not.toHaveBeenCalled();
    });

    it('logs and rethrows on failure', async () => {
      const error = new Error('boom');
      httpService.post.mockReturnValue(throwError(() => error));

      await expect(
        service.embeddings({ input: 'hello', model: 'baai/bge-large-en-v1.5' }),
      ).rejects.toThrow('boom');
      expect(loggerService.error).toHaveBeenCalledWith(
        'OpenRouterService.embeddings failed',
        expect.any(Object),
      );
    });

    it('logs a warning instead of an error when OpenRouter rejects embeddings with HTTP 400', async () => {
      const error = { response: { status: 400 }, message: 'Bad Request' };
      httpService.post.mockReturnValue(throwError(() => error));

      await expect(
        service.embeddings({ input: 'hello', model: 'baai/bge-large-en-v1.5' }),
      ).rejects.toBe(error);
      expect(loggerService.warn).toHaveBeenCalledWith(
        'OpenRouterService.embeddings rejected',
        { status: 400 },
      );
      expect(loggerService.error).not.toHaveBeenCalled();
    });
  });

  describe('streamChatCompletion', () => {
    it('parses SSE tokens into a text ReadableStream', async () => {
      const fakeStream = Readable.from([
        'data: {"id":"gen-1","choices":[{"delta":{"content":"Hello"}}]}\n\n',
        'data: {"id":"gen-1","choices":[{"delta":{"content":" world"}}]}\n\n',
        'data: [DONE]\n\n',
      ]);
      httpService.post.mockReturnValue(of(axiosResponse(fakeStream)));

      const result = await service.streamChatCompletion(defaultParams);
      const reader = result.getReader();
      let output = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        output += value;
      }

      expect(output).toBe('Hello world');
    });

    it('posts with stream: true and usage accounting enabled', async () => {
      httpService.post.mockReturnValue(of(axiosResponse({})));

      await service.streamChatCompletion(defaultParams);

      const body = httpService.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.stream).toBe(true);
      expect(body.usage).toEqual({ include: true });
    });

    it('posts OpenRouter zdr and deny data_collection on stream requests', async () => {
      httpService.post.mockReturnValue(of(axiosResponse({})));

      await service.streamChatCompletion(defaultParams);

      const body = httpService.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.provider).toEqual({
        data_collection: 'deny',
        zdr: true,
      });
    });

    it('keeps zdr and deny data_collection on BYOK stream requests', async () => {
      httpService.post.mockReturnValue(of(axiosResponse({})));

      await service.streamChatCompletion(defaultParams, 'stream-key');

      const body = httpService.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.provider).toEqual({
        data_collection: 'deny',
        zdr: true,
      });
    });

    it('uses responseType: stream in request config', async () => {
      httpService.post.mockReturnValue(of(axiosResponse({})));

      await service.streamChatCompletion(defaultParams);

      const config = httpService.post.mock.calls[0][2] as Record<
        string,
        unknown
      >;
      expect(config.responseType).toBe('stream');
    });

    it('uses apiKeyOverride when provided for streaming', async () => {
      httpService.post.mockReturnValue(of(axiosResponse({})));

      await service.streamChatCompletion(defaultParams, 'stream-key');

      const headers = (
        httpService.post.mock.calls[0][2] as { headers: Record<string, string> }
      ).headers;
      expect(headers.Authorization).toBe('Bearer stream-key');
    });

    it('throws when api key is missing for streaming', async () => {
      configService.get.mockReturnValue(undefined as unknown as string);

      await expect(service.streamChatCompletion(defaultParams)).rejects.toThrow(
        'Missing provider key: OPENROUTER_API_KEY',
      );
    });

    it('logs and rethrows on streaming HTTP failure', async () => {
      const err = new Error('Network timeout');
      httpService.post.mockReturnValue(throwError(() => err));

      await expect(service.streamChatCompletion(defaultParams)).rejects.toThrow(
        'Network timeout',
      );
      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('streamChatCompletion failed'),
        expect.any(Object),
      );
    });
  });

  describe('streamChatCompletionAggregated', () => {
    it('keeps a refusal observed after stream acceptance', async () => {
      httpService.post.mockReturnValue(
        of(
          axiosResponse(
            Readable.from([
              'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
              'data: [DONE]\n\n',
            ]),
          ),
        ),
      );
      await service.streamChatCompletionAggregated(
        defaultParams,
        undefined,
        async () => {
          outage.add('openrouter');
        },
      );
      expect(outage.has('openrouter')).toBe(true);
      outage.clear();
    });

    it('emits text deltas and aggregates content, id and usage', async () => {
      const fakeStream = Readable.from([
        'data: {"id":"gen-9","choices":[{"delta":{"content":"Hello"}}]}\n\n',
        'data: {"id":"gen-9","choices":[{"delta":{"content":" world"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}\n\n',
        'data: [DONE]\n\n',
      ]);
      httpService.post.mockReturnValue(of(axiosResponse(fakeStream)));

      const tokens: string[] = [];
      const result = await service.streamChatCompletionAggregated(
        defaultParams,
        undefined,
        async (delta: string) => {
          tokens.push(delta);
        },
      );

      expect(tokens).toEqual(['Hello', ' world']);
      expect(result.choices[0]?.message.content).toBe('Hello world');
      expect(result.choices[0]?.finish_reason).toBe('stop');
      expect(result.id).toBe('gen-9');
      expect(result.usage.total_tokens).toBe(5);
    });

    it('requests usage inclusion and forces stream: true', async () => {
      httpService.post.mockReturnValue(
        of(axiosResponse(Readable.from(['data: [DONE]\n\n']))),
      );

      await service.streamChatCompletionAggregated(defaultParams);

      const body = httpService.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.stream).toBe(true);
      expect(body.usage).toEqual({ include: true });
    });

    it('posts OpenRouter zdr and deny data_collection on aggregated stream requests', async () => {
      httpService.post.mockReturnValue(
        of(axiosResponse(Readable.from(['data: [DONE]\n\n']))),
      );

      await service.streamChatCompletionAggregated(defaultParams);

      const body = httpService.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.provider).toEqual({
        data_collection: 'deny',
        zdr: true,
      });
    });

    it('keeps zdr and deny data_collection on BYOK aggregated stream requests', async () => {
      httpService.post.mockReturnValue(
        of(axiosResponse(Readable.from(['data: [DONE]\n\n']))),
      );

      await service.streamChatCompletionAggregated(
        defaultParams,
        'aggregated-key',
      );

      const body = httpService.post.mock.calls[0][1] as Record<string, unknown>;
      expect(body.provider).toEqual({
        data_collection: 'deny',
        zdr: true,
      });
    });

    it('accumulates tool-call fragments split across SSE chunks', async () => {
      const fakeStream = Readable.from([
        'data: {"id":"gen-1","choices":[{"delta":{"tool_calls":[{"index":0,"id":"call-1","function":{"name":"search","arguments":""}}]}}]}\n\n',
        'data: {"id":"gen-1","choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"q\\":\\"we"}}]}}]}\n\n',
        'data: {"id":"gen-1","choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"ather\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
        'data: [DONE]\n\n',
      ]);
      httpService.post.mockReturnValue(of(axiosResponse(fakeStream)));

      const result =
        await service.streamChatCompletionAggregated(defaultParams);

      const toolCalls = result.choices[0]?.message.tool_calls;
      expect(toolCalls).toHaveLength(1);
      expect(toolCalls?.[0]).toEqual({
        function: { arguments: '{"q":"weather"}', name: 'search' },
        id: 'call-1',
        type: 'function',
      });
      expect(result.choices[0]?.finish_reason).toBe('tool_calls');
    });

    it('logs and rethrows on streaming HTTP failure', async () => {
      httpService.post.mockReturnValue(
        throwError(() => new Error('Network timeout')),
      );

      await expect(
        service.streamChatCompletionAggregated(defaultParams),
      ).rejects.toThrow('Network timeout');
      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('streamChatCompletionAggregated failed'),
        expect.any(Object),
      );
    });

    it('does not retry an SSE-level error after forwarding a token', async () => {
      const partialStream = Readable.from([
        'data: {"id":"gen-partial","choices":[{"delta":{"content":"Partial"},"finish_reason":null}]}\n\n',
        'data: {"error":{"code":429,"message":"Provider rate limited"}}\n\n',
      ]);
      httpService.post.mockReturnValue(of(axiosResponse(partialStream)));
      const tokens: string[] = [];

      await expect(
        service.streamChatCompletionAggregated(
          defaultParams,
          undefined,
          async (token) => {
            tokens.push(token);
          },
        ),
      ).rejects.toMatchObject({ response: { status: 429 } });

      expect(tokens).toEqual(['Partial']);
      expect(httpService.post).toHaveBeenCalledTimes(1);
    });
  });

  describe('inline usage and bounded generation metadata fallback', () => {
    it('requests usage inline on chatCompletion and avoids extra /generation GET when cost is returned', async () => {
      httpService.post.mockReturnValue(
        of(
          axiosResponse({
            choices: [
              {
                finish_reason: 'stop',
                message: { content: 'hi', role: 'assistant' },
              },
            ],
            id: 'gen-inline-1',
            model: 'openai/gpt-4o-mini',
            usage: {
              completion_tokens: 4,
              cost: 0.0012,
              prompt_tokens: 10,
              total_tokens: 14,
            },
          }),
        ),
      );

      const response = await service.chatCompletion(defaultParams);

      const payload = httpService.post.mock.calls[0][1] as Record<
        string,
        unknown
      >;
      expect(payload.usage).toEqual({ include: true });
      expect(response.usage?.cost).toBe(0.0012);
      expect(httpService.get).not.toHaveBeenCalled();
    });

    it('passes a bounded 3000ms timeout to the /api/v1/generation fallback when cost is absent', async () => {
      httpService.post.mockReturnValue(
        of(
          axiosResponse({
            choices: [
              {
                finish_reason: 'stop',
                message: { content: 'hi', role: 'assistant' },
              },
            ],
            id: 'gen-fallback-1',
            model: 'openai/gpt-4o-mini',
            usage: {
              completion_tokens: 4,
              prompt_tokens: 10,
              total_tokens: 14,
            },
          }),
        ),
      );
      httpService.get.mockReturnValue(
        of(axiosResponse({ data: { total_cost: 0.0034 } })),
      );

      const response = await service.chatCompletion(defaultParams);

      expect(response.usage?.cost).toBe(0.0034);
      expect(httpService.get).toHaveBeenCalledWith(
        'https://openrouter.ai/api/v1/generation',
        expect.objectContaining({
          params: { id: 'gen-fallback-1' },
          timeout: 3000,
        }),
      );
    });
  });
});
