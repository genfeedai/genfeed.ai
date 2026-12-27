import { ProviderCreditReporter } from '@api/services/integrations/_shared/provider-credit-reporter';
import type {
  OpenRouterChatCompletionParams,
  OpenRouterChatCompletionResponse,
} from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, type TestingModule } from '@nestjs/testing';
import type { ChatCompletionMessageToolCall } from 'openai/resources/chat/completions';

const outages = new Set<string>();
const mockCreate = vi.fn();
const mockFileCreate = vi.fn();
const mockFileDelete = vi.fn();
const mockResponseCreate = vi.fn();

vi.mock('openai', () => {
  const MockOpenAI = vi.fn(function OpenAIMock() {
    return {
      chat: {
        completions: {
          create: mockCreate,
        },
      },
      files: { create: mockFileCreate, delete: mockFileDelete },
      responses: { create: mockResponseCreate },
    };
  });
  return {
    default: MockOpenAI,
    toFile: async (bytes: Buffer, name: string) => ({ bytes, name }),
  };
});

import { OpenAiLlmService } from './openai-llm.service';

const makeParams = (
  overrides: Partial<OpenRouterChatCompletionParams> = {},
): OpenRouterChatCompletionParams => ({
  max_tokens: 512,
  messages: [{ content: 'Hello', role: 'user' }],
  model: 'gpt-4o',
  temperature: 0.7,
  ...overrides,
});

const makeOpenAIResponse = (
  content: string | null = 'Hello back',
  toolCalls?: ChatCompletionMessageToolCall[],
) => ({
  choices: [
    {
      finish_reason: 'stop',
      message: {
        content,
        role: 'assistant',
        tool_calls: toolCalls,
      },
    },
  ],
  id: 'chatcmpl-test-001',
  usage: { completion_tokens: 10, prompt_tokens: 5, total_tokens: 15 },
});

