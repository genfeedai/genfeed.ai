import { ProviderCreditAlerts } from '@api/services/integrations/_shared/provider-credit-alerts.service';
import { ProviderCreditReporter } from '@api/services/integrations/_shared/provider-credit-reporter';
import type { OpenRouterChatCompletionParams } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, type TestingModule } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AnthropicService } from './anthropic.service';

let lastRefusal = 0;
const outages = new Set<string>();
const mockFinalMessage = vi.fn();
const mockStream = vi.fn();

vi.mock('@anthropic-ai/sdk', () => {
  return {
    default: class Anthropic {
      messages = {
        stream: (params: unknown, options?: { signal?: AbortSignal }) =>
          mockStream(params, options) ?? {
            finalMessage: () => mockFinalMessage(params),
          },
      };
    },
  };
});

describe('AnthropicService', () => {
  let service: AnthropicService;
  let configService: { get: ReturnType<typeof vi.fn> };
  let loggerService: {
    debug: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
    log: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };

  const defaultParams: OpenRouterChatCompletionParams = {
    messages: [{ content: 'Hello', role: 'user' }],
    model: 'anthropic/claude-sonnet-5',
  };

  const makeRichParams = (
    overrides: Partial<OpenRouterChatCompletionParams> = {},
  ): OpenRouterChatCompletionParams => ({
    max_tokens: 1024,
    messages: [
      {
        content: 'System prompt',
        role: 'system',
      },
      {
        content: 'Assistant note',
        role: 'assistant',
        tool_calls: [
          {
            function: {
              arguments: '{"query":"cats"}',
              name: 'lookup',
            },
            id: 'tool-call-1',
            type: 'function',
          },
        ],
      },
      {
        content: 'Tool result payload',
        role: 'tool',
        tool_call_id: 'tool-call-1',
      },
      {
        content: [
          { text: 'Hello', type: 'text' },
          {
            image_url: { url: 'https://example.com/cat.jpg' },
            type: 'image_url',
          },
        ],
        role: 'user',
      },
    ],
    model: 'anthropic/claude-sonnet-5',
    temperature: 0.4,
    tool_choice: {
      function: { name: 'lookup' },
      type: 'function',
    },
    tools: [
      {
        function: {
          description: 'Lookup records',
          name: 'lookup',
          parameters: {
            properties: {
              query: { type: 'string' },
            },
            type: 'object',
          },
        },
        type: 'function',
      },
    ],
    ...overrides,
  });

  const mockAnthropicResponse = {
    content: [{ text: 'Hi there!', type: 'text' }],
    id: 'msg-123',
    model: 'claude-sonnet-5',
    stop_reason: 'end_turn',
    usage: { input_tokens: 10, output_tokens: 5 },
  };

  beforeEach(async () => {
    vi.resetAllMocks();

    configService = {
      get: vi.fn().mockReturnValue('test-anthropic-key'),
    };

    loggerService = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AnthropicService,
        {
          provide: ProviderCreditReporter,
          useValue: {
            refused: (name: string) => outages.add(name),
            recovered: (name: string, started?: number) => {
              if (started === undefined || started > lastRefusal)
                outages.delete(name);
            },
            llmFailure: ProviderCreditAlerts.prototype.llmFailure,
          },
        },
        { provide: ConfigService, useValue: configService },
        { provide: LoggerService, useValue: loggerService },
      ],
    }).compile();

    service = module.get<AnthropicService>(AnthropicService);
  });

  it('orders a completed message by submission time when another request fails mid-stream', async () => {
    mockFinalMessage.mockImplementationOnce(async () => {
      lastRefusal = Date.now();
      outages.add('anthropic');
      return mockAnthropicResponse;
    });
    try {
      await service.chatCompletion(defaultParams);
      expect(outages.has('anthropic')).toBe(true);
    } finally {
      lastRefusal = 0;
      outages.clear();
    }
  });

  it('only treats a low balance on the platform key as an outage', async () => {
    outages.clear();
    const refusal = Object.assign(new Error('Your credit balance is too low'), {
      status: 400,
    });
    mockFinalMessage
      .mockRejectedValueOnce(refusal)
      .mockRejectedValueOnce(refusal);
    await expect(
      service.chatCompletion(defaultParams, 'own-key'),
    ).rejects.toThrow();
    expect(outages.size).toBe(0);
    await expect(service.chatCompletion(defaultParams)).rejects.toThrow();
    expect([...outages]).toEqual(['anthropic']);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it.each(['chatCompletion', 'streamChatCompletionAggregated'] as const)(
    'passes Stop to the SDK for %s',
    async (method) => {
      const { signal } = new AbortController();
      mockStream.mockImplementationOnce(() => {
        throw new Error('test transport');
      });
      await expect(
        service[method]({ ...defaultParams, signal }),
      ).rejects.toThrow('test transport');
      const [body, options] = mockStream.mock.calls[0];
      expect(options.signal).toBe(signal);
      expect(body).not.toHaveProperty('signal');
    },
  );

  describe('chatCompletion', () => {
    it('should return a converted response on success', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      const result = await service.chatCompletion(defaultParams);

      expect(result).toMatchObject({
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: 'Hi there!',
              role: 'assistant',
            },
          },
        ],
        id: 'msg-123',
        usage: {
          completion_tokens: 5,
          prompt_tokens: 10,
          total_tokens: 15,
        },
      });
    });

    it('returns the canonical anthropic/ registry key as the response model so billing prices the round', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      const result = await service.chatCompletion(defaultParams);

      expect(result.model).toBe('anthropic/claude-sonnet-5');
    });

    it('sends the hyphenated native id for a dotted registry version', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      const result = await service.chatCompletion({
        ...defaultParams,
        model: 'anthropic/claude-sonnet-5.5',
      });

      expect(mockFinalMessage).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'claude-sonnet-5-5' }),
      );
      expect(result.model).toBe('anthropic/claude-sonnet-5.5');
    });

    it('should strip anthropic/ prefix from model name', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      await service.chatCompletion(defaultParams);

      expect(mockFinalMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'claude-sonnet-5',
        }),
      );
    });

    it('should extract system prompt from messages', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      const params: OpenRouterChatCompletionParams = {
        messages: [
          { content: 'You are a helpful assistant', role: 'system' },
          { content: 'Hello', role: 'user' },
        ],
        model: 'anthropic/claude-sonnet-5',
      };

      await service.chatCompletion(params);

      expect(mockFinalMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          system: 'You are a helpful assistant',
        }),
      );
    });

    it('should use apiKeyOverride when provided', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      await service.chatCompletion(defaultParams, 'custom-key');

      // The service should create a client with the override key
      // (verified indirectly since mock intercepts all calls)
      expect(mockFinalMessage).toHaveBeenCalled();
    });

    it('should throw when no API key is available', async () => {
      configService.get.mockReturnValue(undefined);

      await expect(service.chatCompletion(defaultParams)).rejects.toThrow(
        'Missing provider key: ANTHROPIC_API_KEY',
      );
    });

    it('should convert tools to Anthropic format', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      const params: OpenRouterChatCompletionParams = {
        messages: [{ content: 'Hello', role: 'user' }],
        model: 'anthropic/claude-sonnet-5',
        tool_choice: 'auto',
        tools: [
          {
            function: {
              description: 'Get weather',
              name: 'get_weather',
              parameters: { properties: {}, type: 'object' },
            },
            type: 'function' as const,
          },
        ],
      };

      await service.chatCompletion(params);

      expect(mockFinalMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          tool_choice: { type: 'auto' },
          tools: [
            expect.objectContaining({
              description: 'Get weather',
              name: 'get_weather',
            }),
          ],
        }),
      );
    });

    it('should convert tool_use response to tool_calls format', async () => {
      const toolUseResponse = {
        content: [
          {
            id: 'toolu_123',
            input: { location: 'NYC' },
            name: 'get_weather',
            type: 'tool_use',
          },
        ],
        id: 'msg-456',
        model: 'claude-sonnet-5',
        stop_reason: 'tool_use',
        usage: { input_tokens: 20, output_tokens: 15 },
      };
      mockFinalMessage.mockResolvedValue(toolUseResponse);

      const result = await service.chatCompletion(defaultParams);

      expect(result.choices[0].finish_reason).toBe('tool_calls');
      expect(result.choices[0].message.tool_calls).toEqual([
        {
          function: {
            arguments: '{"location":"NYC"}',
            name: 'get_weather',
          },
          id: 'toolu_123',
          type: 'function',
        },
      ]);
    });

    it('keeps the tools and forbids a call when tool_choice is none', async () => {
      // Dropping the tools would change the prefix and lose the cached rounds.
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      await service.chatCompletion(
        makeRichParams({ tool_choice: 'none' as const }),
      );

      expect(mockFinalMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          tool_choice: { type: 'none' },
          tools: [expect.objectContaining({ name: 'lookup' })],
        }),
      );
    });

    it('should log and rethrow errors', async () => {
      const error = new Error('Anthropic API error');
      mockFinalMessage.mockRejectedValue(error);

      await expect(service.chatCompletion(defaultParams)).rejects.toThrow(
        'Anthropic API error',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });

    it('should use default max_tokens of 4096', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      await service.chatCompletion(defaultParams);

      expect(mockFinalMessage).toHaveBeenCalledWith(
        expect.objectContaining({ max_tokens: 4096 }),
      );
    });

    it('should respect requested max_tokens', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      await service.chatCompletion({
        ...defaultParams,
        max_tokens: 1000,
      });

      expect(mockFinalMessage).toHaveBeenCalledWith(
        expect.objectContaining({ max_tokens: 1000 }),
      );
    });

    it('omits unsupported temperature while preserving the current API request', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      await service.chatCompletion({
        ...defaultParams,
        temperature: 0.7,
      });

      expect(mockFinalMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          max_tokens: 4096,
          messages: [{ content: 'Hello', role: 'user' }],
          model: 'claude-sonnet-5',
        }),
      );
      expect(mockFinalMessage.mock.calls[0]?.[0]).not.toHaveProperty(
        'temperature',
      );
    });

    it('should handle assistant messages with tool_calls', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      const params: OpenRouterChatCompletionParams = {
        messages: [
          { content: 'Hello', role: 'user' },
          {
            content: 'Let me check',
            role: 'assistant',
            tool_calls: [
              {
                function: {
                  arguments: '{"q":"test"}',
                  name: 'search',
                },
                id: 'call-1',
                type: 'function',
              },
            ],
          },
          { content: 'Search result', role: 'tool', tool_call_id: 'call-1' },
          { content: 'What else?', role: 'user' },
        ],
        model: 'anthropic/claude-sonnet-5',
      };

      await service.chatCompletion(params);

      expect(mockFinalMessage).toHaveBeenCalled();
    });

    it('should handle multimodal content with image_url', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      const params: OpenRouterChatCompletionParams = {
        messages: [
          {
            content: [
              { text: 'Describe this image', type: 'text' },
              {
                image_url: { url: 'https://example.com/img.png' },
                type: 'image_url',
              },
            ],
            role: 'user',
          },
        ],
        model: 'anthropic/claude-sonnet-5',
      };

      await service.chatCompletion(params);

      expect(mockFinalMessage).toHaveBeenCalled();
    });

    it('should map complex OpenRouter messages and return the canonical registry key as the response model', async () => {
      mockFinalMessage.mockResolvedValue({
        content: [
          {
            text: 'Final answer',
            type: 'text',
          },
          {
            id: 'tool-result-1',
            input: { query: 'cats' },
            name: 'lookup',
            type: 'tool_use',
          },
        ],
        id: 'msg-1',
        model: 'claude-sonnet-5',
        stop_reason: 'tool_use',
        usage: { input_tokens: 12, output_tokens: 18 },
      });

      const result = await service.chatCompletion(makeRichParams());

      expect(mockFinalMessage).toHaveBeenCalledTimes(1);
      const requestParams = mockFinalMessage.mock.calls[0][0] as Record<
        string,
        unknown
      >;
      expect(requestParams.model).toBe('claude-sonnet-5');
      expect(requestParams.system).toEqual([
        {
          cache_control: { type: 'ephemeral' },
          text: 'System prompt',
          type: 'text',
        },
      ]);
      expect(requestParams.max_tokens).toBe(1024);
      expect(requestParams.tool_choice).toEqual({
        name: 'lookup',
        type: 'tool',
      });
      expect(requestParams.tools).toEqual([
        {
          cache_control: { type: 'ephemeral' },
          description: 'Lookup records',
          input_schema: {
            properties: {
              query: { type: 'string' },
            },
            type: 'object',
          },
          name: 'lookup',
        },
      ]);

      const convertedMessages = requestParams.messages as Array<{
        content: unknown;
        role: string;
      }>;
      expect(convertedMessages).toHaveLength(3);
      expect(convertedMessages[0]).toMatchObject({
        role: 'assistant',
      });
      expect(convertedMessages[0].content).toEqual(
        expect.arrayContaining([
          { text: 'Assistant note', type: 'text' },
          {
            id: 'tool-call-1',
            input: { query: 'cats' },
            name: 'lookup',
            type: 'tool_use',
          },
        ]),
      );
      expect(convertedMessages[1]).toMatchObject({
        content: [
          {
            content: 'Tool result payload',
            tool_use_id: 'tool-call-1',
            type: 'tool_result',
          },
        ],
        role: 'user',
      });
      expect(convertedMessages[2]).toMatchObject({
        content: [
          { text: 'Hello', type: 'text' },
          {
            source: { type: 'url', url: 'https://example.com/cat.jpg' },
            type: 'image',
          },
        ],
        role: 'user',
      });

      expect(result).toEqual(
        expect.objectContaining({
          choices: [
            expect.objectContaining({
              finish_reason: 'tool_calls',
              message: expect.objectContaining({
                content: 'Final answer',
                role: 'assistant',
                tool_calls: [
                  {
                    function: {
                      arguments: JSON.stringify({ query: 'cats' }),
                      name: 'lookup',
                    },
                    id: 'tool-result-1',
                    type: 'function',
                  },
                ],
              }),
            }),
          ],
          id: 'msg-1',
          model: 'anthropic/claude-sonnet-5',
          usage: {
            completion_tokens: 18,
            prompt_tokens: 12,
            total_tokens: 30,
          },
        }),
      );
    });
  });

  describe('streamChatCompletionAggregated', () => {
    it('returns the canonical anthropic/ registry key as the response model', async () => {
      async function* streamEvents() {
        yield {
          delta: { text: 'Plan', type: 'text_delta' },
          type: 'content_block_delta',
        };
      }
      mockStream.mockReturnValue({
        [Symbol.asyncIterator]: streamEvents,
        finalMessage: vi.fn().mockResolvedValue({
          ...mockAnthropicResponse,
          content: [{ text: 'Plan', type: 'text' }],
          model: 'claude-opus-5',
        }),
      });
      const onToken = vi.fn();

      const result = await service.streamChatCompletionAggregated(
        makeRichParams({ model: 'anthropic/claude-opus-5' }),
        undefined,
        onToken,
      );

      expect(mockStream).toHaveBeenCalledWith(
        expect.objectContaining({
          max_tokens: 1024,
          messages: expect.any(Array),
          model: 'claude-opus-5',
          system: [expect.objectContaining({ text: 'System prompt' })],
          tools: [expect.objectContaining({ name: 'lookup' })],
        }),
        { signal: undefined },
      );
      expect(mockStream.mock.calls[0]?.[0]).not.toHaveProperty('temperature');
      expect(mockStream.mock.calls[0]?.[0].messages).toHaveLength(3);
      expect(onToken).toHaveBeenCalledWith('Plan');
      expect(result.model).toBe('anthropic/claude-opus-5');
    });
  });

  describe('streamChatCompletion', () => {
    it('should return a ReadableStream', async () => {
      const mockStreamInstance = {
        async *[Symbol.asyncIterator]() {
          yield {
            delta: { text: 'Hello', type: 'text_delta' },
            type: 'content_block_delta',
          };
          yield {
            delta: { text: ' world', type: 'text_delta' },
            type: 'content_block_delta',
          };
        },
      };
      mockStream.mockReturnValue(mockStreamInstance);

      const result = await service.streamChatCompletion(defaultParams);

      expect(result).toBeInstanceOf(ReadableStream);
    });

    it('should stream only text deltas from the Anthropic event stream', async () => {
      async function* streamEvents() {
        yield {
          delta: { text: 'Hello', type: 'text_delta' },
          type: 'content_block_delta',
        };
        yield {
          delta: { text: ' ignored', type: 'other_delta' },
          type: 'content_block_delta',
        };
        yield {
          delta: { text: ' world', type: 'text_delta' },
          type: 'content_block_delta',
        };
      }

      mockStream.mockReturnValue(streamEvents());

      const stream = await service.streamChatCompletion(makeRichParams());
      const reader = stream.getReader();
      const chunks: string[] = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }

        chunks.push(value);
      }

      expect(chunks).toEqual(['Hello', ' world']);
      expect(mockStream).toHaveBeenCalledWith(
        expect.objectContaining({
          max_tokens: 1024,
          messages: expect.any(Array),
          model: 'claude-sonnet-5',
          system: [expect.objectContaining({ text: 'System prompt' })],
          tools: [expect.objectContaining({ name: 'lookup' })],
        }),
        undefined,
      );
      expect(mockStream.mock.calls[0]?.[0]).not.toHaveProperty('temperature');
      expect(mockStream.mock.calls[0]?.[0].messages).toHaveLength(3);
    });

    it('should throw and log error when stream creation fails', async () => {
      mockStream.mockImplementation(() => {
        throw new Error('Stream error');
      });

      await expect(service.streamChatCompletion(defaultParams)).rejects.toThrow(
        'Stream error',
      );
      expect(loggerService.error).toHaveBeenCalled();
    });

    it('should throw when no API key is available for streaming', async () => {
      configService.get.mockReturnValue(undefined);

      await expect(service.streamChatCompletion(defaultParams)).rejects.toThrow(
        'Missing provider key: ANTHROPIC_API_KEY',
      );
    });
  });

  describe('prompt caching', () => {
    const cacheControl = { type: 'ephemeral' };
    const sentRequest = () =>
      mockFinalMessage.mock.calls[0]?.[0] as Record<string, unknown>;

    it('marks the tools, the system prompt and the end of the conversation', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      await service.chatCompletion(
        makeRichParams({
          messages: [
            { content: 'System prompt', role: 'system' },
            { content: 'Saved memories', role: 'system' },
            { content: 'Make a post', role: 'user' },
          ],
          tool_choice: 'auto',
        }),
      );

      expect(sentRequest().system).toEqual([
        {
          cache_control: cacheControl,
          text: 'System prompt\n\nSaved memories',
          type: 'text',
        },
      ]);
      expect(sentRequest().tools).toEqual([
        expect.objectContaining({ cache_control: cacheControl }),
      ]);
      expect(sentRequest().messages).toEqual([
        {
          content: [
            { cache_control: cacheControl, text: 'Make a post', type: 'text' },
          ],
          role: 'user',
        },
      ]);
    });

    it('keeps the system prompt when a note arrives mid-conversation', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      await service.chatCompletion(
        makeRichParams({
          messages: [
            { content: 'System prompt', role: 'system' },
            { content: 'Make a post', role: 'user' },
            { content: 'Draft', role: 'assistant' },
            { content: 'Produce the drafts', role: 'system' },
          ],
        }),
      );

      expect(sentRequest().system).toEqual([
        expect.objectContaining({ text: 'System prompt' }),
      ]);
      expect(sentRequest().messages).toEqual([
        { content: 'Make a post', role: 'user' },
        { content: 'Draft', role: 'assistant' },
        {
          content: [
            {
              cache_control: cacheControl,
              text: 'Produce the drafts',
              type: 'text',
            },
          ],
          role: 'user',
        },
      ]);
    });

    it('sends no breakpoints for a single-shot call', async () => {
      mockFinalMessage.mockResolvedValue(mockAnthropicResponse);

      await service.chatCompletion({
        ...defaultParams,
        messages: [
          { content: 'System prompt', role: 'system' },
          { content: 'Hello', role: 'user' },
        ],
      });

      expect(sentRequest().system).toBe('System prompt');
      expect(JSON.stringify(sentRequest())).not.toContain('cache_control');
    });

    it('counts cached reads and writes as prompt tokens and reports them', async () => {
      mockFinalMessage.mockResolvedValue({
        ...mockAnthropicResponse,
        usage: {
          cache_creation_input_tokens: 500,
          cache_read_input_tokens: 8_000,
          input_tokens: 100,
          output_tokens: 5,
        },
      });

      const result = await service.chatCompletion(defaultParams);

      expect(result.usage).toEqual({
        completion_tokens: 5,
        prompt_tokens: 8_600,
        prompt_tokens_details: {
          cache_write_tokens: 500,
          cached_tokens: 8_000,
        },
        total_tokens: 8_605,
      });
    });
  });

  describe('structured output', () => {
    const structuredParams: OpenRouterChatCompletionParams = {
      messages: [{ content: 'Plan it', role: 'user' }],
      model: 'anthropic/claude-sonnet-5',
      response_format: {
        json_schema: {
          name: 'content_plan',
          schema: { properties: { name: { type: 'string' } }, type: 'object' },
          strict: true,
        },
        type: 'json_schema',
      },
    };

    it('sends response_format as native structured output, never a forced tool call', async () => {
      // Claude Sonnet 5.5 and Opus 5.5 answer a forced tool_choice with a 400.
      mockFinalMessage.mockResolvedValue({
        content: [{ text: '{"name":"Q1"}', type: 'text' }],
        id: 'msg-1',
        stop_reason: 'end_turn',
        usage: { input_tokens: 10, output_tokens: 5 },
      });

      await service.chatCompletion({
        ...structuredParams,
        model: 'anthropic/claude-sonnet-5.5',
      });

      const [sent] = mockFinalMessage.mock.calls[0] as [
        Record<string, unknown>,
      ];
      expect(sent.tool_choice).toBeUndefined();
      expect(sent.tools).toBeUndefined();
      expect(sent.output_config).toEqual({
        format: {
          schema: {
            additionalProperties: false,
            properties: { name: { type: 'string' } },
            type: 'object',
          },
          type: 'json_schema',
        },
      });
    });

    it('returns the structured JSON as message content', async () => {
      mockFinalMessage.mockResolvedValue({
        content: [
          { thinking: '', signature: 'sig', type: 'thinking' },
          { text: '{"name":"Q1"}', type: 'text' },
        ],
        id: 'msg-1',
        stop_reason: 'end_turn',
        usage: { input_tokens: 10, output_tokens: 5 },
      });

      const result = await service.chatCompletion(structuredParams);

      expect(result.choices[0].message.content).toBe('{"name":"Q1"}');
      expect(result.choices[0].message.tool_calls).toBeUndefined();
      expect(result.choices[0].finish_reason).toBe('stop');
    });

    it('throws with the category when Claude declines', async () => {
      mockFinalMessage.mockResolvedValue({
        content: [],
        id: 'msg-1',
        stop_details: {
          category: 'reasoning_extraction',
          explanation: 'Asked to reproduce internal reasoning.',
          type: 'refusal',
        },
        stop_reason: 'refusal',
        usage: { input_tokens: 10, output_tokens: 0 },
      });

      await expect(service.chatCompletion(structuredParams)).rejects.toThrow(
        'Claude declined the request (category: reasoning_extraction): Asked to reproduce internal reasoning.',
      );
    });

    it('reports a cut-off answer as length', async () => {
      mockFinalMessage.mockResolvedValue({
        content: [{ text: '{"name":', type: 'text' }],
        id: 'msg-1',
        stop_reason: 'max_tokens',
        usage: { input_tokens: 10, output_tokens: 5 },
      });

      const result = await service.chatCompletion(structuredParams);

      expect(result.choices[0].finish_reason).toBe('length');
    });
  });
});
