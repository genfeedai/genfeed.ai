import {
  calculateAgentExactCredits,
  calculateAgentProviderCostUsd,
  getAgentChatModel,
} from '@genfeedai/contracts/constants';
import { getRuntimeAgentChatMarginMultiplier } from '@genfeedai/pricing';

type TextPricedModel = {
  cost?: number | null;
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
): number {
  if (promptTokens + completionTokens === 0) {
    return 0;
  }

  if (model.pricingType === 'per-token') {
    // A per-token row with no rates is misconfigured; bill the admission
    // minimum rather than let the call run free.
    if (!hasTokenRates(model)) {
      return getMinimumTextCredits(model);
    }

    return roundUpTextCredits(
      (promptTokens * (model.inputCostPerMillionTokens || 0) +
        completionTokens * (model.outputCostPerMillionTokens || 0)) /
        1_000_000,
    );
  }

  return roundUpTextCredits(
    calculateAgentExactCredits(
      calculateAgentProviderCostUsd(
        {
          completionPerMillion: model.outputCostPerMillionTokens || 0,
          promptPerMillion: model.inputCostPerMillionTokens || 0,
        },
        { completionTokens, promptTokens },
      ),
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
 * Credits for one completed text call, from what the provider reported.
 *
 * - On the member's own key (BYOK) the call is free.
 * - A flat-priced row bills its approved per-call price.
 * - The provider's USD charge (OpenRouter `usage.cost`) wins: × the agent-chat
 *   margin, exactly like an agent round. It covers reasoning and cache
 *   pricing, which no estimate sees.
 * - Reported token counts without a charge price at the row's rates.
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

  if (isUsageCount(usage?.cost)) {
    return roundUpTextCredits(
      calculateAgentExactCredits(
        usage.cost,
        getRuntimeAgentChatMarginMultiplier(),
      ),
    );
  }

  if (
    isUsageCount(usage?.prompt_tokens) ||
    isUsageCount(usage?.completion_tokens)
  ) {
    return priceTextTokens(
      model,
      usage?.prompt_tokens ?? 0,
      usage?.completion_tokens ?? 0,
    );
  }

  return calculateEstimatedTextCredits(model, input, output);
}

export type ReportedTextUsage = {
  completion_tokens?: number;
  cost?: number;
  is_byok?: boolean;
  prompt_tokens?: number;
};

/**
 * Credits for one completed text round from the usage the provider reported:
 * its account cost when given, else the catalogue list price of `modelKey`
 * for the tokens used, at the live agent-chat margin. A round on the
 * member's own key (BYOK) is free. A model missing from the catalogue bills
 * {@link MINIMUM_ACTION_CREDITS} rather than run free.
 */
export function calculateReportedTextCredits(
  modelKey: string,
  usage: ReportedTextUsage | undefined,
): number {
  if (usage?.is_byok) {
    return 0;
  }

  const pricing = getAgentChatModel(modelKey)?.pricing;
  const providerCostUsd =
    usage?.cost ??
    (pricing
      ? calculateAgentProviderCostUsd(pricing, {
          completionTokens: usage?.completion_tokens ?? 0,
          promptTokens: usage?.prompt_tokens ?? 0,
        })
      : undefined);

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