describe('OpenAiLlmService', () => {
  let service: OpenAiLlmService;
  let configService: vi.Mocked<ConfigService>;
  let loggerService: vi.Mocked<LoggerService>;

  beforeEach(async () => {
    mockCreate.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        {
          provide: ProviderCreditReporter,
          useValue: {
            llmFailure: vi.fn(),
            recovered: (name: string) => outages.delete(name),
          },
        },
        OpenAiLlmService,
        {
          provide: ConfigService,
          useValue: { get: vi.fn().mockReturnValue('sk-test-key') },
        },
        {
          provide: LoggerService,
          useValue: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
        },
      ],
    }).compile();

    service = module.get(OpenAiLlmService);
    configService = module.get(ConfigService);
    loggerService = module.get(LoggerService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('keeps a newer refusal when an accepted stream finishes', async () => {
    mockCreate.mockResolvedValueOnce(
      (async function* () {
        outages.add('openai');
        yield { choices: [{ delta: { content: 'ok' } }] };
      })(),
    );
    const reader = (
      await service.streamChatCompletion(makeParams())
    ).getReader();
    await reader.read();
    await reader.read();
    expect(outages.has('openai')).toBe(true);
    outages.clear();
  });

  it.each(['chatCompletion', 'streamChatCompletionAggregated'] as const)(
    'passes Stop to the SDK for %s',
    async (method) => {
      const { signal } = new AbortController();
      mockCreate.mockImplementationOnce(() => {
        throw new Error('test transport');
      });
      await expect(service[method](makeParams({ signal }))).rejects.toThrow(
        'test transport',
      );
      const [body, options] = mockCreate.mock.calls[0];
      expect(options.signal).toBe(signal);
      expect(body).not.toHaveProperty('signal');
    },
  );

  describe('chatCompletion', () => {
    it('preserves image evidence on the native OpenAI route', async () => {
      mockCreate.mockResolvedValue(makeOpenAIResponse());
      const content = [
        { type: 'text', text: 'Assess this image' },
        {
          type: 'image_url',
          image_url: { url: 'https://cdn.example/evidence.jpg' },
        },
      ];
      await service.chatCompletion(
        makeParams({ messages: [{ role: 'user', content }] }),
      );
      expect(mockCreate.mock.calls[0][0].messages).toEqual([
        { role: 'user', content },
      ]);
    });
    it('should return a well-formed response for a simple text completion', async () => {
      mockCreate.mockResolvedValue(makeOpenAIResponse('Hi there'));

      const result: OpenRouterChatCompletionResponse =
        await service.chatCompletion(makeParams());

      expect(result.id).toBe('chatcmpl-test-001');
      expect(result.choices[0]?.message.content).toBe('Hi there');
      expect(result.choices[0]?.message.role).toBe('assistant');
      expect(result.usage.total_tokens).toBe(15);
    });

    it('should strip the openai/ prefix from model name', async () => {
      mockCreate.mockResolvedValue(makeOpenAIResponse());

      await service.chatCompletion(
        makeParams({ model: 'openai/gpt-5.6-terra' }),
      );

      const callArgs = mockCreate.mock.calls[0][0] as Record<string, unknown>;
      expect(callArgs.model).toBe('gpt-5.6-terra');
    });

    it('should omit temperature and max_tokens for reasoning models (o3)', async () => {
      mockCreate.mockResolvedValue(makeOpenAIResponse());

      await service.chatCompletion(
        makeParams({ max_tokens: 1024, model: 'o3-mini', temperature: 1.0 }),
      );

      const callArgs = mockCreate.mock.calls[0][0] as Record<string, unknown>;
      expect(callArgs.temperature).toBeUndefined();
      expect(callArgs.max_tokens).toBeUndefined();
    });

    it('should omit temperature and max_tokens for o4-mini', async () => {
      mockCreate.mockResolvedValue(makeOpenAIResponse());

      await service.chatCompletion(
        makeParams({ max_tokens: 512, model: 'o4-mini', temperature: 0.5 }),
      );

      const callArgs = mockCreate.mock.calls[0][0] as Record<string, unknown>;
      expect(callArgs.temperature).toBeUndefined();
    });

    it.each(['openai/gpt-6.1-terra', 'openai/gpt-6-luna'])(
      'caps output with max_completion_tokens and sends no temperature for %s',
      async (model) => {
        mockCreate.mockResolvedValue(makeOpenAIResponse());

        await service.chatCompletion(
          makeParams({ max_tokens: 700, model, temperature: 0.7 }),
        );

        const callArgs = mockCreate.mock.calls[0][0] as Record<string, unknown>;
        expect(callArgs.temperature).toBeUndefined();
        expect(callArgs.max_tokens).toBeUndefined();
        expect(callArgs.max_completion_tokens).toBe(700);
      },
    );

    it('should map tool_calls from the response correctly', async () => {
      const toolCalls = [
        {
          function: { arguments: '{"q":"weather"}', name: 'search' },
          id: 'call-1',
          type: 'function' as const,
        },
      ];
      mockCreate.mockResolvedValue(makeOpenAIResponse(null, toolCalls));

      const result = await service.chatCompletion(makeParams());

      expect(result.choices[0]?.message.tool_calls).toHaveLength(1);
      expect(result.choices[0]?.message.tool_calls?.[0]?.function.name).toBe(
        'search',
      );
    });

    it('should use apiKeyOverride when provided', async () => {
      mockCreate.mockResolvedValue(makeOpenAIResponse());
      configService.get.mockReturnValue(undefined as never);

      // Should not throw despite no env key set
      await service.chatCompletion(makeParams(), 'sk-override-key');

      expect(mockCreate).toHaveBeenCalled();
    });

    it('should throw when no API key is configured', async () => {
      configService.get.mockReturnValue(undefined as never);

      await expect(service.chatCompletion(makeParams())).rejects.toThrow(
        'Missing provider key: OPENAI_API_KEY',
      );
    });

    it('should log error and re-throw on API failure', async () => {
      mockCreate.mockRejectedValue({ message: 'rate limit', status: 429 });

      await expect(service.chatCompletion(makeParams())).rejects.toMatchObject({
        status: 429,
      });

      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('chatCompletion failed'),
        expect.objectContaining({ status: 429 }),
      );
    });

    it('should return null tool_calls when no tool calls in response', async () => {
      mockCreate.mockResolvedValue(makeOpenAIResponse('plain text', undefined));

      const result = await service.chatCompletion(makeParams());

      expect(result.choices[0]?.message.tool_calls).toBeUndefined();
    });

    it('should extract reasoning_content from o3 response if present', async () => {
      const rawResponse = {
        ...makeOpenAIResponse(null),
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: 'answer',
              reasoning_content: 'chain of thought',
              role: 'assistant',
            },
          },
        ],
      };
      mockCreate.mockResolvedValue(rawResponse);

      const result = await service.chatCompletion(
        makeParams({ model: 'o3-mini' }),
      );

      expect(result.choices[0]?.message.reasoning_content).toBe(
        'chain of thought',
      );
    });
  });

  describe('streamChatCompletion', () => {
    it('should return a ReadableStream', async () => {
      async function* asyncGen() {
        yield { choices: [{ delta: { content: 'Hello' } }] };
        yield { choices: [{ delta: { content: ' world' } }] };
      }
      mockCreate.mockResolvedValue(asyncGen());

      const stream = await service.streamChatCompletion(makeParams());

      expect(stream).toBeInstanceOf(ReadableStream);
    });

    it('should throw when API key is missing for streaming', async () => {
      configService.get.mockReturnValue(undefined as never);

      await expect(service.streamChatCompletion(makeParams())).rejects.toThrow(
        'Missing provider key: OPENAI_API_KEY',
      );
    });
  });

  describe('streamChatCompletionAggregated', () => {
    it('rejects a partial answer when the SDK ends iteration on abort', async () => {
      const controller = new AbortController();
      async function* interrupted() {
        yield { choices: [{ delta: { content: 'partial' } }] };
        controller.abort(new Error('stopped'));
      }
      mockCreate.mockResolvedValue(interrupted());
      await expect(
        service.streamChatCompletionAggregated(
          makeParams({ signal: controller.signal }),
        ),
      ).rejects.toThrow('stopped');
    });

    it('should emit each text delta and aggregate the full content', async () => {
      async function* asyncGen() {
        yield { choices: [{ delta: { content: 'Hello' } }], id: 'chunk-1' };
        yield { choices: [{ delta: { content: ' world' } }] };
        yield {
          choices: [{ delta: {}, finish_reason: 'stop' }],
          usage: { completion_tokens: 2, prompt_tokens: 3, total_tokens: 5 },
        };
      }
      mockCreate.mockResolvedValue(asyncGen());

      const tokens: string[] = [];
      const result = await service.streamChatCompletionAggregated(
        makeParams(),
        undefined,
        async (delta: string) => {
          tokens.push(delta);
        },
      );

      expect(tokens).toEqual(['Hello', ' world']);
      expect(result.choices[0]?.message.content).toBe('Hello world');
      expect(result.choices[0]?.finish_reason).toBe('stop');
      expect(result.id).toBe('chunk-1');
      expect(result.usage.total_tokens).toBe(5);
    });

    it('should request usage via stream_options', async () => {
      async function* asyncGen() {
        yield { choices: [{ delta: { content: 'x' } }] };
      }
      mockCreate.mockResolvedValue(asyncGen());

      await service.streamChatCompletionAggregated(makeParams());

      const callArgs = mockCreate.mock.calls[0][0] as Record<string, unknown>;
      expect(callArgs.stream).toBe(true);
      expect(callArgs.stream_options).toEqual({ include_usage: true });
    });

    it('should accumulate tool-call fragments split across chunks', async () => {
      async function* asyncGen() {
        yield {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    function: { arguments: '', name: 'search' },
                    id: 'call-1',
                    index: 0,
                  },
                ],
              },
            },
          ],
        };
        yield {
          choices: [
            {
              delta: {
                tool_calls: [
                  { function: { arguments: '{"q":"weat' }, index: 0 },
                ],
              },
            },
          ],
        };
        yield {
          choices: [
            {
              delta: {
                tool_calls: [{ function: { arguments: 'her"}' }, index: 0 }],
              },
              finish_reason: 'tool_calls',
            },
          ],
        };
      }
      mockCreate.mockResolvedValue(asyncGen());

      const result = await service.streamChatCompletionAggregated(makeParams());

      const toolCalls = result.choices[0]?.message.tool_calls;
      expect(toolCalls).toHaveLength(1);
      expect(toolCalls?.[0]).toEqual({
        function: { arguments: '{"q":"weather"}', name: 'search' },
        id: 'call-1',
        type: 'function',
      });
      expect(result.choices[0]?.message.content).toBeNull();
      expect(result.choices[0]?.finish_reason).toBe('tool_calls');
    });

    it('should surface provider stream errors', async () => {
      async function* asyncGen() {
        yield { choices: [{ delta: { content: 'partial' } }] };
        throw { message: 'stream disconnected', status: 500 };
      }
      mockCreate.mockResolvedValue(asyncGen());

      await expect(
        service.streamChatCompletionAggregated(makeParams()),
      ).rejects.toMatchObject({ status: 500 });
      expect(loggerService.error).toHaveBeenCalledWith(
        expect.stringContaining('streamChatCompletionAggregated failed'),
        expect.objectContaining({ status: 500 }),
      );
    });
  });

  describe('videoCompletion', () => {
    const videoParams = {
      format: { name: 'review', schema: { type: 'object' }, strict: true },
      instructions: 'Judge the clip',
      maxOutputTokens: 4096,
      media: {
        type: 'input_video' as const,
        video_url: `data:video/mp4;base64,${Buffer.from('clip').toString('base64')}`,
      },
      model: 'openai/gpt-6.3-astra',
      prompt: 'brief',
    };

    beforeEach(() => {
      mockFileCreate.mockReset().mockResolvedValue({ id: 'file-1' });
      mockFileDelete.mockReset().mockResolvedValue({ deleted: true });
      mockResponseCreate.mockReset().mockResolvedValue({
        id: 'resp-1',
        model: 'gpt-6.3-astra',
        output: [
          { type: 'video_read_call' },
          {
            content: [{ text: '{"score":8}', type: 'output_text' }],
            type: 'message',
          },
        ],
        status: 'completed',
        usage: { input_tokens: 900, output_tokens: 20, total_tokens: 920 },
      });
    });

    it('uploads the clip, has Astra watch it and removes the upload', async () => {
      const result = await service.videoCompletion(videoParams);

      expect(mockFileCreate.mock.calls[0][0]).toMatchObject({
        file: { bytes: Buffer.from('clip') },
        purpose: 'user_data',
      });
      expect(mockResponseCreate.mock.calls[0][0]).toMatchObject({
        input: [
          {
            content: [
              { text: 'brief', type: 'input_text' },
              {
                execution: 'server',
                file_id: 'file-1',
                type: 'input_video_reference',
              },
            ],
          },
        ],
        model: 'gpt-6.3-astra',
        store: false,
        tools: [{ execution: 'server', type: 'video_read' }],
      });
      expect(result.choices[0]?.message.content).toBe('{"score":8}');
      expect(result.usage.total_tokens).toBe(920);
      expect(mockFileDelete).toHaveBeenCalledWith('file-1');
    });

    it('removes the upload when the review fails', async () => {
      mockResponseCreate.mockRejectedValue(new Error('overloaded'));
      await expect(service.videoCompletion(videoParams)).rejects.toThrow(
        'overloaded',
      );
      expect(mockFileDelete).toHaveBeenCalledWith('file-1');
    });

    it('keeps the answer when removing the upload fails', async () => {
      mockFileDelete.mockRejectedValue(new Error('gone'));
      const result = await service.videoCompletion(videoParams);
      expect(result.choices[0]?.message.content).toBe('{"score":8}');
    });

    it('refuses a container OpenAI cannot read before uploading it', async () => {
      await expect(
        service.videoCompletion({
          ...videoParams,
          media: {
            type: 'input_video',
            video_url: 'data:video/webm;base64,AAAA',
          },
        }),
      ).rejects.toThrow('MP4');
      expect(mockFileCreate).not.toHaveBeenCalled();
    });
  });
});
