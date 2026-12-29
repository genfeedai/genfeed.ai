import type Anthropic from '@anthropic-ai/sdk';
import type {
  Message,
  MessageParam,
  Tool,
  ToolResultBlockParam,
} from '@anthropic-ai/sdk/resources/messages';
import { MissingProviderKeyException } from '@api/helpers/exceptions/missing-provider-key/missing-provider-key.exception';
import {
  deferredStreamRecovery,
  ProviderCreditReporter,
} from '@api/services/integrations/_shared/provider-credit-reporter';
import { toAnthropicOutputSchema } from '@api/services/integrations/anthropic/services/anthropic-output-schema.util';
import {
  needsExplicitPromptCache,
  PROMPT_CACHE_CONTROL,
} from '@api/services/integrations/llm/prompt-cache.util';
import type {
  OpenRouterChatCompletionParams,
  OpenRouterChatCompletionResponse,
  OpenRouterMessage,
  OpenRouterStreamTokenHandler,
  OpenRouterTool,
  OpenRouterToolCallResponse,
} from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

/** Registry keys for native Anthropic models carry this provider prefix. */
const ANTHROPIC_MODEL_PREFIX = 'anthropic/';

/** `5.5` in `claude-sonnet-5.5` becomes `5-5`. */
const DOTTED_VERSION_PATTERN = /(\d)\.(\d)/g;

