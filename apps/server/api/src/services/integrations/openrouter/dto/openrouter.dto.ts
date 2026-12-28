import { CostTier } from '@genfeedai/contracts';
import {
  AGENT_CHAT_MODELS,
  DEFAULT_AGENT_CHAT_MODEL_KEY,
} from '@genfeedai/contracts/constants';

interface OpenRouterToolFunction {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** Explicit prompt-cache breakpoint, read by Anthropic models. */
export interface OpenRouterCacheControl {
  type: 'ephemeral';
}

export interface OpenRouterTool {
  type: 'function';
  function: OpenRouterToolFunction;
  cache_control?: OpenRouterCacheControl;
}

export interface OpenRouterToolCallResponse {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface OpenRouterPlugin {
  id: string;
  enabled?: boolean;
  allowed_models?: string[];
  cost_tier?: 'high' | 'low' | 'max' | 'medium' | 'xhigh';
  engine?: 'exa' | 'firecrawl' | 'native' | 'parallel';
  exclude_domains?: string[];
  include_domains?: string[];
  max_results?: number;
  search_prompt?: string;
}

export interface OpenRouterMessageContentPart {
  type: string;
  text?: string;
  image_url?: { url: string };
  cache_control?: OpenRouterCacheControl;
}

export interface OpenRouterMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null | OpenRouterMessageContentPart[];
  tool_calls?: OpenRouterToolCallResponse[];
  tool_call_id?: string;
}

/**
 * OpenRouter per-request provider routing. Documented vendor fields only:
 * https://openrouter.ai/docs/guides/features/zdr
 * https://openrouter.ai/docs/guides/routing/provider-selection
 */
type OpenRouterDataCollectionPolicy = 'allow' | 'deny';

export interface OpenRouterProviderPreferences {
  order?: string[];
  only?: string[];
  max_price?: { prompt?: number; completion?: number; request?: number };
  allow_fallbacks?: boolean;
  data_collection: OpenRouterDataCollectionPolicy;
  require_parameters?: boolean;
  zdr: boolean;
}

export const OPENROUTER_FIRST_PARTY_PROVIDER_POLICY = {
  data_collection: 'deny',
  zdr: true,
} as const satisfies OpenRouterProviderPreferences;

/**
 * JSON-schema response format shared by every OpenAI-compatible route
 * (OpenRouter and native OpenAI). Anthropic has no `response_format`; its
 * adapter translates the same spec into a forced tool call.
 */
export interface OpenRouterJsonSchemaSpec {
  name: string;
  schema: Record<string, unknown>;
  strict?: boolean;
}

export type OpenRouterNativeMediaInput =
  | { type: 'input_audio'; input_audio: { data: string; format: string } }
  | { type: 'input_video'; video_url: string };

export interface OpenRouterMediaCompletionParams {
  model: string;
  instructions: string;
  prompt: string;
  media: OpenRouterNativeMediaInput;
  maxOutputTokens: number;
  /** USD per million tokens. OpenRouter refuses the call above it. */
  maxPrice?: OpenRouterProviderPreferences['max_price'];
  format: OpenRouterJsonSchemaSpec;
}

export interface OpenRouterResponseFormat {
  type: 'json_schema';
  json_schema: OpenRouterJsonSchemaSpec;
}

/**
 * OpenRouter's unified reasoning control. Documented vendor fields only:
 * https://openrouter.ai/docs/use-cases/reasoning-tokens
 */
export interface OpenRouterReasoningPreferences {
  effort?: 'high' | 'low' | 'medium' | 'minimal' | 'none';
  enabled?: boolean;
  exclude?: boolean;
  max_tokens?: number;
}

export interface OpenRouterChatCompletionParams {
  /** Transport only. Never sent in the provider request body. */
  signal?: AbortSignal;
  model: string;
  messages: OpenRouterMessage[];
  temperature?: number;
  max_tokens?: number;
  reasoning?: OpenRouterReasoningPreferences;
  plugins?: OpenRouterPlugin[];
  session_id?: string;
  provider?: OpenRouterProviderPreferences;
  response_format?: OpenRouterResponseFormat;
  stream?: boolean;
  tools?: OpenRouterTool[];
  tool_choice?:
    | 'auto'
    | 'none'
    | { type: 'function'; function: { name: string } };
}

export interface OpenRouterChatCompletionEvidence {
  response: unknown;
  generationMetadata: unknown | null;
}

/** Cache reads and writes, both already counted in `prompt_tokens`. */
export interface OpenRouterPromptTokensDetails {
  cached_tokens?: number;
  cache_write_tokens?: number;
}

/** Reasoning tokens reported by OpenRouter, already counted in `completion_tokens`. */
export interface OpenRouterCompletionTokensDetails {
  reasoning_tokens?: number;
}

export interface OpenRouterChatCompletionResponse {
  id: string;
  model?: string;
  choices: Array<{
    message: {
      role: string;
      content: string | null;
      reasoning_content?: string | null;
      tool_calls?: OpenRouterToolCallResponse[];
    };
    finish_reason: string;
  }>;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    /** Exact provider charge in USD when reported by OpenRouter. */
    cost?: number;
    cost_source?: 'generation' | 'usage';
    cost_details?: { upstream_inference_cost?: number };
    is_byok?: boolean;
    prompt_tokens_details?: OpenRouterPromptTokensDetails;
    completion_tokens_details?: OpenRouterCompletionTokensDetails;
  };
}

