import { ByokService } from '@api/services/byok/byok.service';
import { AnthropicService } from '@api/services/integrations/anthropic/services/anthropic.service';
import { DedicatedTextRouteService } from '@api/services/integrations/llm/dedicated-text-route.service';
import type { ILlmCompletionRoute } from '@api/services/integrations/llm/dto/llm-completion-route.dto';
import type { LlmStructuredCompletionParams } from '@api/services/integrations/llm/dto/llm-structured-output.dto';
import { LlmCompletionTelemetryService } from '@api/services/integrations/llm/llm-completion-telemetry.service';
import {
  buildStructuredResponseFormat,
  runStructuredCompletion,
  toStructuredJsonSchema,
} from '@api/services/integrations/llm/structured-output.util';
import { OpenAiLlmService } from '@api/services/integrations/openai-llm/services/openai-llm.service';
import { OpenAiOAuthService } from '@api/services/integrations/openai-llm/services/openai-oauth.service';
import type {
  OpenRouterChatCompletionParams,
  OpenRouterChatCompletionResponse,
  OpenRouterMediaCompletionParams,
  OpenRouterMessage,
  OpenRouterStreamTokenHandler,
} from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import { ByokProvider } from '@genfeedai/contracts';
import { AGENT_CHAT_MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { ILlmCompletionCallContext } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import type { ZodType } from 'zod';

type LlmProvider = 'anthropic' | 'dedicated' | 'openai' | 'openrouter';

@Traced()
@Injectable()
export class LlmDispatcherService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly configService: ConfigService,
    private readonly anthropicService: AnthropicService,
    private readonly openAiLlmService: OpenAiLlmService,
    private readonly openAiOAuthService: OpenAiOAuthService,
    private readonly openRouterService: OpenRouterService,
    private readonly byokService: ByokService,
    private readonly llmCompletionTelemetryService: LlmCompletionTelemetryService,
    private readonly dedicatedTextRouteService: DedicatedTextRouteService,
  ) {}

  /**
   * Preferred provider from model id prefix only (no key availability).
   */
  private preferredProviderForModel(
    model: string,
  ): ILlmCompletionRoute['provider'] {
    if (model.startsWith('anthropic/')) {
      return 'anthropic';
    }

    if (model.startsWith('openai/')) {
      return 'openai';
    }

    // Everything else (deepseek/, x-ai/, google/, etc.) routes through OpenRouter
    return 'openrouter';
  }

  private hasPlatformKey(provider: LlmProvider): boolean {
    const envKey =
      provider === 'openai'
        ? 'OPENAI_API_KEY'
        : provider === 'anthropic'
          ? 'ANTHROPIC_API_KEY'
          : provider === 'openrouter'
            ? 'OPENROUTER_API_KEY'
            : null;

    if (!envKey) {
      return false;
    }

    const value = this.configService.get(envKey);
    return typeof value === 'string' && value.trim().length > 0;
  }

  /**
   * Whether this model's calls run on the organization's own provider key. A
   * dedicated instance is billed, so it is not. A key that cannot be read
   * throws: guessing would charge for a call the organization already pays for.
   */
  async usesOwnKey(model: string, organizationId: string): Promise<boolean> {
    if (
      await this.dedicatedTextRouteService.isDedicatedModel(
        organizationId,
        model,
      )
    ) {
      return false;
    }
    return (await this.resolveHostedRoute(model, organizationId)).route.isByok;
  }

  /**
   * Pick provider + BYOK override. `openai/*` / `anthropic/*` use the native
   * client only when a platform or BYOK key exists; otherwise fall back to
   * OpenRouter (same model id — OpenRouter serves those catalogs).
   */
  private async resolveRoute(
    model: string,
    organizationId?: string,
  ): Promise<{ apiKeyOverride?: string; provider: LlmProvider }> {
    const preferred = this.preferredProviderForModel(model);

    let apiKeyOverride: string | undefined;
    if (organizationId) {
      apiKeyOverride = await this.resolveApiKey(organizationId, preferred);
    }

    if (
      preferred === 'openrouter' ||
      apiKeyOverride ||
      this.hasPlatformKey(preferred)
    ) {
      return { apiKeyOverride, provider: preferred };
    }

    let openRouterOverride: string | undefined;
    if (organizationId) {
      openRouterOverride = await this.resolveApiKey(
        organizationId,
        'openrouter',
      );
    }

    this.loggerService.log(
      `${this.constructorName}: No ${preferred} key — routing ${model} via openrouter`,
    );

    return { apiKeyOverride: openRouterOverride, provider: 'openrouter' };
  }

  /**
   * Resolve the BYOK provider enum for a given LLM provider.
   */
  private resolveByokProvider(provider: LlmProvider): ByokProvider {
    switch (provider) {
      case 'anthropic':
        return ByokProvider.ANTHROPIC;
      case 'openai':
        return ByokProvider.OPENAI;
      default:
        return ByokProvider.OPENROUTER;
    }
  }

  /**
   * Resolve the API key for a provider, handling OAuth token refresh if needed.
   */
  private async resolveApiKey(
    organizationId: string,
    provider: LlmProvider,
  ): Promise<string | undefined> {
    const byokProvider = this.resolveByokProvider(provider);
    const byokKey = await this.byokService.resolveApiKey(
      organizationId,
      byokProvider,
    );

    if (!byokKey) {
      return undefined;
    }

    // OAuth tokens are used as-is; if expired, the 401 retry in
    // chatCompletion() handles refresh via tryRefreshAndRetry().
    return byokKey.apiKey;
  }

  private async resolveGuardedRoute(modelKey: string, organizationId: string) {
    // A quote names a hosted provider route. A model served by an
    // organization's own instance has none, so it is refused rather than
    // quoted on a route that would not run it.
    if (
      await this.dedicatedTextRouteService.isDedicatedModel(
        organizationId,
        modelKey,
      )
    ) {
      throw new Error('route_unavailable');
    }
    return this.resolveHostedRoute(modelKey, organizationId);
  }

  private async resolveHostedRoute(modelKey: string, organizationId: string) {
    const preferred = this.preferredProviderForModel(modelKey);
    let provider = preferred;
    let key = await this.byokService.lookupApiKey(
      organizationId,
      this.resolveByokProvider(provider),
    );
    if (provider !== 'openrouter' && !key && !this.hasPlatformKey(provider)) {
      provider = 'openrouter';
      key = await this.byokService.lookupApiKey(
        organizationId,
        ByokProvider.OPENROUTER,
      );
    }
    return {
      route: {
        modelKey,
        provider,
        isByok: Boolean(key),
        isAvailable: Boolean(key) || this.hasPlatformKey(provider),
      } satisfies ILlmCompletionRoute,
      apiKeyOverride: key?.apiKey,
    };
  }
  async getCompletionRoute(
    modelKey: string,
    organizationId: string,
  ): Promise<ILlmCompletionRoute> {
    return (await this.resolveGuardedRoute(modelKey, organizationId)).route;
  }
  async chatCompletionForRoute(
    params: OpenRouterChatCompletionParams,
    organizationId: string,
    expectedRoute: ILlmCompletionRoute,
    callContext?: ILlmCompletionCallContext,
  ): Promise<OpenRouterChatCompletionResponse> {
    const { route, apiKeyOverride } = await this.resolveGuardedRoute(
      params.model,
      organizationId,
    );
    if (
      ['modelKey', 'provider', 'isByok', 'isAvailable'].some(
        (key) =>
          route[key as keyof ILlmCompletionRoute] !==
          expectedRoute[key as keyof ILlmCompletionRoute],
      )
    )
      throw new Error('quote_changed');
    if (!route.isAvailable) throw new Error('route_unavailable');
    const dispatch = () => {
      switch (route.provider) {
        case 'anthropic':
          return this.anthropicService.chatCompletion(params, apiKeyOverride);
        case 'openai':
          return this.openAiLlmService.chatCompletion(params, apiKeyOverride);
        default:
          return this.openRouterService.chatCompletion(params, apiKeyOverride);
      }
    };
    return this.dispatchWithTelemetry(
      dispatch,
      params,
      organizationId,
      route.provider,
      route.isByok,
      callContext,
    );
  }

  /**
   * Chat completion with automatic provider routing and BYOK key resolution.
   */
  async chatCompletion(
    params: OpenRouterChatCompletionParams,
    organizationId?: string,
    callContext?: ILlmCompletionCallContext,
  ): Promise<OpenRouterChatCompletionResponse> {
    const payerOrganizationId = callContext?.isPlatformPaid
      ? undefined
      : organizationId;
    const dedicatedRoute = await this.dedicatedTextRouteService.resolve(
      payerOrganizationId,
      params.model,
    );
    if (dedicatedRoute) {
      return this.dispatchWithTelemetry(
        () =>
          this.dedicatedTextRouteService.chatCompletion(dedicatedRoute, params),
        params,
        organizationId,
        'dedicated',
        false,
        callContext,
      );
    }

    const { apiKeyOverride, provider } = await this.resolveRoute(
      params.model,
      payerOrganizationId,
    );

    if (apiKeyOverride) {
      this.loggerService.log(
        `${this.constructorName}: Using BYOK key for ${provider}`,
      );
    }

    this.loggerService.log(
      `${this.constructorName}: Routing ${params.model} → ${provider}`,
    );

    try {
      return await this.dispatchWithTelemetry(
        () => this.callProvider(provider, params, apiKeyOverride),
        params,
        organizationId,
        provider,
        Boolean(apiKeyOverride),
        callContext,
      );
    } catch (error: unknown) {
      // If we get a 401 with an OAuth token, try refreshing and retrying once
      if (
        organizationId &&
        provider === 'openai' &&
        !params.signal?.aborted &&
        apiKeyOverride &&
        this.isUnauthorizedError(error)
      ) {
        const refreshedKey = await this.tryRefreshAndRetry(organizationId);
        if (refreshedKey) {
          this.loggerService.log(
            `${this.constructorName}: Retrying after token refresh`,
          );
          return this.dispatchWithTelemetry(
            () => this.callProvider(provider, params, refreshedKey),
            params,
            organizationId,
            provider,
            true,
            callContext,
          );
        }
      }
      throw error;
    }
  }

  /**
   * Schema-enforced completion: the provider is handed the JSON Schema for
   * `params.schema` and the answer is validated with zod before it is
   * returned.
   *
   * Enforcement is per route — OpenRouter and native OpenAI take
   * `response_format`, and the Anthropic adapter translates it into a forced
   * tool call. Where a route cannot enforce anything (an OpenRouter upstream
   * that ignores the field) validation still runs,
   * so the contract is the same everywhere: one repair retry, then a typed
   * {@link LlmStructuredOutputError} carrying the zod issues. There is no
   * silent fallback — an unusable answer is the caller's decision to make.
   */
  async completeStructured<TResult>(
    params: LlmStructuredCompletionParams<TResult>,
    organizationId?: string,
    callContext?: ILlmCompletionCallContext,
  ): Promise<TResult> {
    const { onAttempt, schema, schemaName, ...completionParams } = params;
    const responseFormat = buildStructuredResponseFormat(
      schemaName,
      toStructuredJsonSchema(schema),
    );

    return runStructuredCompletion({
      attempt: async (repair) => {
        const messages: OpenRouterMessage[] = repair
          ? [
              ...completionParams.messages,
              { content: repair.previousRaw, role: 'assistant' },
              { content: repair.instruction, role: 'user' },
            ]
          : completionParams.messages;

        const response = await this.chatCompletion(
          { ...completionParams, messages, response_format: responseFormat },
          organizationId,
          callContext,
        );

        await onAttempt?.(response);

        return response.choices?.[0]?.message?.content ?? null;
      },
      schema,
      schemaName,
    });
  }

  /**
   * Structured answer about one audio or video file. OpenAI reads video only
   * through its own API, so an `openai/*` video review runs there and never
   * falls back to OpenRouter; every other request runs on OpenRouter.
   */
  async completeMediaStructured<TResult>(
    params: Omit<OpenRouterMediaCompletionParams, 'format'> & {
      schema: ZodType<TResult>;
      schemaName: string;
      maxAttempts?: 1 | 2;
      onAttempt?: (
        response: OpenRouterChatCompletionResponse,
      ) => void | Promise<void>;
    },
    organizationId?: string,
    callContext?: ILlmCompletionCallContext,
  ): Promise<TResult> {
    const provider =
      params.media.type === 'input_video' &&
      this.preferredProviderForModel(params.model) === 'openai'
        ? 'openai'
        : 'openrouter';
    const apiKeyOverride = organizationId
      ? await this.resolveApiKey(organizationId, provider)
      : undefined;
    const format = buildStructuredResponseFormat(
      params.schemaName,
      toStructuredJsonSchema(params.schema),
    ).json_schema;
    return runStructuredCompletion({
      maxAttempts: params.maxAttempts,
      schema: params.schema,
      schemaName: params.schemaName,
      attempt: async (repair) => {
        const prompt = repair
          ? `${params.prompt}\n\n${repair.instruction}\nPrevious answer:\n${repair.previousRaw}`
          : params.prompt;
        const response = await this.dispatchWithTelemetry(
          () =>
            provider === 'openai'
              ? this.openAiLlmService.videoCompletion(
                  { ...params, format, prompt },
                  apiKeyOverride,
                )
              : this.openRouterService.mediaCompletion(
                  { ...params, format, prompt },
                  apiKeyOverride,
                ),
          {
            model: params.model,
            messages: [{ role: 'user', content: params.prompt }],
            max_tokens: params.maxOutputTokens,
          },
          organizationId,
          provider,
          Boolean(apiKeyOverride),
          callContext,
        );
        await params.onAttempt?.(response);
        return response.choices[0]?.message.content ?? null;
      },
    });
  }

  /**
   * Real incremental streaming chat completion. Surfaces text deltas through
   * `onToken` as the model generates them and resolves with the same
   * OpenRouter-shaped aggregated response `chatCompletion` returns (text +
   * tool calls + usage), so the caller's tool loop and accounting are
   * unchanged. Reuses the same provider routing, BYOK resolution, and
   * 401-refresh behaviour as `chatCompletion`.
   */
  async streamChatCompletionAggregated(
    params: OpenRouterChatCompletionParams,
    organizationId?: string,
    onToken?: OpenRouterStreamTokenHandler,
    callContext?: ILlmCompletionCallContext,
  ): Promise<OpenRouterChatCompletionResponse> {
    const dedicatedRoute = await this.dedicatedTextRouteService.resolve(
      organizationId,
      params.model,
    );
    if (dedicatedRoute) {
      // The instance answers in one piece; the whole text is one token event.
      const response = await this.dispatchWithTelemetry(
        () =>
          this.dedicatedTextRouteService.chatCompletion(dedicatedRoute, params),
        params,
        organizationId,
        'dedicated',
        false,
        callContext,
      );
      const content = response.choices[0]?.message?.content;
      if (onToken && content) {
        await onToken(content);
      }
      return response;
    }

    const { apiKeyOverride, provider } = await this.resolveRoute(
      params.model,
      organizationId,
    );

    if (apiKeyOverride) {
      this.loggerService.log(
        `${this.constructorName}: Using BYOK key for ${provider} (streaming)`,
      );
    }

    this.loggerService.log(
      `${this.constructorName}: Streaming ${params.model} → ${provider}`,
    );

    try {
      return await this.dispatchWithTelemetry(
        () =>
          this.callProviderStreaming(provider, params, apiKeyOverride, onToken),
        params,
        organizationId,
        provider,
        Boolean(apiKeyOverride),
        callContext,
      );
    } catch (error: unknown) {
      if (
        organizationId &&
        provider === 'openai' &&
        !params.signal?.aborted &&
        apiKeyOverride &&
        this.isUnauthorizedError(error)
      ) {
        const refreshedKey = await this.tryRefreshAndRetry(organizationId);
        if (refreshedKey) {
          this.loggerService.log(
            `${this.constructorName}: Retrying stream after token refresh`,
          );
          return this.dispatchWithTelemetry(
            () =>
              this.callProviderStreaming(
                provider,
                params,
                refreshedKey,
                onToken,
              ),
            params,
            organizationId,
            provider,
            true,
            callContext,
          );
        }
      }
      throw error;
    }
  }

  private async dispatchWithTelemetry(
    run: () => Promise<OpenRouterChatCompletionResponse>,
    params: OpenRouterChatCompletionParams,
    organizationId: string | undefined,
    provider: LlmProvider,
    isByok: boolean,
    callContext?: ILlmCompletionCallContext,
  ): Promise<OpenRouterChatCompletionResponse> {
    params.signal?.throwIfAborted();
    const startedAt = Date.now();
    const workflowLedgerId =
      await this.llmCompletionTelemetryService.beginWorkflowOperation(
        organizationId,
        params.model,
        provider,
        isByok,
        callContext,
      );
    const telemetry = {
      ...callContext,
      workflowLedgerId,
      organizationId,
      provider,
      isByok,
      model: params.model,
    };
    let response: OpenRouterChatCompletionResponse;
    try {
      params.signal?.throwIfAborted();
      response = await run();
    } catch (error) {
      if (params.signal?.aborted) {
        try {
          await this.llmCompletionTelemetryService.recordInterrupted({
            ...telemetry,
            latencyMs: Date.now() - startedAt,
          });
        } catch (failure) {
          this.loggerService.error(
            'Interrupted model cost logging failed',
            failure,
          );
        }
      }
      throw error;
    }
    // `is_byok` is owned here, not by the provider: a round served with the
    // organization's own key is BYOK whether or not the provider reported a
    // cost (native Anthropic/OpenAI never do), and a platform-key round is
    // never BYOK even if an upstream router says otherwise.
    const billedResponse: OpenRouterChatCompletionResponse = {
      ...response,
      usage: { ...response.usage, is_byok: isByok },
    };
    const promptDetails = billedResponse.usage?.prompt_tokens_details;
    try {
      await this.llmCompletionTelemetryService.recordCompletion({
        ...telemetry,
        completionTokens: billedResponse.usage?.completion_tokens ?? 0,
        latencyMs: Date.now() - startedAt,
        model: billedResponse.model ?? params.model,
        promptTokens: billedResponse.usage?.prompt_tokens ?? 0,
        ...(promptDetails
          ? {
              cacheReadTokens: promptDetails.cached_tokens,
              cacheWriteTokens: promptDetails.cache_write_tokens,
            }
          : {}),
        ...(typeof billedResponse.usage.cost === 'number'
          ? {
              vendorCostMicros: isByok
                ? 0
                : Math.round(billedResponse.usage.cost * 1_000_000),
            }
          : {}),
      });
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName}: completion telemetry failed`,
        error,
      );
    }
    return billedResponse;
  }

  private async callProvider(
    provider: LlmProvider,
    params: OpenRouterChatCompletionParams,
    apiKeyOverride?: string,
  ): Promise<OpenRouterChatCompletionResponse> {
    switch (provider) {
      case 'anthropic':
        return this.anthropicService.chatCompletion(params, apiKeyOverride);
      case 'openai':
        return this.openAiLlmService.chatCompletion(params, apiKeyOverride);
      default:
        try {
          return await this.openRouterService.chatCompletion(
            params,
            apiKeyOverride,
          );
        } catch (error: unknown) {
          if (
            params.signal?.aborted ||
            !this.shouldFallbackFreeRouter(params.model, error)
          ) {
            throw error;
          }
          this.loggerService.warn(
            `${this.constructorName}: Free router unavailable — falling back to ${AGENT_CHAT_MODEL_KEYS.DEEPSEEK_V4_1_FLASH}`,
          );
          return this.openRouterService.chatCompletion(
            {
              ...params,
              model: AGENT_CHAT_MODEL_KEYS.DEEPSEEK_V4_1_FLASH,
            },
            apiKeyOverride,
          );
        }
    }
  }

  private async callProviderStreaming(
    provider: LlmProvider,
    params: OpenRouterChatCompletionParams,
    apiKeyOverride?: string,
    onToken?: OpenRouterStreamTokenHandler,
  ): Promise<OpenRouterChatCompletionResponse> {
    switch (provider) {
      case 'anthropic':
        return this.anthropicService.streamChatCompletionAggregated(
          params,
          apiKeyOverride,
          onToken,
        );
      case 'openai':
        return this.openAiLlmService.streamChatCompletionAggregated(
          params,
          apiKeyOverride,
          onToken,
        );
      default:
        try {
          return await this.openRouterService.streamChatCompletionAggregated(
            params,
            apiKeyOverride,
            onToken,
          );
        } catch (error: unknown) {
          if (
            params.signal?.aborted ||
            !this.shouldFallbackFreeRouter(params.model, error)
          ) {
            throw error;
          }
          this.loggerService.warn(
            `${this.constructorName}: Free router stream unavailable — falling back to ${AGENT_CHAT_MODEL_KEYS.DEEPSEEK_V4_1_FLASH}`,
          );
          return this.openRouterService.streamChatCompletionAggregated(
            {
              ...params,
              model: AGENT_CHAT_MODEL_KEYS.DEEPSEEK_V4_1_FLASH,
            },
            apiKeyOverride,
            onToken,
          );
        }
    }
  }

  private shouldFallbackFreeRouter(model: string, error: unknown): boolean {
    if (model !== AGENT_CHAT_MODEL_KEYS.OPENROUTER_FREE) {
      return false;
    }
    const value = error as { status?: number; response?: { status?: number } };
    const status = value.status ?? value.response?.status;
    return status === 400 || status === 404 || status === 422 || status === 429;
  }

  private isUnauthorizedError(error: unknown): boolean {
    const err = error as { status?: number; response?: { status?: number } };
    return err?.status === 401 || err?.response?.status === 401;
  }

  /**
   * Attempt to refresh OAuth token and return the new access token.
   */
  private async tryRefreshAndRetry(
    organizationId: string,
  ): Promise<string | undefined> {
    try {
      const byokKey = await this.byokService.resolveApiKey(
        organizationId,
        ByokProvider.OPENAI,
      );

      if (!byokKey?.apiSecret) {
        return undefined;
      }

      const tokens = await this.openAiOAuthService.refreshAccessToken(
        byokKey.apiSecret,
      );

      // Update stored tokens
      await this.byokService.updateOAuthTokens(
        organizationId,
        ByokProvider.OPENAI,
        tokens.access_token,
        tokens.refresh_token,
        Date.now() + tokens.expires_in * 1000,
      );

      return tokens.access_token;
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName}: OAuth token refresh failed`,
        error,
      );
      return undefined;
    }
  }
}
