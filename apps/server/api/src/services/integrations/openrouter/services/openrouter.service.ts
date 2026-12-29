import { UPLOAD_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { MissingProviderKeyException } from '@api/helpers/exceptions/missing-provider-key/missing-provider-key.exception';
import { ProviderCreditReporter } from '@api/services/integrations/_shared/provider-credit-reporter';
import { modelAcceptsTemperature } from '@api/services/integrations/llm/model-sampling.util';
import { applyOpenRouterPromptCache } from '@api/services/integrations/llm/prompt-cache.util';
import {
  OPENROUTER_FIRST_PARTY_PROVIDER_POLICY,
  type OpenRouterChatCompletionEvidence,
  type OpenRouterChatCompletionParams,
  type OpenRouterChatCompletionResponse,
  type OpenRouterEmbeddingParams,
  type OpenRouterEmbeddingResponse,
  type OpenRouterEmbeddingTransportOptions,
  type OpenRouterMediaCompletionParams,
  type OpenRouterStreamChunk,
  type OpenRouterStreamTokenHandler,
  type OpenRouterToolCallResponse,
} from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable, Optional } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { normalizeMediaResponse } from './media-response.util';

const REASONING_MANDATORY_ERROR_PATTERN = /reasoning is mandatory/i;
const GENERATION_METADATA_TIMEOUT_MS = 3_000;

/**
 * Models that cannot turn reasoning off and think at medium effort by
 * default. Their thinking tokens count against `max_tokens`. Callers that
 * want a short answer ask for `reasoning.enabled: false`; these models reject
 * that with a 400, and the usual retry at `minimal` fails too because they
 * list no such effort, so the request is sent without the flag instead.
 */
const MANDATORY_REASONING_MODELS: ReadonlySet<string> = new Set([
  MODEL_KEYS.OPENROUTER_GOOGLE_GEMINI_4_HYDROGEN,
  MODEL_KEYS.OPENROUTER_GOOGLE_GEMINI_4_NEON,
]);

/**
 * Mandatory-reasoning models that get the lowest effort when the caller sets
 * no preference. Writing prompts are short and prescriptive, so Neon does not
 * need to think at medium. Hydrogen stays at its default medium effort, which
 * is where its quality gain over the previous product text model comes from.
 */
const LOW_EFFORT_REASONING_MODELS: ReadonlySet<string> = new Set([
  MODEL_KEYS.OPENROUTER_GOOGLE_GEMINI_4_NEON,
]);

interface OpenRouterErrorDetails {
  message: string;
  providerMessage?: string;
  status?: number;
  statusText?: string;
  transportStatus?: number;
}

type UnknownRecord = Record<string, unknown>;

function readObjectLikeOrUndefined(value: unknown): UnknownRecord | undefined {
  return typeof value === 'object' && value !== null
    ? (value as UnknownRecord)
    : undefined;
}

function asHttpStatus(value: unknown): number | undefined {
  const status = typeof value === 'string' ? Number(value) : value;
  return typeof status === 'number' && Number.isInteger(status)
    ? status
    : undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value
    : undefined;
}

function parseRawProviderError(value: unknown): UnknownRecord | undefined {
  if (typeof value !== 'string') {
    return readObjectLikeOrUndefined(value);
  }

  try {
    return readObjectLikeOrUndefined(JSON.parse(value));
  } catch {
    return undefined;
  }
}

/** Provider answers that are a condition of the call, not a fault of ours. */
const HANDLED_PROVIDER_CLIENT_STATUSES: ReadonlySet<number> = new Set([
  400, 403, 404, 410, 422, 429,
]);

/**
 * OpenRouter answers 403, not 402, once a workspace budget or a key's own
 * spending limit is used up: "Workspace monthly budget of $5.00 exceeded",
 * "Key limit exceeded".
 */
const SPENDING_LIMIT_PATTERN = /\b(?:budget|limit)\b.{0,60}\bexceeded\b/i;