@Traced()
@Injectable()
export class AnthropicService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    @Optional() private readonly creditAlerts?: ProviderCreditReporter,
  ) {}

  private resolveApiKey(apiKeyOverride?: string): string {
    const apiKey =
      apiKeyOverride || this.configService.get('ANTHROPIC_API_KEY');

    if (!apiKey) {
      throw new MissingProviderKeyException('Anthropic', 'ANTHROPIC_API_KEY');
    }

    return String(apiKey);
  }

  /** The SDK loads on the first call, so an unused provider costs no memory. */
  private async createClient(apiKey: string): Promise<Anthropic> {
    const { default: AnthropicClient } = await import('@anthropic-ai/sdk');
    return new AnthropicClient({ apiKey });
  }

  /**
   * Extract system prompt from messages and return remaining messages.
   * Anthropic requires system prompt as a separate parameter. Only the leading
   * system messages form it: a later note stays where it was written, so it
   * neither replaces the prompt nor changes the prefix that was cached.
   */
  private extractSystemPrompt(messages: OpenRouterMessage[]): {
    system: string | undefined;
    messages: MessageParam[];
  } {
    const systemTexts: string[] = [];
    const converted: MessageParam[] = [];

    for (const msg of messages) {
      if (msg.role === 'system') {
        const text = typeof msg.content === 'string' ? msg.content : '';
        if (!text) {
          continue;
        }
        if (converted.length === 0) {
          systemTexts.push(text);
        } else {
          converted.push({ content: text, role: 'user' });
        }
        continue;
      }

      if (msg.role === 'assistant') {
        if (msg.tool_calls && msg.tool_calls.length > 0) {
          const content: Anthropic.ContentBlockParam[] = [];

          if (msg.content && typeof msg.content === 'string') {
            content.push({ text: msg.content, type: 'text' });
          }

          for (const tc of msg.tool_calls) {
            let input: Record<string, unknown> = {};
            try {
              input = JSON.parse(tc.function.arguments);
            } catch {
              // Keep empty object if parsing fails
            }

            content.push({
              id: tc.id,
              input,
              name: tc.function.name,
              type: 'tool_use',
            });
          }

          converted.push({ content, role: 'assistant' });
        } else {
          converted.push({
            content: typeof msg.content === 'string' ? msg.content || '' : '',
            role: 'assistant',
          });
        }
        continue;
      }

      if (msg.role === 'tool') {
        // Anthropic uses tool_result blocks within user messages
        const toolResult: ToolResultBlockParam = {
          content: typeof msg.content === 'string' ? msg.content || '' : '',
          tool_use_id: msg.tool_call_id || '',
          type: 'tool_result',
        };

        // Check if the last converted message is a user message with tool results
        const lastMsg = converted[converted.length - 1];
        if (lastMsg?.role === 'user' && Array.isArray(lastMsg.content)) {
          (lastMsg.content as ToolResultBlockParam[]).push(toolResult);
        } else {
          converted.push({
            content: [toolResult],
            role: 'user',
          });
        }
        continue;
      }

      // Regular user message — may contain multimodal content parts
      if (Array.isArray(msg.content)) {
        const blocks: Anthropic.ContentBlockParam[] = [];
        for (const part of msg.content) {
          if (part.type === 'text' && part.text) {
            blocks.push({ text: part.text, type: 'text' });
          } else if (part.type === 'image_url' && part.image_url?.url) {
            blocks.push({
              source: {
                type: 'url',
                url: part.image_url.url,
              },
              type: 'image',
            } as Anthropic.ContentBlockParam);
          }
        }
        converted.push({
          content: blocks.length > 0 ? blocks : '',
          role: 'user',
        });
      } else {
        converted.push({
          content: msg.content || '',
          role: 'user',
        });
      }
    }

    return {
      messages: converted,
      system: systemTexts.join('\n\n') || undefined,
    };
  }

  /** A breakpoint on the last block, so the next round reads this one back. */
  private markLastTurn(messages: MessageParam[]): MessageParam[] {
    const marked = [...messages];

    for (let index = marked.length - 1; index >= 0; index -= 1) {
      const { content, role } = marked[index];
      // The converter only writes user and assistant turns.
      if (role === 'system') {
        continue;
      }
      const blocks: Anthropic.ContentBlockParam[] =
        typeof content === 'string'
          ? content
            ? [{ text: content, type: 'text' }]
            : []
          : content;
      const lastBlock = blocks.at(-1);

      // Thinking blocks do not accept a breakpoint.
      if (
        lastBlock &&
        lastBlock.type !== 'thinking' &&
        lastBlock.type !== 'redacted_thinking'
      ) {
        marked[index] = {
          content: [
            ...blocks.slice(0, -1),
            { ...lastBlock, cache_control: PROMPT_CACHE_CONTROL },
          ],
          role,
        };
        break;
      }
    }

    return marked;
  }

  /**
   * A declined request comes back as HTTP 200 with `stop_reason: refusal` and
   * no text. Throw with Claude's category so callers report the decline
   * instead of an empty answer.
   */
  private assertNotDeclined(response: Message): void {
    if (response.stop_reason !== 'refusal') {
      return;
    }
    const details = response.stop_details;
    throw new Error(
      `Claude declined the request (category: ${details?.category ?? 'none'})${
        details?.explanation ? `: ${details.explanation}` : ''
      }`,
    );
  }

  /** OpenAI-compatible finish reason, so a cut-off answer reads as `length`. */
  private toFinishReason(stopReason: Message['stop_reason']): string {
    if (stopReason === 'tool_use') {
      return 'tool_calls';
    }
    return stopReason === 'max_tokens' ? 'length' : 'stop';
  }

  /** Convert OpenRouter tool format to Anthropic tool format. */
  private convertTools(tools: OpenRouterTool[]): Tool[] {
    return tools.map((tool) => ({
      description: tool.function.description,
      input_schema: tool.function.parameters as Tool['input_schema'],
      name: tool.function.name,
    }));
  }

  /**
   * Convert Anthropic response to OpenRouter-compatible format. `registryKey`
   * is the `anthropic/`-prefixed key the caller asked for (not the native id
   * sent to the SDK), so billing prices the round against the catalogue row.
   */
  private convertResponse(
    response: Message,
    registryKey: string,
  ): OpenRouterChatCompletionResponse {
    let textContent: string | null = null;
    const toolCalls: OpenRouterToolCallResponse[] = [];

    for (const block of response.content) {
      if (block.type === 'text') {
        textContent = (block as { type: 'text'; text: string }).text;
      } else if (block.type === 'tool_use') {
        const toolBlock = block as {
          type: 'tool_use';
          id: string;
          name: string;
          input: unknown;
        };
        toolCalls.push({
          function: {
            arguments: JSON.stringify(toolBlock.input),
            name: toolBlock.name,
          },
          id: toolBlock.id,
          type: 'function',
        });
      }
    }

    const { input_tokens: inputTokens, output_tokens: outputTokens } =
      response.usage;
    const cacheReadTokens = response.usage.cache_read_input_tokens;
    const cacheWriteTokens = response.usage.cache_creation_input_tokens;
    // Anthropic's `input_tokens` leaves cached tokens out; the OpenAI shape the
    // callers bill from counts the whole prompt.
    const promptTokens =
      inputTokens + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0);

    return {
      choices: [
        {
          finish_reason: this.toFinishReason(response.stop_reason),
          message: {
            content: textContent,
            role: 'assistant',
            tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
          },
        },
      ],
      id: response.id,
      model: registryKey,
      usage: {
        completion_tokens: outputTokens,
        prompt_tokens: promptTokens,
        total_tokens: promptTokens + outputTokens,
        ...(typeof cacheReadTokens === 'number' ||
        typeof cacheWriteTokens === 'number'
          ? {
              prompt_tokens_details: {
                cache_write_tokens: cacheWriteTokens ?? 0,
                cached_tokens: cacheReadTokens ?? 0,
              },
            }
          : {}),
      },
    };
  }

  /**
   * Native SDK id for a registry key. The registry (and OpenRouter) spell
   * versions with a dot (`claude-sonnet-5.5`); Anthropic's own API spells them
   * with a hyphen (`claude-sonnet-5-5`).
   */
  private toNativeModel(model: string): string {
    const bare = model.startsWith(ANTHROPIC_MODEL_PREFIX)
      ? model.slice(ANTHROPIC_MODEL_PREFIX.length)
      : model;

    return bare.replace(DOTTED_VERSION_PATTERN, '$1-$2');
  }

  /** The `anthropic/`-prefixed registry key for whatever the caller passed. */
  private toRegistryKey(model: string): string {
    return model.startsWith(ANTHROPIC_MODEL_PREFIX)
      ? model
      : `${ANTHROPIC_MODEL_PREFIX}${model}`;
  }

  /**
   * Resolve the correct max_tokens for a model.
   * Anthropic requires max_tokens and different models have different limits.
   */
  private resolveMaxTokens(model: string, requestedMax?: number): number {
    const defaultMax = 4096;

    if (requestedMax && requestedMax > 0) {
      return requestedMax;
    }

    // Opus and Sonnet 4.x models support up to 16384 output tokens
    if (model.includes('opus') || model.includes('sonnet-4')) {
      return defaultMax;
    }

    return defaultMax;
  }

  private toToolChoice(
    toolChoice: NonNullable<OpenRouterChatCompletionParams['tool_choice']>,
  ): Anthropic.MessageCreateParams['tool_choice'] {
    if (typeof toolChoice === 'object') {
      return { name: toolChoice.function.name, type: 'tool' };
    }
    return { type: toolChoice };
  }

  /** The Messages API request shared by the plain and streaming calls. */
  private buildRequestParams(
    params: OpenRouterChatCompletionParams,
  ): Anthropic.MessageCreateParamsNonStreaming {
    // Strip provider prefix (anthropic/) from model name
    const model = this.toNativeModel(params.model);
    const { messages, system } = this.extractSystemPrompt(params.messages);
    const isCached = needsExplicitPromptCache({
      ...params,
      model: this.toRegistryKey(params.model),
    });

    const requestParams: Anthropic.MessageCreateParamsNonStreaming = {
      max_tokens: this.resolveMaxTokens(model, params.max_tokens),
      messages: isCached ? this.markLastTurn(messages) : messages,
      model,
    };

    if (system) {
      requestParams.system = isCached
        ? [{ cache_control: PROMPT_CACHE_CONTROL, text: system, type: 'text' }]
        : system;
    }

    if (params.response_format && !params.tools?.length) {
      // Native structured output: the JSON arrives as the text block, where
      // `response_format` callers read it. A forced tool call would 400 on
      // Claude Sonnet 5.5 and Opus 5.5, which reject forced tool_choice.
      requestParams.output_config = {
        format: {
          schema: toAnthropicOutputSchema(
            params.response_format.json_schema.schema,
          ) as Record<string, unknown>,
          type: 'json_schema',
        },
      };
    } else if (params.tools && params.tools.length > 0) {
      const tools = this.convertTools(params.tools);
      requestParams.tools = isCached
        ? tools.map((tool, index) =>
            index === tools.length - 1
              ? { ...tool, cache_control: PROMPT_CACHE_CONTROL }
              : tool,
          )
        : tools;

      // `none` keeps the tools: dropping them would change the cached prefix.
      if (params.tool_choice) {
        requestParams.tool_choice = this.toToolChoice(params.tool_choice);
      }
    }

    return requestParams;
  }

  async chatCompletion(
    params: OpenRouterChatCompletionParams,
    apiKeyOverride?: string,
  ): Promise<OpenRouterChatCompletionResponse> {
    const apiKey = this.resolveApiKey(apiKeyOverride);
    const client = await this.createClient(apiKey);
    const recover = deferredStreamRecovery(
      this.creditAlerts,
      'anthropic',
      apiKeyOverride,
    );

    try {
      const requestParams = this.buildRequestParams(params);
      // The SDK refuses a long answer that is not streamed.
      const response = await client.messages
        .stream(requestParams, { signal: params.signal })
        .finalMessage();
      recover();
      this.assertNotDeclined(response);
      return this.convertResponse(response, this.toRegistryKey(params.model));
    } catch (error: unknown) {
      if (!apiKeyOverride) this.creditAlerts?.llmFailure('anthropic', error);
      params.signal?.throwIfAborted();
      this.loggerService.error(
        `${this.constructorName}.chatCompletion failed`,
        this.getSafeErrorDetails(error),
      );
      throw error;
    }
  }

  async streamChatCompletion(
    params: OpenRouterChatCompletionParams,
    apiKeyOverride?: string,
  ): Promise<ReadableStream<string>> {
    const apiKey = this.resolveApiKey(apiKeyOverride);
    const client = await this.createClient(apiKey);
    const recover = deferredStreamRecovery(
      this.creditAlerts,
      'anthropic',
      apiKeyOverride,
    );

    try {
      const stream = client.messages.stream(this.buildRequestParams(params));

      return new ReadableStream<string>({
        start: async (controller) => {
          try {
            for await (const event of stream) {
              if (
                event.type === 'content_block_delta' &&
                'delta' in event &&
                (event.delta as { type: string; text?: string }).type ===
                  'text_delta'
              ) {
                controller.enqueue(
                  (event.delta as { type: string; text: string }).text,
                );
              }
            }
            recover();
            controller.close();
          } catch (error) {
            if (!apiKeyOverride)
              this.creditAlerts?.llmFailure('anthropic', error);
            controller.error(error);
          }
        },
      });
    } catch (error: unknown) {
      if (!apiKeyOverride) this.creditAlerts?.llmFailure('anthropic', error);
      this.loggerService.error(
        `${this.constructorName}.streamChatCompletion failed`,
        this.getSafeErrorDetails(error),
      );
      throw error;
    }
  }

  /**
   * Real incremental streaming that also returns the fully aggregated response
   * (text + tool calls + usage). Text deltas are surfaced through `onToken` as
   * the model generates them; the resolved value is the same OpenRouter-shaped
   * response `chatCompletion` returns, so the caller's tool-loop, credit, and
   * persistence logic stay unchanged.
   */
  async streamChatCompletionAggregated(
    params: OpenRouterChatCompletionParams,
    apiKeyOverride?: string,
    onToken?: OpenRouterStreamTokenHandler,
  ): Promise<OpenRouterChatCompletionResponse> {
    const apiKey = this.resolveApiKey(apiKeyOverride);
    const client = await this.createClient(apiKey);
    const recover = deferredStreamRecovery(
      this.creditAlerts,
      'anthropic',
      apiKeyOverride,
    );

    try {
      const stream = client.messages.stream(this.buildRequestParams(params), {
        signal: params.signal,
      });

      for await (const event of stream) {
        if (
          event.type === 'content_block_delta' &&
          'delta' in event &&
          (event.delta as { type: string; text?: string }).type === 'text_delta'
        ) {
          const text = (event.delta as { type: string; text: string }).text;
          if (text && onToken) {
            await onToken(text);
          }
        }
      }

      const finalMessage = await stream.finalMessage();

      recover();
      return this.convertResponse(
        finalMessage as Message,
        this.toRegistryKey(params.model),
      );
    } catch (error: unknown) {
      if (!apiKeyOverride) this.creditAlerts?.llmFailure('anthropic', error);
      params.signal?.throwIfAborted();
      this.loggerService.error(
        `${this.constructorName}.streamChatCompletionAggregated failed`,
        this.getSafeErrorDetails(error),
      );
      throw error;
    }
  }

  private getSafeErrorDetails(error: unknown): Record<string, unknown> {
    const errorRecord = error as {
      message?: string;
      status?: number;
      error?: { message?: string; type?: string };
    };

    return {
      message: errorRecord?.message ?? 'Unknown Anthropic error',
      providerMessage: errorRecord?.error?.message,
      status: errorRecord?.status,
      type: errorRecord?.error?.type,
    };
  }
}
