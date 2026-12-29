import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { ServerCustomerInstanceResolver } from '@api/server.dependencies';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import { ByokService } from '@api/services/byok/byok.service';
import type { AnthropicService } from '@api/services/integrations/anthropic/services/anthropic.service';
import { DedicatedTextRouteService } from '@api/services/integrations/llm/dedicated-text-route.service';
import { LlmCompletionTelemetryService } from '@api/services/integrations/llm/llm-completion-telemetry.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { LlmVendorCostLedgerService } from '@api/services/integrations/llm/llm-vendor-cost-ledger.service';
import type { OpenAiLlmService } from '@api/services/integrations/openai-llm/services/openai-llm.service';
import type { OpenAiOAuthService } from '@api/services/integrations/openai-llm/services/openai-oauth.service';
import type {
  OpenRouterChatCompletionParams,
  OpenRouterChatCompletionResponse,
  OpenRouterStreamTokenHandler,
} from '@api/services/integrations/openrouter/dto/openrouter.dto';
import type { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  ByokProvider,
  ModelCategory,
  ModelProvider,
} from '@genfeedai/contracts';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';

export const ORG = 'org-1';

/** What reached a text provider. */
type ProviderCall = {
  apiKey?: string;
  method: string;
  params: OpenRouterChatCompletionParams;
  provider: 'anthropic' | 'openai' | 'openrouter';
};

export const answer = (
  content: string | null = 'Hello!',
  fields: Partial<OpenRouterChatCompletionResponse> = {},
): OpenRouterChatCompletionResponse => ({
  choices: [{ finish_reason: 'stop', message: { content, role: 'assistant' } }],
  id: 'gen-123',
  model: 'test-model',
  usage: { completion_tokens: 5, prompt_tokens: 10, total_tokens: 15 },
  ...fields,
});

export const ask = (model: string): OpenRouterChatCompletionParams => ({
  messages: [{ content: 'Secret question', role: 'user' }],
  model,
});

/**
 * The dispatcher with its real key store, cost ledger and dedicated-instance
 * route on in-memory tables. The model providers, the OAuth server and the
 * instance lookup are outside and faked.
 */
export function createDispatcherWorld() {
  const tables = createInMemoryTables();
  const ledger = { isDown: false };
  const keyStore = { isDown: false };
  const prisma = createInMemoryPrisma(tables, {
    onQuery: (statement) => {
      if (ledger.isDown && statement === 'llmVendorCost.create')
        throw new Error('ledger down');
      if (keyStore.isDown && statement === 'organizationSetting.findFirst')
        throw new Error('key store down');
    },
  }) as unknown as PrismaService;
  const logger = createMockLogger();
  const platformKeys: Record<string, string> = {
    ANTHROPIC_API_KEY: 'platform-anthropic',
    OPENAI_API_KEY: 'platform-openai',
    OPENROUTER_API_KEY: 'platform-openrouter',
  };
  const config = {
    get: (key: string) => platformKeys[key] ?? '',
  } as unknown as ConfigService;

  const calls: ProviderCall[] = [];
  /** Answers or failures, used in order; then every call says hello. */
  const replies: Array<
    OpenRouterChatCompletionResponse | (() => OpenRouterChatCompletionResponse)
  > = [];
  const provider = (name: ProviderCall['provider']) => {
    const run =
      (method: string) =>
      async (
        params: OpenRouterChatCompletionParams,
        apiKey?: string,
        onToken?: OpenRouterStreamTokenHandler,
      ) => {
        calls.push({ apiKey, method, params, provider: name });
        const next = replies.shift() ?? answer();
        const response = typeof next === 'function' ? next() : next;
        const content = response.choices[0]?.message.content;
        if (onToken && content) await onToken(content);
        return response;
      };
    return {
      chatCompletion: run('chat'),
      mediaCompletion: run('media'),
      streamChatCompletionAggregated: run('stream'),
      videoCompletion: run('video'),
    };
  };

  /** Refresh tokens sent to the OAuth server. */
  const refreshes: string[] = [];
  const oauth = { failure: undefined as Error | undefined };
  const instance = { apiUrl: 'https://llm.org.example.com' as string | null };

  const settings = new OrganizationSettingsService(
    prisma,
    logger,
    {} as unknown as ConstructorParameters<
      typeof OrganizationSettingsService
    >[2],
    config,
  );
  const byok = new ByokService(
    settings,
    {
      isSubscriptionGatedStrict: async () => false,
    } as unknown as ConstructorParameters<typeof ByokService>[1],
    {} as unknown as ConstructorParameters<typeof ByokService>[2],
    logger,
    prisma,
    {} as unknown as ConstructorParameters<typeof ByokService>[5],
  );
  const dedicated = new DedicatedTextRouteService(
    logger,
    new AgentChatModelRegistryService(prisma, logger),
    {
      findRunningForOrg: async () =>
        instance.apiUrl ? { apiUrl: instance.apiUrl } : null,
    } as unknown as ServerCustomerInstanceResolver,
  );
  const service = new LlmDispatcherService(
    logger,
    config,
    provider('anthropic') as unknown as AnthropicService,
    provider('openai') as unknown as OpenAiLlmService,
    {
      refreshAccessToken: async (refreshToken: string) => {
        refreshes.push(refreshToken);
        if (oauth.failure) throw oauth.failure;
        return {
          access_token: 'new-token',
          expires_in: 3600,
          refresh_token: 'new-refresh',
        };
      },
    } as unknown as OpenAiOAuthService,
    provider('openrouter') as unknown as OpenRouterService,
    byok,
    new LlmCompletionTelemetryService(
      new LlmVendorCostLedgerService(prisma, logger),
      config,
      logger,
    ),
    dedicated,
  );

  const organization = tables.insert('organizationSetting', {
    byokKeys: {},
    id: 'settings-1',
    organizationId: ORG,
  });

  return {
    byok,
    calls,
    instance,
    keyStore,
    ledger,
    logger,
    oauth,
    platformKeys,
    refreshes,
    replies,
    service,
    /** Stores the organization's own key for a provider. */
    connectKey: (name: ByokProvider, apiKey: string, apiSecret?: string) => {
      const keys = organization.byokKeys as Row;
      keys[name] = {
        apiKey: EncryptionUtil.encrypt(apiKey),
        apiSecret: apiSecret ? EncryptionUtil.encrypt(apiSecret) : undefined,
        isEnabled: true,
        provider: name,
      };
    },
    /** Attaches a model served by the organization's own instance. */
    addDedicatedModel: (key: string) =>
      tables.insert('model', {
        capabilities: ['agent-chat'],
        category: ModelCategory.TEXT,
        externalId: 'org-model',
        isActive: true,
        isDeleted: false,
        key,
        organizationId: ORG,
        provider: ModelProvider.GENFEED_AI,
        recommendedFor: [],
        supportsFeatures: [],
      }),
    /** The vendor cost rows, oldest first. */
    costs: (): readonly Row[] => tables.table('llmVendorCost'),
  };
}

export type DispatcherWorld = ReturnType<typeof createDispatcherWorld>;