@Traced()
@Injectable()
export class OpenRouterService {
  private readonly apiUrl = 'https://openrouter.ai/api/v1/chat/completions';
  private readonly embeddingsUrl = 'https://openrouter.ai/api/v1/embeddings';
  private readonly generationUrl = 'https://openrouter.ai/api/v1/generation';
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
    private readonly httpService: HttpService,
    @Optional() private readonly creditAlerts?: ProviderCreditReporter,
  ) {}

  private resolveApiKey(apiKeyOverride?: string): string {
    const apiKey =
      apiKeyOverride || this.configService.get('OPENROUTER_API_KEY');

    if (!apiKey) {
      throw new MissingProviderKeyException('OpenRouter', 'OPENROUTER_API_KEY');
    }

    return apiKey;
  }

  /** Fails fast, before any receipt or dispatch, when no key can be used. */
  assertApiKeyAvailable(apiKeyOverride?: string): void {
    this.resolveApiKey(apiKeyOverride);
  }

  /**
   * First-party and BYOK requests both send OpenRouter's documented
   * `provider.zdr` + `provider.data_collection` flags. ADR #3012 / #3029.
   */
  private withRetentionPolicy(
    params: OpenRouterChatCompletionParams,
  ): OpenRouterChatCompletionParams {
    const {
      signal: _signal,
      reasoning: requestedReasoning,
      temperature,
      ...rest
    } = applyOpenRouterPromptCache(params);
    const reasoning =
      requestedReasoning?.enabled === false &&
      MANDATORY_REASONING_MODELS.has(params.model)
        ? undefined
        : requestedReasoning;

    return {
      ...rest,
      ...(reasoning === undefined ? {} : { reasoning }),
      // Claude and the reasoning-era OpenAI models do not list `temperature`.
      // With `require_parameters` set, sending it leaves no provider to route to.
      ...(temperature !== undefined && modelAcceptsTemperature(params.model)
        ? { temperature }
        : {}),
      ...(reasoning === undefined &&
      LOW_EFFORT_REASONING_MODELS.has(params.model)
        ? { reasoning: { effort: 'low' } }
        : {}),
      provider: {
        ...params.provider,
        ...OPENROUTER_FIRST_PARTY_PROVIDER_POLICY,
        // A schema needs a provider that enforces it. Claude on Bedrock private
        // endpoints has no structured outputs, so without this OpenRouter may
        // pick one and the response comes back unconstrained.
        ...(params.tools?.length || params.response_format
          ? { require_parameters: true }
          : {}),
      },
    };
  }

  private getSafeErrorDetails(error: unknown): OpenRouterErrorDetails {
    const errorRecord = readObjectLikeOrUndefined(error);
    const response = readObjectLikeOrUndefined(errorRecord?.response);
    const responseData = response?.data;
    const envelope = readObjectLikeOrUndefined(responseData);
    const envelopeError = readObjectLikeOrUndefined(envelope?.error);
    const metadata = readObjectLikeOrUndefined(envelopeError?.metadata);
    const rawEnvelope = parseRawProviderError(metadata?.raw);
    const rawError =
      readObjectLikeOrUndefined(rawEnvelope?.error) ?? rawEnvelope;
    const transportStatus =
      asHttpStatus(response?.status) ?? asHttpStatus(errorRecord?.status);
    const status =
      asHttpStatus(rawError?.code) ??
      asHttpStatus(envelopeError?.code) ??
      transportStatus;
    const providerMessage =
      asNonEmptyString(rawError?.message) ??
      asNonEmptyString(envelopeError?.message) ??
      (typeof responseData === 'string' ? responseData : undefined) ??
      asNonEmptyString(envelope?.message);

    return {
      message:
        providerMessage ??
        asNonEmptyString(errorRecord?.message) ??
        'Unknown OpenRouter error',
      providerMessage,
      status,
      statusText: asNonEmptyString(response?.statusText),
      transportStatus,
    };
  }

  /**
   * Opens the provider outage alert when OpenRouter refuses the platform's own
   * key for lack of credit or budget. A customer's key never does.
   */
  private reportPlatformRefusal(
    error: unknown,
    apiKeyOverride: string | undefined,
  ): boolean {
    if (apiKeyOverride) return false;
    const { providerMessage, transportStatus } =
      this.getSafeErrorDetails(error);
    const isRefused =
      transportStatus === 402 ||
      (transportStatus === 403 &&
        SPENDING_LIMIT_PATTERN.test(providerMessage ?? ''));
    if (isRefused) void this.creditAlerts?.refused('openrouter');
    return isRefused;
  }

  /**
   * A request the provider refused as a client error (a bad argument for the
   * model, a model with no endpoint under the account's data policy, a rate
   * limit) is a condition of that call, and the caller still gets the error to
   * handle. The same statuses are not reported when an axios error carries them
   * (see `buildLoggedErrorReport`); this error is flattened first, so it says
   * so here. 401, 402 and 5xx stay errors: a revoked key, spent credits and a
   * provider outage are ours to see. So does our own key's used-up spending
   * limit, which OpenRouter reports as a 403.
   */
  private logRequestFailure(
    message: string,
    error: unknown,
    isPlatformRefusal: boolean,
  ): void {
    const details = this.getSafeErrorDetails(error);
    const status = details.status ?? details.transportStatus;
    if (
      !isPlatformRefusal &&
      status !== undefined &&
      HANDLED_PROVIDER_CLIENT_STATUSES.has(status)
    ) {
      this.loggerService.warn(message, details);
      return;
    }
    this.loggerService.error(message, details);
  }

  /**
   * Some models (e.g. the Gemini product-text fallback) reject
   * `reasoning.enabled: false` with a 400 "Reasoning is mandatory". Callers that
   * only want a short answer ask for no reasoning; when the model refuses, retry
   * once at minimal effort instead of failing the request.
   */
  private async postChatCompletion<T>(
    params: OpenRouterChatCompletionParams,
    apiKey: string,
  ): Promise<T> {
    const send = (body: OpenRouterChatCompletionParams) =>
      firstValueFrom(
        this.httpService.post<T>(
          this.apiUrl,
          {
            ...this.withRetentionPolicy(body),
            stream: false,
            usage: { include: true },
          },
          {
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              'HTTP-Referer': 'https://genfeed.ai',
              'X-Title': 'Genfeed AI',
            },
            signal: params.signal,
            timeout: UPLOAD_HTTP_TIMEOUT_MS,
          },
        ),
      );

    try {
      return (await send(params)).data;
    } catch (error: unknown) {
      params.signal?.throwIfAborted();
      const details = this.getSafeErrorDetails(error);
      const isReasoningMandatory =
        params.reasoning?.enabled === false &&
        details.status === 400 &&
        REASONING_MANDATORY_ERROR_PATTERN.test(details.providerMessage ?? '');
      if (!isReasoningMandatory) {
        throw error;
      }
      this.loggerService.warn(
        `${this.constructorName}.chatCompletion model ${params.model} requires reasoning; retrying at minimal effort`,
      );
      return (await send({ ...params, reasoning: { effort: 'minimal' } })).data;
    }
  }

  async chatCompletion(
    params: OpenRouterChatCompletionParams,
    apiKeyOverride?: string,
  ): Promise<OpenRouterChatCompletionResponse> {
    const apiKey = this.resolveApiKey(apiKeyOverride);

    try {
      const data =
        await this.postChatCompletion<OpenRouterChatCompletionResponse>(
          params,
          apiKey,
        );

      if (!apiKeyOverride) void this.creditAlerts?.recovered('openrouter');
      return await this.attachExactUsageCost(data, apiKey);
    } catch (error: unknown) {
      const isPlatformRefusal = this.reportPlatformRefusal(
        error,
        apiKeyOverride,
      );
      params.signal?.throwIfAborted();
      this.logRequestFailure(
        `${this.constructorName}.chatCompletion failed`,
        error,
        isPlatformRefusal,
      );
      throw error;
    }
  }

  /** Preserve the completion body and lookup evidence separately for funded callers. */
  async chatCompletionWithEvidence(
    params: OpenRouterChatCompletionParams,
    apiKeyOverride?: string,
  ): Promise<OpenRouterChatCompletionEvidence> {
    const apiKey = this.resolveApiKey(apiKeyOverride);
    let response: unknown;
    try {
      response = await this.postChatCompletion<unknown>(params, apiKey);
      if (!apiKeyOverride) void this.creditAlerts?.recovered('openrouter');
    } catch (error: unknown) {
      const isPlatformRefusal = this.reportPlatformRefusal(
        error,
        apiKeyOverride,
      );
      this.logRequestFailure(
        `${this.constructorName}.chatCompletionWithEvidence failed`,
        error,
        isPlatformRefusal,
      );
      throw error;
    }
    const body = readObjectLikeOrUndefined(response);
    const responseId = asNonEmptyString(body?.id);
    if (
      typeof readObjectLikeOrUndefined(body?.usage)?.cost === 'number' ||
      !responseId
    ) {
      return { response, generationMetadata: null };
    }
    try {
      const metadata = await firstValueFrom(
        this.httpService.get<{ data?: unknown }>(this.generationUrl, {
          headers: { Authorization: `Bearer ${apiKey}` },
          params: { id: responseId },
          timeout: GENERATION_METADATA_TIMEOUT_MS,
        }),
      );
      return { response, generationMetadata: metadata.data.data ?? null };
    } catch (error: unknown) {
      this.loggerService.warn(
        `${this.constructorName}.generationMetadata unavailable`,
        { generationId: responseId, ...this.getSafeErrorDetails(error) },
      );
      return { response, generationMetadata: null };
    }
  }

  /** Native media uses Responses; chat-only adapters must not discard it. */
  async mediaCompletion(
    params: OpenRouterMediaCompletionParams,
    apiKeyOverride?: string,
  ): Promise<OpenRouterChatCompletionResponse> {
    const apiKey = this.resolveApiKey(apiKeyOverride);
    try {
      const response = await firstValueFrom(
        this.httpService.post<unknown>(
          'https://openrouter.ai/api/v1/responses',
          {
            model: params.model,
            instructions: params.instructions,
            input: [
              {
                role: 'user',
                content: [
                  { type: 'input_text', text: params.prompt },
                  params.media,
                ],
              },
            ],
            text: { format: { type: 'json_schema', ...params.format } },
            max_output_tokens: params.maxOutputTokens,
            reasoning: { effort: 'low' },
            stream: false,
            provider: {
              ...OPENROUTER_FIRST_PARTY_PROVIDER_POLICY,
              require_parameters: true,
              ...(params.maxPrice ? { max_price: params.maxPrice } : {}),
            },
          },
          {
            timeout: UPLOAD_HTTP_TIMEOUT_MS,
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              'HTTP-Referer': 'https://genfeed.ai',
              'X-Title': 'Genfeed AI',
            },
          },
        ),
      );
      if (!apiKeyOverride) void this.creditAlerts?.recovered('openrouter');
      return this.attachExactUsageCost(
        normalizeMediaResponse(response.data),
        apiKey,
      );
    } catch (error: unknown) {
      this.reportPlatformRefusal(error, apiKeyOverride);
      // Neither media bytes nor signed asset URLs belong in provider error logs.
      this.loggerService.warn('Media assessment transport unavailable', {
        model: params.model,
        status: this.getSafeErrorDetails(error).status,
      });
      throw new Error('Media assessment transport unavailable');
    }
  }

  /**
   * OpenAI-compatible `/embeddings` call, routed and ZDR-gated the same way
   * as `chatCompletion`. Returns the raw embedding vector for a single input;
   * callers assert the expected dimension since OpenRouter does not.
   */
  async embeddings(
    params: OpenRouterEmbeddingParams,
    apiKeyOverride?: string,
    transport?: OpenRouterEmbeddingTransportOptions,
  ): Promise<OpenRouterEmbeddingResponse> {
    const apiKey = this.resolveApiKey(apiKeyOverride);

    try {
      const response = await firstValueFrom(
        this.httpService.post<OpenRouterEmbeddingResponse>(
          this.embeddingsUrl,
          {
            ...params,
            provider: OPENROUTER_FIRST_PARTY_PROVIDER_POLICY,
          },
          {
            ...(transport?.signal ? { signal: transport.signal } : {}),
            timeout: transport?.timeout ?? UPLOAD_HTTP_TIMEOUT_MS,
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              'HTTP-Referer': 'https://genfeed.ai',
              'X-Title': 'Genfeed AI',
            },
          },
        ),
      );

      if (!apiKeyOverride) void this.creditAlerts?.recovered('openrouter');
      return response.data;
    } catch (error: unknown) {
      this.reportPlatformRefusal(error, apiKeyOverride);
      const { status } = this.getSafeErrorDetails(error);
      if (status === 400) {
        this.loggerService.warn(`${this.constructorName}.embeddings rejected`, {
          status,
        });
      } else {
        this.loggerService.error(`${this.constructorName}.embeddings failed`, {
          status,
        });
      }
      throw error;
    }
  }

  async streamChatCompletion(
    params: OpenRouterChatCompletionParams,
    apiKeyOverride?: string,
  ): Promise<ReadableStream<string>> {
    const apiKey = this.resolveApiKey(apiKeyOverride);

    try {
      const response = await firstValueFrom(
        this.httpService.post(
          this.apiUrl,
          {
            ...this.withRetentionPolicy(params),
            stream: true,
            usage: { include: true },
          },
          {
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              'HTTP-Referer': 'https://genfeed.ai',
              'X-Title': 'Genfeed AI',
            },
            responseType: 'stream',
            timeout: UPLOAD_HTTP_TIMEOUT_MS,
          },
        ),
      );

      const stream = response.data as AsyncIterable<Uint8Array | string>;

      if (!apiKeyOverride) void this.creditAlerts?.recovered('openrouter');
      return new ReadableStream<string>({
        async start(controller) {
          const decoder = new TextDecoder();
          let buffer = '';

          try {
            for await (const chunk of stream) {
              buffer +=
                typeof chunk === 'string'
                  ? chunk
                  : decoder.decode(chunk, { stream: true });

              let boundaryIndex = buffer.indexOf('\n\n');
              while (boundaryIndex >= 0) {
                const rawEvent = buffer.slice(0, boundaryIndex);
                buffer = buffer.slice(boundaryIndex + 2);
                boundaryIndex = buffer.indexOf('\n\n');

                const lines = rawEvent
                  .split('\n')
                  .map((line) => line.trim())
                  .filter((line) => line.startsWith('data:'));

                for (const line of lines) {
                  const payload = line.slice(5).trim();

                  if (!payload || payload === '[DONE]') {
                    continue;
                  }

                  const parsed = JSON.parse(payload) as OpenRouterStreamChunk;
                  const token = parsed.choices[0]?.delta?.content;

                  if (token) {
                    controller.enqueue(token);
                  }
                }
              }
            }

            const flushed = decoder.decode();
            if (flushed) {
              buffer += flushed;
            }

            if (buffer.trim().length > 0) {
              const trailingLines = buffer
                .split('\n')
                .map((line) => line.trim())
                .filter((line) => line.startsWith('data:'));

              for (const line of trailingLines) {
                const payload = line.slice(5).trim();

                if (!payload || payload === '[DONE]') {
                  continue;
                }

                const parsed = JSON.parse(payload) as OpenRouterStreamChunk;
                const token = parsed.choices[0]?.delta?.content;

                if (token) {
                  controller.enqueue(token);
                }
              }
            }

            controller.close();
          } catch (error) {
            controller.error(error);
          }
        },
      });
    } catch (error: unknown) {
      this.reportPlatformRefusal(error, apiKeyOverride);
      this.loggerService.error(
        `${this.constructorName}.streamChatCompletion failed`,
        this.getSafeErrorDetails(error),
      );
      throw error;
    }
  }

  /**
   * Real incremental streaming that also returns the fully aggregated response
   * (text + tool calls + usage). Text deltas surface through `onToken`;
   * tool-call fragments and usage are accumulated across SSE chunks so the
   * resolved value matches `chatCompletion`.
   */
  async streamChatCompletionAggregated(
    params: OpenRouterChatCompletionParams,
    apiKeyOverride?: string,
    onToken?: OpenRouterStreamTokenHandler,
  ): Promise<OpenRouterChatCompletionResponse> {
    const apiKey = this.resolveApiKey(apiKeyOverride);

    try {
      return await this.streamChatCompletionAggregatedOnce(
        params,
        apiKey,
        !apiKeyOverride,
        onToken,
      );
    } catch (error: unknown) {
      this.reportPlatformRefusal(error, apiKeyOverride);
      params.signal?.throwIfAborted();
      this.loggerService.error(
        `${this.constructorName}.streamChatCompletionAggregated failed`,
        this.getSafeErrorDetails(error),
      );
      throw error;
    }
  }

  private async streamChatCompletionAggregatedOnce(
    params: OpenRouterChatCompletionParams,
    apiKey: string,
    hosted: boolean,
    onToken?: OpenRouterStreamTokenHandler,
  ): Promise<OpenRouterChatCompletionResponse> {
    let content = '';
    let reasoningContent: string | null = null;
    let finishReason = 'stop';
    let streamId = '';
    let actualModel = params.model;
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

    const applyChunk = (parsed: OpenRouterStreamChunk): void => {
      if (parsed.id) {
        streamId = parsed.id;
      }
      if (parsed.model) {
        actualModel = parsed.model;
      }
      if (parsed.usage) {
        usage = this.toStreamUsage(parsed.usage);
      }

      const choice = parsed.choices[0];
      if (!choice) {
        return;
      }
      if (choice.finish_reason) {
        finishReason = choice.finish_reason;
      }
      if (choice.delta?.reasoning_content) {
        reasoningContent =
          (reasoningContent ?? '') + choice.delta.reasoning_content;
      }
      if (choice.delta?.tool_calls) {
        for (const tc of choice.delta.tool_calls) {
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
    };

    const response = await firstValueFrom(
      this.httpService.post(
        this.apiUrl,
        {
          ...this.withRetentionPolicy(params),
          stream: true,
          usage: { include: true },
        },
        {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://genfeed.ai',
            'X-Title': 'Genfeed AI',
          },
          responseType: 'stream',
          signal: params.signal,
          timeout: UPLOAD_HTTP_TIMEOUT_MS,
        },
      ),
    );

    if (hosted) void this.creditAlerts?.recovered('openrouter');
    const stream = response.data as AsyncIterable<Uint8Array | string>;
    const decoder = new TextDecoder();
    let buffer = '';

    for await (const chunk of stream) {
      buffer +=
        typeof chunk === 'string'
          ? chunk
          : decoder.decode(chunk, { stream: true });

      let boundaryIndex = buffer.indexOf('\n\n');
      while (boundaryIndex >= 0) {
        const rawEvent = buffer.slice(0, boundaryIndex);
        buffer = buffer.slice(boundaryIndex + 2);
        boundaryIndex = buffer.indexOf('\n\n');
        content += await this.drainStreamEvent(rawEvent, applyChunk, onToken);
      }
    }

    const flushed = decoder.decode();
    if (flushed) {
      buffer += flushed;
    }
    if (buffer.trim().length > 0) {
      content += await this.drainStreamEvent(buffer, applyChunk, onToken);
    }

    const toolCalls: OpenRouterToolCallResponse[] = Array.from(
      toolCallsByIndex.entries(),
    )
      .sort(([a], [b]) => a - b)
      .map(([, tc]) => ({
        function: { arguments: tc.arguments, name: tc.name },
        id: tc.id,
        type: 'function' as const,
      }));

    return await this.attachExactUsageCost(
      {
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
        model: actualModel,
        usage,
      },
      apiKey,
    );
  }

  private toStreamUsage(
    usage: NonNullable<OpenRouterStreamChunk['usage']>,
  ): OpenRouterChatCompletionResponse['usage'] {
    const {
      completion_tokens_details: completionDetails,
      cost,
      prompt_tokens_details: details,
    } = usage;
    return {
      completion_tokens: usage.completion_tokens ?? 0,
      prompt_tokens: usage.prompt_tokens ?? 0,
      total_tokens: usage.total_tokens ?? 0,
      ...(typeof cost === 'number'
        ? { cost, cost_source: 'usage' as const }
        : {}),
      ...(details ? { prompt_tokens_details: details } : {}),
      ...(completionDetails
        ? { completion_tokens_details: completionDetails }
        : {}),
    };
  }

  private async drainStreamEvent(
    rawEvent: string,
    applyChunk: (chunk: OpenRouterStreamChunk) => void,
    onToken?: OpenRouterStreamTokenHandler,
  ): Promise<string> {
    const lines = rawEvent
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('data:'));
    let content = '';

    for (const line of lines) {
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') {
        continue;
      }

      const parsed: unknown = JSON.parse(payload);
      const envelope = readObjectLikeOrUndefined(parsed);
      const streamError = readObjectLikeOrUndefined(envelope?.error);
      if (streamError) {
        const status = asHttpStatus(streamError.code) ?? 502;
        throw Object.assign(
          new Error(
            asNonEmptyString(streamError.message) ?? 'OpenRouter stream failed',
          ),
          {
            response: { data: envelope, status },
            status,
          },
        );
      }

      const chunk = parsed as OpenRouterStreamChunk;
      applyChunk(chunk);

      const token = chunk.choices[0]?.delta?.content;
      if (token) {
        content += token;
        if (onToken) {
          await onToken(token);
        }
      }
    }

    return content;
  }

  private async attachExactUsageCost(
    response: OpenRouterChatCompletionResponse,
    apiKey: string,
  ): Promise<OpenRouterChatCompletionResponse> {
    if (typeof response.usage?.cost === 'number') {
      return {
        ...response,
        usage: { ...response.usage, cost_source: 'usage' },
      };
    }
    if (!response.id) {
      return response;
    }

    try {
      const metadata = await firstValueFrom(
        this.httpService.get<{
          data?: { is_byok?: boolean; model?: string; total_cost?: number };
        }>(this.generationUrl, {
          headers: { Authorization: `Bearer ${apiKey}` },
          params: { id: response.id },
          timeout: GENERATION_METADATA_TIMEOUT_MS,
        }),
      );
      const data = metadata.data.data;
      if (typeof data?.total_cost !== 'number') {
        return response;
      }
      return {
        ...response,
        model: data.model ?? response.model,
        usage: {
          ...response.usage,
          cost: data.total_cost,
          cost_source: 'generation',
          is_byok: data.is_byok,
        },
      };
    } catch (error: unknown) {
      this.loggerService.warn(
        `${this.constructorName}.generationMetadata unavailable`,
        { generationId: response.id, ...this.getSafeErrorDetails(error) },
      );
      return response;
    }
  }
}
