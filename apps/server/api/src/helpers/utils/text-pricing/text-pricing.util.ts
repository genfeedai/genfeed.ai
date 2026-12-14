import { toBillablePromptTokens } from '@api/services/integrations/llm/prompt-cache.util';
import {
  calculateAgentExactCredits,
  calculateAgentProviderCostUsd,
  getAgentChatModel,
} from '@genfeedai/contracts/constants';
import { getRuntimeAgentChatMarginMultiplier } from '@genfeedai/pricing';

type TextPricedModel = {
  cachedInputCostPerMillionTokens?: number | null;
  cost?: number | null;
  isFree?: boolean | null;
  key?: string | null;
  pricingType?: string | null;
  minCost?: number | null;
  inputCostPerMillionTokens?: number | null;
  outputCostPerMillionTokens?: number | null;
};

export function extractBillableText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  if (Array.isArray(value)) {
    return value.map((item) => extractBillableText(item)).join(' ');
  }

  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>)
      .map((item) => extractBillableText(item))
      .join(' ');
  }

  return '';
}

export function estimateTextTokens(value: unknown): number {
  const text = extractBillableText(value).trim();

  if (!text) {
    return 0;
  }

  return Math.ceil(text.length / 4);
}

/** Text calls are charged to this many decimals (0.01 credit = $0.0001). */
const TEXT_CREDIT_DECIMALS = 2;

/** Round up to the charge precision; a used call never rounds down to free. */
export function roundUpTextCredits(credits: number): number {
  if (!Number.isFinite(credits) || credits <= 0) {
    return 0;
  }

  const factor = 10 ** TEXT_CREDIT_DECIMALS;
  // toFixed(6) strips float noise (0.07 * 100 = 7.000000000000001) before ceil.
  return Math.ceil(Number((credits * factor).toFixed(6))) / factor;
}

/** No action runs on a balance below one whole credit. */
export const MINIMUM_ACTION_CREDITS = 1;

/**
 * Admission gate, never the charge: the balance a caller needs before the
 * model runs, and never less than {@link MINIMUM_ACTION_CREDITS}, whatever the
 * model costs (a free or fractional-price row included). The bill itself is
 * {@link calculateEstimatedTextCredits}.
 */
export function getMinimumTextCredits(model: TextPricedModel): number {
  if (model.pricingType === 'per-token') {
    return MINIMUM_ACTION_CREDITS;
  }

  return Math.max(MINIMUM_ACTION_CREDITS, model.minCost || model.cost || 0);
}

function hasTokenRates(model: TextPricedModel): boolean {
  return (
    (model.inputCostPerMillionTokens || 0) > 0 ||
    (model.outputCostPerMillionTokens || 0) > 0
  );
}

function isFlatPriced(model: TextPricedModel): boolean {
  return model.pricingType !== 'per-token' && !hasTokenRates(model);
}

/** Credits for a priced row and a token count, to two decimals. */
function priceTextTokens(
  model: TextPricedModel,
  promptTokens: number,
  completionTokens: number,
  cachedTokens = 0,
  cacheWriteTokens = 0,
): number {
  if (promptTokens + completionTokens === 0) {
    return 0;
  }

  const clampedCached = Math.min(Math.max(0, cachedTokens), promptTokens);
  const clampedCacheWrite = Math.min(
    Math.max(0, cacheWriteTokens),
    Math.max(0, promptTokens - clampedCached),
  );
  const uncachedPromptTokens = Math.max(
    0,
    promptTokens - clampedCached - clampedCacheWrite,
  );

  if (model.pricingType === 'per-token') {
    // A per-token row with no rates is misconfigured; bill the admission
    // minimum rather than let the call run free.
    if (!hasTokenRates(model)) {
      return getMinimumTextCredits(model);
    }

    const cachedRate = isUsageCount(model.cachedInputCostPerMillionTokens)
      ? model.cachedInputCostPerMillionTokens
      : 0;

    return roundUpTextCredits(
      ((uncachedPromptTokens + clampedCacheWrite) *
        (model.inputCostPerMillionTokens || 0) +
        clampedCached * cachedRate +
        completionTokens * (model.outputCostPerMillionTokens || 0)) /
        1_000_000,
    );
  }

  const inputPerMillion = Math.max(0, model.inputCostPerMillionTokens || 0);
  const outputPerMillion = Math.max(0, model.outputCostPerMillionTokens || 0);
  let providerCostUsd: number;

  if (isUsageCount(model.cachedInputCostPerMillionTokens)) {
    providerCostUsd =
      ((uncachedPromptTokens + clampedCacheWrite) / 1_000_000) *
        inputPerMillion +
      (clampedCached / 1_000_000) * model.cachedInputCostPerMillionTokens +
      (completionTokens / 1_000_000) * outputPerMillion;
  } else if (
    model.key?.startsWith('anthropic/') &&
    (clampedCached > 0 || clampedCacheWrite > 0)
  ) {
    providerCostUsd = calculateAgentProviderCostUsd(
      {
        completionPerMillion: outputPerMillion,
        promptPerMillion: inputPerMillion,
      },
      {
        completionTokens,
        promptTokens: toBillablePromptTokens({
          cacheReadTokens: clampedCached,
          cacheWriteTokens: clampedCacheWrite,
          model: model.key,
          promptTokens,
        }),
      },
    );
  } else {
    providerCostUsd = calculateAgentProviderCostUsd(
      {
        completionPerMillion: outputPerMillion,
        promptPerMillion: inputPerMillion,
      },
      {
        completionTokens,
        promptTokens: uncachedPromptTokens + clampedCacheWrite,
      },
    );
  }

  return roundUpTextCredits(
    calculateAgentExactCredits(
      providerCostUsd,
      getRuntimeAgentChatMarginMultiplier(),
    ),
  );
}

