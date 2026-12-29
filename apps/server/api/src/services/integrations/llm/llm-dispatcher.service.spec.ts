import { BrandPolicyJudgeService } from '@api/services/brand-publish-policy/brand-policy-judge.service';
import { ByokService } from '@api/services/byok/byok.service';
import { AnthropicService } from '@api/services/integrations/anthropic/services/anthropic.service';
import { OpenAiLlmService } from '@api/services/integrations/openai-llm/services/openai-llm.service';
import { OpenAiOAuthService } from '@api/services/integrations/openai-llm/services/openai-oauth.service';
import type {
  OpenRouterChatCompletionParams,
  OpenRouterChatCompletionResponse,
} from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import { ByokProvider } from '@genfeedai/contracts';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, type TestingModule } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { DedicatedTextRouteService } from './dedicated-text-route.service';
import { LlmCompletionTelemetryService } from './llm-completion-telemetry.service';
import { LlmDispatcherService } from './llm-dispatcher.service';
import { LlmStructuredOutputError } from './llm-structured-output.error';

describe('LlmDispatcherService', () => {
  let service: LlmDispatcherService;
  let anthropicService: {
    chatCompletion: ReturnType<typeof vi.fn>;
    streamChatCompletionAggregated: ReturnType<typeof vi.fn>;
  };
  let openAiLlmService: {
    chatCompletion: ReturnType<typeof vi.fn>;
    streamChatCompletionAggregated: ReturnType<typeof vi.fn>;
  };
  let openAiOAuthService: { refreshAccessToken: ReturnType<typeof vi.fn> };
  let openRouterService: {
    chatCompletion: ReturnType<typeof vi.fn>;
    streamChatCompletionAggregated: ReturnType<typeof vi.fn>;
  };
  let byokService: {
    resolveApiKey: ReturnType<typeof vi.fn>;
    lookupApiKey: ReturnType<typeof vi.fn>;
    updateOAuthTokens: ReturnType<typeof vi.fn>;
  };
  let llmCompletionTelemetryService: {
    beginWorkflowOperation: ReturnType<typeof vi.fn>;
    recordInterrupted: ReturnType<typeof vi.fn>;
    recordCompletion: ReturnType<typeof vi.fn>;
  };
  let configService: { get: ReturnType<typeof vi.fn> };
  let dedicatedTextRoute: {
    chatCompletion: ReturnType<typeof vi.fn>;
    isDedicatedModel: ReturnType<typeof vi.fn>;
    resolve: ReturnType<typeof vi.fn>;
  };
  let loggerService: MockLogger;

  const orgId = 'test-object-id';

  const mockResponse: OpenRouterChatCompletionResponse = {
    choices: [
      {
        finish_reason: 'stop',
        message: { content: 'Hello!', role: 'assistant' },
      },
    ],
    id: 'gen-123',
    model: 'test-model',
    usage: { completion_tokens: 5, prompt_tokens: 10, total_tokens: 15 },
  };

  const makeParams = (model: string): OpenRouterChatCompletionParams => ({
    messages: [{ content: 'Hello', role: 'user' }],
    model,
  });

  beforeEach(async () => {
    anthropicService = {
      chatCompletion: vi.fn().mockResolvedValue(mockResponse),
      streamChatCompletionAggregated: vi.fn().mockResolvedValue(mockResponse),
    };
    openAiLlmService = {
      chatCompletion: vi.fn().mockResolvedValue(mockResponse),
      streamChatCompletionAggregated: vi.fn().mockResolvedValue(mockResponse),
    };
    openAiOAuthService = {
      refreshAccessToken: vi.fn(),
    };
    openRouterService = {
      chatCompletion: vi.fn().mockResolvedValue(mockResponse),
      streamChatCompletionAggregated: vi.fn().mockResolvedValue(mockResponse),
    };
    byokService = {
      resolveApiKey: vi.fn().mockResolvedValue(null),
      lookupApiKey: vi.fn().mockResolvedValue(undefined),
      updateOAuthTokens: vi.fn(),
    };
    llmCompletionTelemetryService = {
      beginWorkflowOperation: vi.fn().mockResolvedValue(undefined),
      recordInterrupted: vi.fn().mockResolvedValue(undefined),
      recordCompletion: vi.fn().mockResolvedValue(undefined),
    };
    // Platform keys present by default so openai/* and anthropic/* prefer
    // native clients. Tests that assert OpenRouter fallback clear these.
    dedicatedTextRoute = {
      chatCompletion: vi.fn(),
      isDedicatedModel: vi.fn().mockResolvedValue(false),
      resolve: vi.fn().mockResolvedValue(null),
    };
    configService = {
      get: vi.fn((key: string) => {
        if (key === 'ANTHROPIC_API_KEY') {
          return 'sk-ant-test';
        }
        if (key === 'OPENAI_API_KEY') {
          return 'sk-oai-test';
        }
        if (key === 'OPENROUTER_API_KEY') {
          return 'sk-or-test';
        }
        return '';
      }),
    };
    loggerService = createMockLogger();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LlmDispatcherService,
        { provide: AnthropicService, useValue: anthropicService },
        { provide: OpenAiLlmService, useValue: openAiLlmService },
        { provide: OpenAiOAuthService, useValue: openAiOAuthService },
        { provide: OpenRouterService, useValue: openRouterService },
        { provide: ByokService, useValue: byokService },
        {
          provide: LlmCompletionTelemetryService,
          useValue: llmCompletionTelemetryService,
        },
        { provide: ConfigService, useValue: configService },
        { provide: LoggerService, useValue: loggerService },
        { provide: DedicatedTextRouteService, useValue: dedicatedTextRoute },
      ],
    }).compile();

    service = module.get<LlmDispatcherService>(LlmDispatcherService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('settles only the recovered policy check and reuses its cached verdict', async () => {
    const settlements: Parameters<
      LlmCompletionTelemetryService['recordCompletion']
    >[0][] = [];
    llmCompletionTelemetryService.recordCompletion.mockImplementation(
      async (event) => {
        settlements.push(event);
      },
    );
    openRouterService.chatCompletion
      .mockRejectedValueOnce({
        response: {
          status: 404,
          data: {
            error: {
              message:
                'No endpoints found matching your data policy (Zero data retention).',
            },
          },
        },
      })
      .mockResolvedValue({
        ...mockResponse,
        model: LLM_DEFAULTS.volumeAgent,
        choices: [
          {
            finish_reason: 'stop',
            message: { role: 'assistant', content: '{"findings":[]}' },
          },
        ],
        usage: {
          prompt_tokens: 10,
          completion_tokens: 5,
          total_tokens: 15,
          cost: 0.0001,
        },
      });
    const judge = new BrandPolicyJudgeService(service, loggerService);
    const request = {
      brandId: 'brand-1',
      organizationId: orgId,
      text: 'Launch note',
      bannedClaims: [],
      bannedTopics: ['Politics'],
      guardrails: [],
      isModerationRequired: false,
    };

    await expect(judge.judge(request)).resolves.toEqual([
      { rule: 'policy_judge_unavailable', detail: expect.any(String) },
    ]);
    expect(settlements).toEqual([]);
    await expect(judge.judge(request)).resolves.toEqual([]);
    await expect(judge.judge(request)).resolves.toEqual([]);
    expect(settlements).toEqual([
      expect.objectContaining({
        model: LLM_DEFAULTS.volumeAgent,
        vendorCostMicros: 100,
        promptTokens: 10,
        completionTokens: 5,
      }),
    ]);
  });

  describe('chatCompletion — provider routing', () => {
    it('should route anthropic/ models to AnthropicService', async () => {
      const result = await service.chatCompletion(
        makeParams('anthropic/claude-sonnet-5'),
      );

      expect(anthropicService.chatCompletion).toHaveBeenCalled();
      expect(result).toEqual({
        ...mockResponse,
        usage: { ...mockResponse.usage, is_byok: false },
      });
    });

    it('should route openai/ models to OpenAiLlmService when OPENAI_API_KEY is set', async () => {
      await service.chatCompletion(makeParams('openai/gpt-5.6-terra'));

      expect(openAiLlmService.chatCompletion).toHaveBeenCalled();
      expect(openRouterService.chatCompletion).not.toHaveBeenCalled();
    });

    it('should route openai/ models via OpenRouter when OPENAI_API_KEY is missing', async () => {
      configService.get.mockImplementation((key: string) =>
        key === 'OPENROUTER_API_KEY' ? 'sk-or-test' : '',
      );

      await service.chatCompletion(makeParams('openai/gpt-5.6-terra'));

      expect(openRouterService.chatCompletion).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'openai/gpt-5.6-terra' }),
        undefined,
      );
      expect(openAiLlmService.chatCompletion).not.toHaveBeenCalled();
      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('No openai key — routing'),
      );
    });

    it('should route deepseek/ models to OpenRouterService', async () => {
      await service.chatCompletion(
        makeParams('deepseek/deepseek-v4.1-flash-1017'),
      );

      expect(openRouterService.chatCompletion).toHaveBeenCalled();
    });

    it('should route google/ models to OpenRouterService', async () => {
      await service.chatCompletion(makeParams('google/gemini-2.5-pro'));

      expect(openRouterService.chatCompletion).toHaveBeenCalled();
    });

    it('should route x-ai/ models to OpenRouterService', async () => {
      await service.chatCompletion(makeParams('x-ai/grok-3'));

      expect(openRouterService.chatCompletion).toHaveBeenCalled();
    });

    it.each(['chatCompletion', 'streamChatCompletionAggregated'] as const)(
      'does not start a paid fallback when Stop races a %s routing error',
      async (method) => {
        const controller = new AbortController();
        const unavailable = { response: { status: 404 } };
        openRouterService[method].mockImplementationOnce(async () => {
          controller.abort();
          throw unavailable;
        });
        await expect(
          service[method](
            { ...makeParams('openrouter/free'), signal: controller.signal },
            orgId,
          ),
        ).rejects.toBe(unavailable);
        expect(
          llmCompletionTelemetryService.recordInterrupted.mock.calls[0]?.[0],
        ).toMatchObject({
          organizationId: orgId,
          model: 'openrouter/free',
          provider: 'openrouter',
        });
        expect(
          llmCompletionTelemetryService.recordCompletion,
        ).not.toHaveBeenCalled();
      },
    );

    it('opens no provider receipt when Stop arrives before dispatch', async () => {
      const stopped = new Error('Stopped');
      await expect(
        service.chatCompletion(
          { ...makeParams('x-ai/grok-3'), signal: AbortSignal.abort(stopped) },
          orgId,
        ),
      ).rejects.toBe(stopped);
      expect(
        llmCompletionTelemetryService.beginWorkflowOperation,
      ).not.toHaveBeenCalled();
      expect(
        llmCompletionTelemetryService.recordInterrupted,
      ).not.toHaveBeenCalled();
    });

    it('keeps provider cost when a reply arrives after Stop', async () => {
      const controller = new AbortController();
      openRouterService.chatCompletion.mockImplementationOnce(async () => {
        controller.abort();
        return {
          ...mockResponse,
          usage: { ...mockResponse.usage, cost: 0.012345 },
        };
      });
      await service.chatCompletion(
        { ...makeParams('x-ai/grok-3'), signal: controller.signal },
        orgId,
        { runId: 'stopped' },
      );
      expect(
        llmCompletionTelemetryService.recordCompletion.mock.calls[0]?.[0],
      ).toMatchObject({ runId: 'stopped', vendorCostMicros: 12345 });
      expect(
        llmCompletionTelemetryService.recordInterrupted,
      ).not.toHaveBeenCalled();
    });

    it('falls back from the experimental Free router to DeepSeek on capability failure', async () => {
      openRouterService.chatCompletion
        .mockRejectedValueOnce({ response: { status: 404 } })
        .mockResolvedValueOnce({
          ...mockResponse,
          model: 'deepseek/deepseek-v4.1-flash-1017',
          usage: { ...mockResponse.usage, cost: 0.001 },
        });

      const result = await service.chatCompletion(
        makeParams('openrouter/free'),
        orgId,
      );

      expect(openRouterService.chatCompletion).toHaveBeenLastCalledWith(
        expect.objectContaining({ model: 'deepseek/deepseek-v4.1-flash-1017' }),
        undefined,
      );
      expect(result.model).toBe('deepseek/deepseek-v4.1-flash-1017');
    });
  });

  describe('chatCompletion — retired local/ ids', () => {
    it('sends a local/ id to the router, never to a self-hosted endpoint', async () => {
      configService.get.mockImplementation((key: string) =>
        key === 'OPENROUTER_API_KEY' ? 'sk-or-test' : '',
      );

      await service.chatCompletion(makeParams('local/my-model'));

      expect(openRouterService.chatCompletion).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'local/my-model' }),
        undefined,
      );
      expect(openAiLlmService.chatCompletion).not.toHaveBeenCalled();
    });
  });

  describe('chatCompletion — BYOK key resolution', () => {
    it('should resolve BYOK key when organizationId is provided', async () => {
      byokService.resolveApiKey.mockResolvedValue({ apiKey: 'byok-key' });

      await service.chatCompletion(
        makeParams('anthropic/claude-sonnet-5'),
        orgId,
      );

      expect(byokService.resolveApiKey).toHaveBeenCalledWith(
        orgId,
        ByokProvider.ANTHROPIC,
      );
      expect(anthropicService.chatCompletion).toHaveBeenCalledWith(
        expect.any(Object),
        'byok-key',
      );
    });

    it('uses the platform key for a call Genfeed pays for, even with an own key', async () => {
      byokService.resolveApiKey.mockResolvedValue({ apiKey: 'byok-key' });

      await service.chatCompletion(
        makeParams('anthropic/claude-sonnet-5'),
        orgId,
        { isPlatformPaid: true },
      );

      expect(anthropicService.chatCompletion).toHaveBeenCalledWith(
        expect.any(Object),
        undefined,
      );
    });

    it('should resolve OpenAI BYOK provider for openai/ models', async () => {
      byokService.resolveApiKey.mockResolvedValue({ apiKey: 'oai-key' });

      await service.chatCompletion(makeParams('openai/gpt-5.6-terra'), orgId);

      expect(byokService.resolveApiKey).toHaveBeenCalledWith(
        orgId,
        ByokProvider.OPENAI,
      );
    });

    it('should resolve OpenRouter BYOK provider for other models', async () => {
      byokService.resolveApiKey.mockResolvedValue({ apiKey: 'or-key' });

      await service.chatCompletion(
        makeParams('deepseek/deepseek-v4.1-flash-1017'),
        orgId,
      );

      expect(byokService.resolveApiKey).toHaveBeenCalledWith(
        orgId,
        ByokProvider.OPENROUTER,
      );
    });

    it('should not resolve BYOK when no organizationId', async () => {
      await service.chatCompletion(makeParams('anthropic/claude-sonnet-5'));

      expect(byokService.resolveApiKey).not.toHaveBeenCalled();
    });

    it('should pass undefined apiKeyOverride when BYOK returns null but platform key exists', async () => {
      byokService.resolveApiKey.mockResolvedValue(null);

      await service.chatCompletion(
        makeParams('anthropic/claude-sonnet-5'),
        orgId,
      );

      expect(anthropicService.chatCompletion).toHaveBeenCalledWith(
        expect.any(Object),
        undefined,
      );
    });

    it('should fall back to OpenRouter BYOK when openai platform key and OpenAI BYOK are missing', async () => {
      configService.get.mockImplementation((key: string) =>
        key === 'OPENROUTER_API_KEY' ? 'sk-or-test' : '',
      );
      byokService.resolveApiKey.mockImplementation(
        async (_org: string, provider: ByokProvider) => {
          if (provider === ByokProvider.OPENROUTER) {
            return { apiKey: 'or-byok' };
          }
          return null;
        },
      );

      await service.chatCompletion(makeParams('openai/gpt-5.6-terra'), orgId);

      expect(byokService.resolveApiKey).toHaveBeenCalledWith(
        orgId,
        ByokProvider.OPENAI,
      );
      expect(byokService.resolveApiKey).toHaveBeenCalledWith(
        orgId,
        ByokProvider.OPENROUTER,
      );
      expect(openRouterService.chatCompletion).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'openai/gpt-5.6-terra' }),
        'or-byok',
      );
    });
  });

  describe('chatCompletion — OAuth token refresh', () => {
    it('should retry with refreshed token on 401 for OpenAI with BYOK', async () => {
      byokService.resolveApiKey
        .mockResolvedValueOnce({
          apiKey: 'old-token',
          apiSecret: 'refresh-token',
        })
        .mockResolvedValueOnce({
          apiKey: 'old-token',
          apiSecret: 'refresh-token',
        });
      openAiLlmService.chatCompletion
        .mockRejectedValueOnce({ status: 401 })
        .mockResolvedValueOnce(mockResponse);
      openAiOAuthService.refreshAccessToken.mockResolvedValue({
        access_token: 'new-token',
        expires_in: 3600,
        refresh_token: 'new-refresh',
      });

      const result = await service.chatCompletion(
        makeParams('openai/gpt-5.6-terra'),
        orgId,
      );

      expect(openAiOAuthService.refreshAccessToken).toHaveBeenCalled();
      expect(byokService.updateOAuthTokens).toHaveBeenCalled();
      expect(result).toEqual({
        ...mockResponse,
        usage: { ...mockResponse.usage, is_byok: true },
      });
    });

    it('should not attempt refresh for non-OpenAI providers', async () => {
      byokService.resolveApiKey.mockResolvedValue({ apiKey: 'key' });
      anthropicService.chatCompletion.mockRejectedValue({ status: 401 });

      await expect(
        service.chatCompletion(makeParams('anthropic/claude-sonnet-5'), orgId),
      ).rejects.toEqual({ status: 401 });

      expect(openAiOAuthService.refreshAccessToken).not.toHaveBeenCalled();
    });

    it('should rethrow if refresh fails', async () => {
      byokService.resolveApiKey.mockResolvedValue({
        apiKey: 'old-token',
        apiSecret: 'refresh-token',
      });
      openAiLlmService.chatCompletion.mockRejectedValue({
        status: 401,
      });
      openAiOAuthService.refreshAccessToken.mockRejectedValue(
        new Error('Refresh failed'),
      );

      await expect(
        service.chatCompletion(makeParams('openai/gpt-5.6-terra'), orgId),
      ).rejects.toEqual({ status: 401 });

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('OAuth token refresh failed'),
        expect.any(Error),
      );
    });
  });

  describe('streamChatCompletionAggregated', () => {
    it('should route anthropic/ models to AnthropicService', async () => {
      const result = await service.streamChatCompletionAggregated(
        makeParams('anthropic/claude-sonnet-5'),
      );

      expect(
        anthropicService.streamChatCompletionAggregated,
      ).toHaveBeenCalled();
      expect(result).toEqual({
        ...mockResponse,
        usage: { ...mockResponse.usage, is_byok: false },
      });
    });

    it('should route openai/ models to OpenAiLlmService', async () => {
      await service.streamChatCompletionAggregated(
        makeParams('openai/gpt-5.6-terra'),
      );

      expect(
        openAiLlmService.streamChatCompletionAggregated,
      ).toHaveBeenCalled();
    });

    it('should route other models to OpenRouterService', async () => {
      await service.streamChatCompletionAggregated(
        makeParams('deepseek/deepseek-v4.1-flash-1017'),
      );

      expect(
        openRouterService.streamChatCompletionAggregated,
      ).toHaveBeenCalled();
    });

    it('should forward the onToken callback to the provider', async () => {
      const onToken = vi.fn();

      await service.streamChatCompletionAggregated(
        makeParams('anthropic/claude-sonnet-5'),
        undefined,
        onToken,
      );

      expect(
        anthropicService.streamChatCompletionAggregated,
      ).toHaveBeenCalledWith(expect.any(Object), undefined, onToken);
    });

    it('should resolve BYOK key when organizationId is provided', async () => {
      byokService.resolveApiKey.mockResolvedValue({ apiKey: 'byok-key' });

      await service.streamChatCompletionAggregated(
        makeParams('anthropic/claude-sonnet-5'),
        orgId,
      );

      expect(
        anthropicService.streamChatCompletionAggregated,
      ).toHaveBeenCalledWith(expect.any(Object), 'byok-key', undefined);
    });
  });

  describe('completion telemetry wrapper', () => {
    it('records exact OpenRouter vendor cost and actual routed model', async () => {
      openRouterService.chatCompletion.mockResolvedValue({
        ...mockResponse,
        model: 'openai/gpt-5.6-terra',
        usage: { ...mockResponse.usage, cost: 0.012345 },
      });

      await service.chatCompletion(makeParams('openrouter/auto'), orgId);

      expect(
        llmCompletionTelemetryService.recordCompletion,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'openai/gpt-5.6-terra',
          vendorCostMicros: 12_345,
        }),
      );
    });
    it('emits one telemetry event per chatCompletion without prompt content', async () => {
      await service.chatCompletion(
        makeParams('deepseek/deepseek-v4.1-flash-1017'),
        orgId,
        { brandId: 'brand-1', runId: 'run-1', threadId: 'thread-1' },
      );

      expect(
        llmCompletionTelemetryService.recordCompletion,
      ).toHaveBeenCalledOnce();
      expect(
        llmCompletionTelemetryService.recordCompletion,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId: 'brand-1',
          completionTokens: 5,
          isByok: false,
          model: 'test-model',
          organizationId: orgId,
          promptTokens: 10,
          provider: 'openrouter',
          runId: 'run-1',
          threadId: 'thread-1',
        }),
      );

      const payload = JSON.stringify(
        llmCompletionTelemetryService.recordCompletion.mock.calls,
      );
      expect(payload).not.toContain('Hello');
      expect(payload).not.toContain('Hello!');
      expect(payload).not.toContain('"messages"');
      expect(payload).not.toContain('"content"');
    });

    it('passes cached token counts to telemetry', async () => {
      openRouterService.chatCompletion.mockResolvedValue({
        ...mockResponse,
        usage: {
          ...mockResponse.usage,
          prompt_tokens_details: {
            cache_write_tokens: 2,
            cached_tokens: 7,
          },
        },
      });

      await service.chatCompletion(makeParams('openrouter/auto'), orgId);

      expect(
        llmCompletionTelemetryService.recordCompletion,
      ).toHaveBeenCalledWith(
        expect.objectContaining({ cacheReadTokens: 7, cacheWriteTokens: 2 }),
      );
    });

    it('marks BYOK completions with isByok and still records tokens', async () => {
      byokService.resolveApiKey.mockResolvedValue({ apiKey: 'byok-key' });

      await service.chatCompletion(
        makeParams('anthropic/claude-sonnet-5'),
        orgId,
      );

      expect(
        llmCompletionTelemetryService.recordCompletion,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          isByok: true,
          promptTokens: 10,
          completionTokens: 5,
          provider: 'anthropic',
        }),
      );
    });

    it('emits one telemetry event per aggregated stream completion', async () => {
      await service.streamChatCompletionAggregated(
        makeParams('openai/gpt-5.6-terra'),
        orgId,
        undefined,
        { runId: 'run-2', threadId: 'thread-2' },
      );

      expect(
        llmCompletionTelemetryService.recordCompletion,
      ).toHaveBeenCalledOnce();
      expect(
        llmCompletionTelemetryService.recordCompletion,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          isByok: false,
          organizationId: orgId,
          provider: 'openai',
          runId: 'run-2',
          threadId: 'thread-2',
        }),
      );
    });
  });

  describe('BYOK billing flag', () => {
    it('marks a native Anthropic round served with the org BYOK key as BYOK without a provider cost', async () => {
      byokService.resolveApiKey.mockResolvedValue({ apiKey: 'byok-key' });

      const result = await service.chatCompletion(
        makeParams('anthropic/claude-opus-5'),
        orgId,
      );

      expect(result.usage.cost).toBeUndefined();
      expect(result.usage.is_byok).toBe(true);
    });

    it('marks a native OpenAI streamed round served with the org BYOK key as BYOK', async () => {
      byokService.resolveApiKey.mockResolvedValue({ apiKey: 'byok-key' });

      const result = await service.streamChatCompletionAggregated(
        makeParams('openai/gpt-5.6-terra'),
        orgId,
      );

      expect(result.usage.is_byok).toBe(true);
    });

    it('never flags a platform-key round as BYOK, even when the upstream says so', async () => {
      anthropicService.chatCompletion.mockResolvedValue({
        ...mockResponse,
        usage: { ...mockResponse.usage, is_byok: true },
      });

      const result = await service.chatCompletion(
        makeParams('anthropic/claude-sonnet-5'),
        orgId,
      );

      expect(result.usage.is_byok).toBe(false);
    });

    it('never flags a platform-key OpenRouter round with an exact cost as BYOK', async () => {
      openRouterService.chatCompletion.mockResolvedValue({
        ...mockResponse,
        usage: { ...mockResponse.usage, cost: 0.01, is_byok: true },
      });

      const result = await service.chatCompletion(
        makeParams('openrouter/auto'),
        orgId,
      );

      expect(result.usage.is_byok).toBe(false);
    });

    it('tells before the call whether a model runs on the org key', async () => {
      const model = 'anthropic/claude-sonnet-5';
      await expect(service.usesOwnKey(model, orgId)).resolves.toBe(false);

      byokService.lookupApiKey.mockResolvedValue({ apiKey: 'byok-key' });
      await expect(service.usesOwnKey(model, orgId)).resolves.toBe(true);
    });

    it('does not count a billed dedicated model as the org key', async () => {
      byokService.lookupApiKey.mockResolvedValue({ apiKey: 'byok-key' });
      dedicatedTextRoute.isDedicatedModel.mockResolvedValue(true);

      await expect(
        service.usesOwnKey('dedicated/org-model', orgId),
      ).resolves.toBe(false);
    });

    it('does not guess when the org key cannot be read', async () => {
      byokService.lookupApiKey.mockRejectedValue(
        new Error('decryption unavailable'),
      );

      await expect(
        service.usesOwnKey('anthropic/claude-sonnet-5', orgId),
      ).rejects.toThrow('decryption unavailable');
    });
  });

  describe('completeStructured', () => {
    const planSchema = z.object({
      items: z.array(z.object({ topic: z.string() })),
      name: z.string(),
    });

    const structuredResponse = (
      content: string | null,
    ): OpenRouterChatCompletionResponse => ({
      ...mockResponse,
      choices: [
        { finish_reason: 'stop', message: { content, role: 'assistant' } },
      ],
    });

    it('sends the json_schema response format and returns validated data', async () => {
      openRouterService.chatCompletion.mockResolvedValue(
        structuredResponse('{"items":[{"topic":"Launch"}],"name":"Q1"}'),
      );

      const result = await service.completeStructured({
        messages: [{ content: 'Plan it', role: 'user' }],
        model: 'google/gemini-2.0-flash',
        schema: planSchema,
        schemaName: 'content_plan',
      });

      expect(result).toEqual({ items: [{ topic: 'Launch' }], name: 'Q1' });
      expect(openRouterService.chatCompletion).toHaveBeenCalledTimes(1);
      const [sent] = openRouterService.chatCompletion.mock.calls[0] as [
        OpenRouterChatCompletionParams,
      ];
      expect(sent.response_format).toMatchObject({
        json_schema: { name: 'content_plan', strict: true },
        type: 'json_schema',
      });
    });

    it('repairs once, replaying the bad answer and the failing fields', async () => {
      openRouterService.chatCompletion
        .mockResolvedValueOnce(structuredResponse('{"items":[]}'))
        .mockResolvedValueOnce(
          structuredResponse('{"items":[{"topic":"Launch"}],"name":"Q1"}'),
        );

      const result = await service.completeStructured({
        messages: [{ content: 'Plan it', role: 'user' }],
        model: 'google/gemini-2.0-flash',
        schema: planSchema,
        schemaName: 'content_plan',
      });

      expect(result).toEqual({ items: [{ topic: 'Launch' }], name: 'Q1' });
      expect(openRouterService.chatCompletion).toHaveBeenCalledTimes(2);
      const [repairSent] = openRouterService.chatCompletion.mock.calls[1] as [
        OpenRouterChatCompletionParams,
      ];
      expect(repairSent.messages).toHaveLength(3);
      expect(repairSent.messages[1]).toEqual({
        content: '{"items":[]}',
        role: 'assistant',
      });
      expect(String(repairSent.messages[2].content)).toContain('name');
    });

    it('throws the typed error after a second schema-invalid answer', async () => {
      openRouterService.chatCompletion.mockResolvedValue(
        structuredResponse('{"items":[]}'),
      );

      await expect(
        service.completeStructured({
          messages: [{ content: 'Plan it', role: 'user' }],
          model: 'google/gemini-2.0-flash',
          schema: planSchema,
          schemaName: 'content_plan',
        }),
      ).rejects.toBeInstanceOf(LlmStructuredOutputError);
      expect(openRouterService.chatCompletion).toHaveBeenCalledTimes(2);
    });

    it('keeps enforcing the schema on the anthropic route', async () => {
      anthropicService.chatCompletion.mockResolvedValue(
        structuredResponse('{"items":[{"topic":"Launch"}],"name":"Q1"}'),
      );

      await service.completeStructured({
        messages: [{ content: 'Plan it', role: 'user' }],
        model: 'anthropic/claude-sonnet-5',
        schema: planSchema,
        schemaName: 'content_plan',
      });

      const [sent] = anthropicService.chatCompletion.mock.calls[0] as [
        OpenRouterChatCompletionParams,
      ];
      expect(sent.response_format?.json_schema.name).toBe('content_plan');
    });
  });
  describe('guarded visual completion routes', () => {
    const params = {
      model: 'openai/test',
      messages: [{ role: 'user', content: 'test' }],
    } as OpenRouterChatCompletionParams;
    it('discovers native platform routes without provider calls or credential refresh', async () => {
      configService.get.mockImplementation((key: string) =>
        key === 'OPENAI_API_KEY' ? 'platform' : undefined,
      );
      await expect(
        service.getCompletionRoute(params.model, 'org'),
      ).resolves.toEqual({
        modelKey: params.model,
        provider: 'openai',
        isByok: false,
        isAvailable: true,
      });
      expect(openAiLlmService.chatCompletion).not.toHaveBeenCalled();
      expect(openAiOAuthService.refreshAccessToken).not.toHaveBeenCalled();
      expect(byokService.resolveApiKey).not.toHaveBeenCalled();
    });
    it('uses native BYOK and discovers same-model OpenRouter fallback when native credentials are absent', async () => {
      configService.get.mockReturnValue(undefined);
      byokService.lookupApiKey.mockImplementation(
        async (_org: string, provider: string) =>
          provider === ByokProvider.OPENAI ? { apiKey: 'own' } : undefined,
      );
      expect(
        await service.getCompletionRoute(params.model, 'org'),
      ).toMatchObject({ provider: 'openai', isByok: true });
      byokService.lookupApiKey.mockImplementation(
        async (_org: string, provider: string) =>
          provider === ByokProvider.OPENROUTER
            ? { apiKey: 'router' }
            : undefined,
      );
      expect(
        await service.getCompletionRoute(params.model, 'org'),
      ).toMatchObject({
        modelKey: params.model,
        provider: 'openrouter',
        isByok: true,
      });
    });
    it('fails closed on missing credentials, lookup failure and loss of the quoted BYOK route', async () => {
      configService.get.mockReturnValue(undefined);
      expect(
        await service.getCompletionRoute(params.model, 'org'),
      ).toMatchObject({ isAvailable: false });
      byokService.lookupApiKey.mockRejectedValueOnce(
        new Error('decryption unavailable'),
      );
      await expect(
        service.getCompletionRoute(params.model, 'org'),
      ).rejects.toThrow('decryption unavailable');
      await expect(
        service.chatCompletionForRoute(params, 'org', {
          modelKey: params.model,
          provider: 'openai',
          isByok: true,
          isAvailable: true,
        }),
      ).rejects.toThrow('quote_changed');
      expect(openAiLlmService.chatCompletion).not.toHaveBeenCalled();
      expect(openRouterService.chatCompletion).not.toHaveBeenCalled();
    });
    it('does not retry expired credentials or replace a failing free router model', async () => {
      configService.get.mockImplementation((key: string) =>
        key === 'OPENROUTER_API_KEY' ? 'platform' : undefined,
      );
      const free = { ...params, model: 'openrouter/free' };
      const expected = await service.getCompletionRoute(free.model, 'org');
      openRouterService.chatCompletion.mockRejectedValueOnce({ status: 401 });
      await expect(
        service.chatCompletionForRoute(free, 'org', expected),
      ).rejects.toEqual({ status: 401 });
      expect(openRouterService.chatCompletion).toHaveBeenCalledTimes(1);
      expect(openRouterService.chatCompletion).toHaveBeenCalledWith(
        free,
        undefined,
      );
      expect(openAiOAuthService.refreshAccessToken).not.toHaveBeenCalled();
    });
  });
  describe('dedicated instance models', () => {
    const dedicatedParams = {
      messages: [{ content: 'hi', role: 'user' as const }],
      model: 'dedicated/org-model',
    };
    const dedicatedAnswer = {
      choices: [
        {
          finish_reason: 'stop',
          message: { content: 'from the instance', role: 'assistant' },
        },
      ],
      id: 'dedicated-1',
      model: 'dedicated/org-model',
      usage: { completion_tokens: 3, prompt_tokens: 5, total_tokens: 8 },
    };

    it('answers from the organization instance and never calls a hosted provider', async () => {
      dedicatedTextRoute.resolve.mockResolvedValue({
        apiUrl: 'https://llm.org.example.com',
        upstreamModel: 'org-model',
      });
      dedicatedTextRoute.chatCompletion.mockResolvedValue(dedicatedAnswer);

      const response = await service.chatCompletion(dedicatedParams, 'org-1');

      expect(response.choices[0].message.content).toBe('from the instance');
      expect(response.usage.is_byok).toBe(false);
      expect(openRouterService.chatCompletion).not.toHaveBeenCalled();
      expect(anthropicService.chatCompletion).not.toHaveBeenCalled();
      expect(openAiLlmService.chatCompletion).not.toHaveBeenCalled();
    });

    it('fails with the instance error and does not fall back to a hosted model', async () => {
      dedicatedTextRoute.resolve.mockRejectedValue(
        new Error('The dedicated instance for this model is not running'),
      );

      await expect(
        service.chatCompletion(dedicatedParams, 'org-1'),
      ).rejects.toThrow('not running');
      expect(openRouterService.chatCompletion).not.toHaveBeenCalled();
      expect(anthropicService.chatCompletion).not.toHaveBeenCalled();
      expect(openAiLlmService.chatCompletion).not.toHaveBeenCalled();
    });

    it('does not fall back when the instance call itself fails', async () => {
      dedicatedTextRoute.resolve.mockResolvedValue({
        apiUrl: 'https://llm.org.example.com',
        upstreamModel: 'org-model',
      });
      dedicatedTextRoute.chatCompletion.mockRejectedValue(new Error('down'));

      await expect(
        service.chatCompletion(dedicatedParams, 'org-1'),
      ).rejects.toThrow('down');
      expect(openRouterService.chatCompletion).not.toHaveBeenCalled();
    });

    it('streams the instance answer as one token event', async () => {
      dedicatedTextRoute.resolve.mockResolvedValue({
        apiUrl: 'https://llm.org.example.com',
        upstreamModel: 'org-model',
      });
      dedicatedTextRoute.chatCompletion.mockResolvedValue(dedicatedAnswer);
      const tokens: string[] = [];

      const response = await service.streamChatCompletionAggregated(
        dedicatedParams,
        'org-1',
        async (delta) => {
          tokens.push(delta);
        },
      );

      expect(tokens).toEqual(['from the instance']);
      expect(response.usage.total_tokens).toBe(8);
      expect(
        openRouterService.streamChatCompletionAggregated,
      ).not.toHaveBeenCalled();
    });

    it('refuses to quote a hosted route for a dedicated model', async () => {
      dedicatedTextRoute.isDedicatedModel.mockResolvedValue(true);

      await expect(
        service.getCompletionRoute('dedicated/org-model', 'org-1'),
      ).rejects.toThrow('route_unavailable');
    });
  });
});
