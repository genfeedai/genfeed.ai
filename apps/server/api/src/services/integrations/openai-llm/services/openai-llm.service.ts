import { MissingProviderKeyException } from '@api/helpers/exceptions/missing-provider-key/missing-provider-key.exception';
import { ProviderCreditAlerts } from '@api/services/integrations/_shared/provider-credit-alerts.service';
import { buildOpenAiSamplingParams } from '@api/services/integrations/llm/model-sampling.util';
import type {
  OpenRouterChatCompletionParams,
  OpenRouterChatCompletionResponse,
  OpenRouterMediaCompletionParams,
  OpenRouterStreamTokenHandler,
  OpenRouterToolCallResponse,
} from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { normalizeMediaResponse } from '@api/services/integrations/openrouter/services/media-response.util';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';
import type OpenAI from 'openai';
import type {
  ChatCompletionContentPart,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';

const OPENAI_MODEL_PREFIX_PATTERN = /^openai\//;
const MP4_DATA_URL_PREFIX = 'data:video/mp4;base64,';
/** OpenAI's shortest file lifetime: the backstop when deletion fails. */
const VIDEO_UPLOAD_TTL_SECONDS = 3600;

@Traced()
@Injectable()
export class OpenAiLlmService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    @Optional() private readonly creditAlerts?: ProviderCreditAlerts,
  ) {}

  private resolveApiKey(apiKeyOverride?: string): string {
    const apiKey = apiKeyOverride || this.configService.get('OPENAI_API_KEY');

    if (!apiKey) {
      throw new MissingProviderKeyException('OpenAI', 'OPENAI_API_KEY');
    }

    return String(apiKey);
  }

  /** The SDK loads on the first call, so an unused provider costs no memory. */
  private async createClient(apiKey: string): Promise<OpenAI> {
    const { default: OpenAIClient } = await import('openai');
    return new OpenAIClient({ apiKey });
  }

  private toTextContent(
    content:
      | string
      | null
      | OpenRouterChatCompletionParams['messages'][number]['content'],
  ): string | null {
    if (typeof content === 'string' || content === null) {
      return content;
    }

    return content.map((part) => part.text ?? '').join('');
  }

  /**
   * Convert OpenRouter messages to OpenAI SDK format.
   * Nearly 1:1 since OpenRouter uses OpenAI-compatible format.
   */
  private convertMessages(
    messages: OpenRouterChatCompletionParams['messages'],
  ): ChatCompletionMessageParam[] {
    return messages.map((msg) => {
      const content = this.toTextContent(msg.content);

      if (msg.role === 'system') {
        return { content: content || '', role: 'system' as const };
      }

      if (msg.role === 'assistant') {
        if (msg.tool_calls && msg.tool_calls.length > 0) {
          return {
            content,
            role: 'assistant' as const,
            tool_calls: msg.tool_calls.map((tc) => ({
              function: {
                arguments: tc.function.arguments,
                name: tc.function.name,
              },
              id: tc.id,
              type: 'function' as const,
            })),
          };
        }

        return {
          content,
          role: 'assistant' as const,
        };
      }

      if (msg.role === 'tool') {
        return {
          content: content || '',
          role: 'tool' as const,
          tool_call_id: msg.tool_call_id || '',
        };
      }

      const userContent: string | ChatCompletionContentPart[] = Array.isArray(
        msg.content,
      )
        ? msg.content.map((part): ChatCompletionContentPart => {
            if (part.type === 'text' && typeof part.text === 'string')
              return { type: 'text', text: part.text };
            if (part.type === 'image_url' && part.image_url?.url)
              return {
                type: 'image_url',
                image_url: { url: part.image_url.url },
              };
            throw new Error('Unsupported or invalid OpenAI content part');
          })
        : content || '';
      return { content: userContent, role: 'user' as const };
    });
  }

  /**
   * Convert OpenRouter tools to OpenAI SDK format.
   */
  private convertTools(
    tools: OpenRouterChatCompletionParams['tools'],
  ): ChatCompletionTool[] | undefined {
    if (!tools || tools.length === 0) {
      return undefined;
    }

    return tools.map((tool) => ({
      function: {
        description: tool.function.description,
        name: tool.function.name,
        parameters: tool.function.parameters,
      },
      type: 'function' as const,
    }));
  }

  async chatCompletion(
    params: OpenRouterChatCompletionParams,
    apiKeyOverride?: string,
  ): Promise<OpenRouterChatCompletionResponse> {
    const client = await this.createClient(this.resolveApiKey(apiKeyOverride));

    try {
      // Strip the `openai/` provider prefix from the model name
      const model = params.model.replace(OPENAI_MODEL_PREFIX_PATTERN, '');
      const messages = this.convertMessages(params.messages);
      const tools = this.convertTools(params.tools);

      const requestParams: Record<string, unknown> = {
        messages,
        model,
        stream: false,
      };

      Object.assign(requestParams, buildOpenAiSamplingParams(model, params));

      // Structured outputs read the OpenAI-shaped `response_format`.
      if (params.response_format) {
        requestParams.response_format = params.response_format;
      }

      if (tools) {
        requestParams.tools = tools;

        if (params.tool_choice === 'auto') {
          requestParams.tool_choice = 'auto';
        } else if (params.tool_choice === 'none') {
          requestParams.tool_choice = 'none';
        } else if (
          typeof params.tool_choice === 'object' &&
          params.tool_choice.type === 'function'
        ) {
          requestParams.tool_choice = {
            function: { name: params.tool_choice.function.name },
            type: 'function',
          };
        }
      }

      const response = await client.chat.completions.create(
        requestParams as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming,
        { signal: params.signal },
      );

      if (!apiKeyOverride) void this.creditAlerts?.recovered('openai');
      const choice = response.choices[0];

      const toolCalls: OpenRouterToolCallResponse[] | undefined =
        choice?.message?.tool_calls
          ?.filter(
            (
              tc,
            ): tc is {
              id: string;
              type: 'function';
              function: { name: string; arguments: string };
            } => tc.type === 'function' && 'function' in tc,
          )
          .map((tc) => ({
            function: {
              arguments: tc.function.arguments,
              name: tc.function.name,
            },
            id: tc.id,
            type: 'function' as const,
          }));

      // Extract reasoning_content from OpenAI reasoning models (o3, o4-mini)
      const rawMessage = choice?.message as unknown as
        | Record<string, unknown>
        | undefined;
      const reasoningContent =
        (rawMessage?.reasoning_content as string | null) ?? null;

      return {
        choices: [
          {
            finish_reason: choice?.finish_reason || 'stop',
            message: {
              content: choice?.message?.content ?? null,
              reasoning_content: reasoningContent,
              role: 'assistant',
              tool_calls:
                toolCalls && toolCalls.length > 0 ? toolCalls : undefined,
            },
          },
        ],
        id: response.id,
        model: params.model,
        usage: {
          completion_tokens: response.usage?.completion_tokens ?? 0,
          prompt_tokens: response.usage?.prompt_tokens ?? 0,
          total_tokens: response.usage?.total_tokens ?? 0,
        },
      };
    } catch (error: unknown) {
      if (!apiKeyOverride) this.creditAlerts?.llmFailure('openai', error);
      params.signal?.throwIfAborted();
      this.loggerService.error(
        `${this.constructorName}.chatCompletion failed`,
        this.getSafeErrorDetails(error),
      );
      throw error;
    }
  }

  /**
   * Watches an MP4 with OpenAI's server-side `video_read` tool. The clip has to
   * be uploaded first, so it is deleted as soon as the answer is in, and
   * expires on its own if that deletion fails.
   */
  async videoCompletion(
    params: OpenRouterMediaCompletionParams,
    apiKeyOverride?: string,
  ): Promise<OpenRouterChatCompletionResponse> {
    if (
      params.media.type !== 'input_video' ||
      !params.media.video_url.startsWith(MP4_DATA_URL_PREFIX)
    ) {
      throw new Error('OpenAI video review accepts inline MP4 video only');
    }
    const bytes = Buffer.from(
      params.media.video_url.slice(MP4_DATA_URL_PREFIX.length),
      'base64',
    );
    const client = await this.createClient(this.resolveApiKey(apiKeyOverride));
    let fileId: string | undefined;

    try {
      const { toFile } = await import('openai');
      const file = await client.files.create({
        expires_after: {
          anchor: 'created_at',
          seconds: VIDEO_UPLOAD_TTL_SECONDS,
        },
        file: await toFile(bytes, 'video.mp4', { type: 'video/mp4' }),
        purpose: 'user_data',
      });
      fileId = file.id;

      // The SDK types do not describe `video_read` yet.
      const request: Record<string, unknown> = {
        input: [
          {
            content: [
              { text: params.prompt, type: 'input_text' },
              {
                execution: 'server',
                file_id: fileId,
                type: 'input_video_reference',
              },
            ],
            role: 'user',
          },
        ],
        instructions: params.instructions,
        max_output_tokens: params.maxOutputTokens,
        model: params.model.replace(OPENAI_MODEL_PREFIX_PATTERN, ''),
        reasoning: { effort: 'low' },
        store: false,
        stream: false,
        text: { format: { type: 'json_schema', ...params.format } },
        tools: [{ execution: 'server', type: 'video_read' }],
      };
      const response = await client.responses.create(
        request as unknown as OpenAI.Responses.ResponseCreateParamsNonStreaming,
      );

      if (!apiKeyOverride) void this.creditAlerts?.recovered('openai');
      return normalizeMediaResponse(response);
    } catch (error: unknown) {
      if (!apiKeyOverride) this.creditAlerts?.llmFailure('openai', error);
      this.loggerService.error(
        `${this.constructorName}.videoCompletion failed`,
        this.getSafeErrorDetails(error),
      );
      throw error;
    } finally {
      if (fileId) {
        await this.deleteUploadedVideo(client, fileId);
      }
    }
  }

  private async deleteUploadedVideo(
    client: OpenAI,
    fileId: string,
  ): Promise<void> {
    try {
      await client.files.delete(fileId);
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName}.deleteUploadedVideo failed`,
        this.getSafeErrorDetails(error),
      );
    }
  }

  async streamChatCompletion(
    params: OpenRouterChatCompletionParams,
    apiKeyOverride?: string,
  ): Promise<ReadableStream<string>> {
    const client = await this.createClient(this.resolveApiKey(apiKeyOverride));

    try {
      const model = params.model.replace(OPENAI_MODEL_PREFIX_PATTERN, '');
      const messages = this.convertMessages(params.messages);
      const tools = this.convertTools(params.tools);

      const requestParams: Record<string, unknown> = {
        messages,
        model,
        stream: true,
      };

      Object.assign(requestParams, buildOpenAiSamplingParams(model, params));

      if (tools) {
        requestParams.tools = tools;
      }

      const stream = await client.chat.completions.create(
        requestParams as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming,
      );

      return new ReadableStream<string>({
        start: async (controller) => {
          try {
            for await (const chunk of stream) {
              const delta = chunk.choices[0]?.delta;
              if (delta?.content) {
                controller.enqueue(delta.content);
              }
            }
            if (!apiKeyOverride) void this.creditAlerts?.recovered('openai');
            controller.close();
          } catch (error) {
            if (!apiKeyOverride) this.creditAlerts?.llmFailure('openai', error);
            controller.error(error);
          }
        },
      });
    } catch (error: unknown) {
      if (!apiKeyOverride) this.creditAlerts?.llmFailure('openai', error);
      this.loggerService.error(
        `${this.constructorName}.streamChatCompletion failed`,
        this.getSafeErrorDetails(error),
      );
      throw error;
    }
  }

  /**
   * Real incremental streaming that also returns the fully aggregated response
   * (text + tool calls + usage). Text deltas surface through `onToken`; tool-call fragments
   * and usage are accumulated so the resolved value matches `chatCompletion`.
   */
  async streamChatCompletionAggregated(
    params: OpenRouterChatCompletionParams,
    apiKeyOverride?: string,
    onToken?: OpenRouterStreamTokenHandler,
  ): Promise<OpenRouterChatCompletionResponse> {
    const client = await this.createClient(this.resolveApiKey(apiKeyOverride));

    try {
      const model = params.model.replace(OPENAI_MODEL_PREFIX_PATTERN, '');
      const messages = this.convertMessages(params.messages);
      const tools = this.convertTools(params.tools);

      const requestParams: Record<string, unknown> = {
        messages,
        model,
        stream: true,
        stream_options: { include_usage: true },
      };

      Object.assign(requestParams, buildOpenAiSamplingParams(model, params));

      if (tools) {
        requestParams.tools = tools;
      }

      const stream = await client.chat.completions.create(
        requestParams as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming,
        { signal: params.signal },
      );

      if (!apiKeyOverride) void this.creditAlerts?.recovered('openai');
      let content = '';
      let reasoningContent: string | null = null;
      let finishReason = 'stop';
      let streamId = '';
      let usage: OpenRouterChatCompletionResponse['usage'] = {
        completion_tokens: 0,
        prompt_tokens: 0,
        total_tokens: 0,
      };
      // Tool-call fragments arrive split across chunks, keyed by index.
      const toolCallsByIndex = new Map<
        number,
        { id: string; name: string; arguments: string }
      >();

      for await (const chunk of stream) {
        if (chunk.id) {
          streamId = chunk.id;
        }
        if (chunk.usage) {
          usage = {
            completion_tokens: chunk.usage.completion_tokens ?? 0,
            prompt_tokens: chunk.usage.prompt_tokens ?? 0,
            total_tokens: chunk.usage.total_tokens ?? 0,
          };
        }

        const choice = chunk.choices[0];
        if (!choice) {
          continue;
        }

        if (choice.finish_reason) {
          finishReason = choice.finish_reason;
        }

        const delta = choice.delta as
          | {
              content?: string | null;
              reasoning_content?: string | null;
              tool_calls?: Array<{
                index: number;
                id?: string;
                function?: { name?: string; arguments?: string };
              }>;
            }
          | undefined;

        if (delta?.reasoning_content) {
          reasoningContent = (reasoningContent ?? '') + delta.reasoning_content;
        }

        if (delta?.content) {
          content += delta.content;
          if (onToken) {
            await onToken(delta.content);
          }
        }

        if (delta?.tool_calls) {
          for (const tc of delta.tool_calls) {
            const existing = toolCallsByIndex.get(tc.index) ?? {
              arguments: '',
              id: '',
              name: '',
            };
            if (tc.id) {
              existing.id = tc.id;
            }
            if (tc.function?.name) {
              existing.name = tc.function.name;
            }
            if (tc.function?.arguments) {
              existing.arguments += tc.function.arguments;
            }
            toolCallsByIndex.set(tc.index, existing);
          }
        }
      }

      // A stopped SDK stream can end iteration without throwing.
      params.signal?.throwIfAborted();
      const toolCalls = this.toToolCalls(toolCallsByIndex);

      return {
        choices: [
          {
            finish_reason: finishReason,
            message: {
              content: content || null,
              reasoning_content: reasoningContent,
              role: 'assistant',
              tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
            },
          },
        ],
        id: streamId,
        model: params.model,
        usage,
      };
    } catch (error: unknown) {
      if (!apiKeyOverride) this.creditAlerts?.llmFailure('openai', error);
      params.signal?.throwIfAborted();
      this.loggerService.error(
        `${this.constructorName}.streamChatCompletionAggregated failed`,
        this.getSafeErrorDetails(error),
      );
      throw error;
    }
  }

  private toToolCalls(
    toolCallsByIndex: ReadonlyMap<
      number,
      { arguments: string; id: string; name: string }
    >,
  ): OpenRouterToolCallResponse[] {
    return Array.from(toolCallsByIndex.entries())
      .sort(([a], [b]) => a - b)
      .map(([, toolCall]) => ({
        function: {
          arguments: toolCall.arguments,
          name: toolCall.name,
        },
        id: toolCall.id,
        type: 'function' as const,
      }));
  }

  private getSafeErrorDetails(error: unknown): Record<string, unknown> {
    const errorRecord = error as {
      message?: string;
      status?: number;
      error?: { message?: string; type?: string; code?: string };
    };

    return {
      code: errorRecord?.error?.code,
      message: errorRecord?.message ?? 'Unknown OpenAI error',
      providerMessage: errorRecord?.error?.message,
      status: errorRecord?.status,
      type: errorRecord?.error?.type,
    };
  }
}