interface OpenRouterStreamToolCallDelta {
  index: number;
  id?: string;
  type?: 'function';
  function?: { name?: string; arguments?: string };
}

export interface OpenRouterStreamChunk {
  id: string;
  model?: string;
  choices: Array<{
    delta: {
      content?: string;
      reasoning_content?: string;
      tool_calls?: OpenRouterStreamToolCallDelta[];
    };
    finish_reason: string | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    cost?: number;
    prompt_tokens_details?: OpenRouterPromptTokensDetails;
    completion_tokens_details?: OpenRouterCompletionTokensDetails;
  };
}

/**
 * Callback invoked with each incremental text delta as it streams from the
 * provider. Awaited between chunks so downstream fan-out preserves token order.
 */
export type OpenRouterStreamTokenHandler = (delta: string) => Promise<void>;

/**
 * OpenAI-compatible `/embeddings` request. OpenRouter proxies embedding
 * models (e.g. `baai/bge-large-en-v1.5`) behind the same ZDR/data-retention
 * policy as chat completions.
 */
export interface OpenRouterEmbeddingTransportOptions {
  signal?: AbortSignal;
  timeout?: number;
}

export interface OpenRouterEmbeddingParams {
  model: string;
  input: string | string[];
}

export interface OpenRouterEmbeddingResponse {
  model?: string;
  data: Array<{ embedding: number[]; index: number }>;
  usage?: {
    prompt_tokens: number;
    total_tokens: number;
  };
}

export enum OpenRouterModelTier {
  FAST = 'fast',
  STANDARD = 'standard',
  PREMIUM = 'premium',
}

/**
 * Tiered model lists, derived from the canonical catalogue so a one-off prompt
 * never routes to a model we have retired. Tiers map onto the catalogue's own
 * cost tiers — cheapest first within each, so `getDefaultModel` picks the
 * cheapest model that clears the tier.
 */
function modelKeysForCostTier(costTier: CostTier): string[] {
  return AGENT_CHAT_MODELS.filter((model) => model.costTier === costTier)
    .sort((left, right) => left.creditCostPerRound - right.creditCostPerRound)
    .map((model) => model.key);
}

const OPENROUTER_MODELS: Record<OpenRouterModelTier, string[]> = {
  [OpenRouterModelTier.FAST]: modelKeysForCostTier(CostTier.LOW),
  [OpenRouterModelTier.STANDARD]: modelKeysForCostTier(CostTier.MEDIUM),
  [OpenRouterModelTier.PREMIUM]: modelKeysForCostTier(CostTier.HIGH),
};

export function getDefaultModel(tier: OpenRouterModelTier): string {
  return OPENROUTER_MODELS[tier][0] ?? DEFAULT_AGENT_CHAT_MODEL_KEY;
}