/**
 * Credits for one text call, to two decimals, from the tokens it is estimated
 * to use (characters / 4). A quote before the call; after it, bill with
 * {@link calculateSettledTextCredits}, which reads the provider's usage.
 *
 * - `per-token` rows hold their rates in credits per million tokens.
 * - Any other row with token rates holds provider USD per million tokens (the
 *   catalog seed): the bill is provider USD × the agent-chat margin knob, the
 *   same formula an agent round settles at.
 * - A row with no token rates is a flat per-call price.
 *
 * No minimum: a short call costs a fraction of a credit.
 */
export function calculateEstimatedTextCredits(
  model: TextPricedModel,
  input: unknown,
  output: string,
): number {
  if (isFlatPriced(model)) {
    return model.cost || 0;
  }

  return priceTextTokens(
    model,
    estimateTextTokens(input),
    estimateTextTokens(output),
  );
}

function isUsageCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Billable completion tokens without double-counting `reasoning_tokens` when
 * they are already included inside `completion_tokens` (the OpenRouter/OpenAI
 * convention). If `total_tokens` shows reasoning tokens were reported
 * separately outside `completion_tokens`, adds only the uncounted portion.
 */
export function resolveBillableCompletionTokens(
  usage: ReportedTextUsage | undefined,
): number {
  const completionTokens = isUsageCount(usage?.completion_tokens)
    ? usage.completion_tokens
    : 0;
  const reasoningTokens = isUsageCount(
    usage?.completion_tokens_details?.reasoning_tokens,
  )
    ? usage.completion_tokens_details.reasoning_tokens
    : 0;

  if (reasoningTokens === 0) {
    return completionTokens;
  }

  const promptTokens = isUsageCount(usage?.prompt_tokens)
    ? usage.prompt_tokens
    : 0;
  if (isUsageCount(usage?.total_tokens)) {
    const uncountedTokens = Math.max(
      0,
      usage.total_tokens - promptTokens - completionTokens,
    );
    return completionTokens + Math.min(reasoningTokens, uncountedTokens);
  }

  return reasoningTokens > completionTokens
    ? completionTokens + reasoningTokens
    : completionTokens;
}

function getReportedTotalTokens(usage: ReportedTextUsage | undefined): number {
  if (!usage) {
    return 0;
  }
  if (isUsageCount(usage.total_tokens) && usage.total_tokens > 0) {
    return usage.total_tokens;
  }
  const promptTokens = isUsageCount(usage.prompt_tokens)
    ? usage.prompt_tokens
    : 0;
  return promptTokens + resolveBillableCompletionTokens(usage);
}

/**
 * Guard against providers returning `usage.cost === 0` alongside positive
 * token counts on paid/fallback models when accounting is unpopulated.
 */
export function hasReliableReportedCost(
  usage: ReportedTextUsage | undefined,
  isFree = false,
): usage is ReportedTextUsage & { cost: number } {
  if (!isUsageCount(usage?.cost)) {
    return false;
  }
  if (usage.cost > 0 || isFree) {
    return true;
  }
  return getReportedTotalTokens(usage) === 0;
}

function resolvePromptTokenSplit(usage: ReportedTextUsage | undefined): {
  cachedTokens: number;
  cacheWriteTokens: number;
  promptTokens: number;
  uncachedPromptTokens: number;
} {
  const promptTokens = isUsageCount(usage?.prompt_tokens)
    ? usage.prompt_tokens
    : 0;
  const rawCached = isUsageCount(usage?.prompt_tokens_details?.cached_tokens)
    ? usage.prompt_tokens_details.cached_tokens
    : 0;
  const rawCacheWrite = isUsageCount(
    usage?.prompt_tokens_details?.cache_write_tokens,
  )
    ? usage.prompt_tokens_details.cache_write_tokens
    : 0;
  const cachedTokens = Math.min(rawCached, promptTokens);
  const cacheWriteTokens = Math.min(
    rawCacheWrite,
    Math.max(0, promptTokens - cachedTokens),
  );
  return {
    cachedTokens,
    cacheWriteTokens,
    promptTokens,
    uncachedPromptTokens: Math.max(
      0,
      promptTokens - cachedTokens - cacheWriteTokens,
    ),
  };
}

/**
 * Credits for one completed text call, from what the provider reported.
 *
 * - On the member's own key (BYOK) the call is free.
 * - A flat-priced row bills its approved per-call price.
 * - The provider's USD charge (OpenRouter `usage.cost`) wins when reliable:
 *   × the agent-chat margin, exactly like an agent round. A $0 charge with
 *   positive tokens on a paid model falls through to token rates.
 * - Reported token counts without a reliable charge price at the row's rates,
 *   separating cached prompt tokens and avoiding double-counting reasoning
 *   tokens already included in `completion_tokens`.
 * - No usage at all (a Replicate prediction) falls back to the estimate.
 */
export function calculateSettledTextCredits(
  model: TextPricedModel,
  input: unknown,
  output: string,
  usage: ReportedTextUsage | undefined,
): number {
  if (usage?.is_byok) {
    return 0;
  }

  if (isFlatPriced(model)) {
    return model.cost || 0;
  }

  const isFree = Boolean(model.isFree) || Boolean(model.key?.endsWith(':free'));
  if (hasReliableReportedCost(usage, isFree)) {
    return roundUpTextCredits(
      calculateAgentExactCredits(
        usage.cost,
        getRuntimeAgentChatMarginMultiplier(),
      ),
    );
  }

  if (
    isUsageCount(usage?.prompt_tokens) ||
    isUsageCount(usage?.completion_tokens) ||
    isUsageCount(usage?.completion_tokens_details?.reasoning_tokens)
  ) {
    const { cachedTokens, cacheWriteTokens, promptTokens } =
      resolvePromptTokenSplit(usage);
    return priceTextTokens(
      model,
      promptTokens,
      resolveBillableCompletionTokens(usage),
      cachedTokens,
      cacheWriteTokens,
    );
  }

  return calculateEstimatedTextCredits(model, input, output);
}

export type ReportedTextUsage = {
  completion_tokens?: number;
  completion_tokens_details?: {
    reasoning_tokens?: number;
  };
  cost?: number;
  is_byok?: boolean;
  prompt_tokens?: number;
  prompt_tokens_details?: {
    cache_write_tokens?: number;
    cached_tokens?: number;
  };
  total_tokens?: number;
};

/**
 * Credits for one completed text round from the usage the provider reported:
 * its account cost when given (and non-zero for paid models with tokens),
 * else the catalogue list price of `modelKey` for the tokens used, at the
 * live agent-chat margin. A round on the member's own key (BYOK) is free.
 * A model missing from the catalogue bills {@link MINIMUM_ACTION_CREDITS}
 * rather than run free.
 */
export function calculateReportedTextCredits(
  modelKey: string,
  usage: ReportedTextUsage | undefined,
): number {
  if (usage?.is_byok) {
    return 0;
  }

  const catalogModel = getAgentChatModel(modelKey);
  const isFree = Boolean(catalogModel?.isFree) || modelKey.endsWith(':free');
  const pricing = catalogModel?.pricing;
  let providerCostUsd: number | undefined;

  if (hasReliableReportedCost(usage, isFree)) {
    providerCostUsd = usage.cost;
  } else if (pricing) {
    const {
      cachedTokens,
      cacheWriteTokens,
      promptTokens,
      uncachedPromptTokens,
    } = resolvePromptTokenSplit(usage);
    const billablePromptTokens = modelKey.startsWith('anthropic/')
      ? toBillablePromptTokens({
          cacheReadTokens: cachedTokens,
          cacheWriteTokens,
          model: modelKey,
          promptTokens,
        })
      : uncachedPromptTokens + cacheWriteTokens;
    providerCostUsd = calculateAgentProviderCostUsd(pricing, {
      completionTokens: resolveBillableCompletionTokens(usage),
      promptTokens: billablePromptTokens,
    });
  }

  if (providerCostUsd === undefined) {
    return MINIMUM_ACTION_CREDITS;
  }

  return roundUpTextCredits(
    calculateAgentExactCredits(
      providerCostUsd,
      getRuntimeAgentChatMarginMultiplier(),
    ),
  );
}
