import type {
  ModelPricingRateChange,
  ReviewedProviderRate,
} from '@genfeedai/contracts/interfaces';
import {
  describeProviderRateChanges,
  hashReviewedProviderRates,
} from '@genfeedai/pricing';
import type { Model, ModelProviderContract } from '@genfeedai/prisma';

/**
 * A pending OpenRouter list price for a row's token columns. It is not a billing
 * contract: approving it writes the two columns and leaves the reviewed contract
 * (and any product-text context ceiling on it) where it is.
 */
export const OPENROUTER_TOKEN_RATE_FAMILY =
  'genfeed.openrouter.token-rates.v1' as const;
const TOKEN_RATE_KIND = 'openrouter-token-rates';
const TOKEN_RATE_VERSION_PREFIX = `${TOKEN_RATE_KIND}:`;
const TOKENS_PER_MILLION = 1_000_000;

export interface OpenRouterTokenRates {
  /** USD per million prompt tokens; null when unknown. */
  inputUsdPerMillion: number | null;
  /** USD per million completion tokens; null when unknown. */
  outputUsdPerMillion: number | null;
}

type TokenRateModel = Pick<
  Model,
  'inputCostPerMillionTokens' | 'outputCostPerMillionTokens' | 'pricingType'
> &
  Pick<Model, 'pendingProviderContractVersion'>;

type TokenRateContract = Pick<ModelProviderContract, 'pricing' | 'version'>;

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function usdPerMillion(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Number(value.toFixed(6))
    : null;
}

export function isOpenRouterTokenRateContract(
  contract: Pick<ModelProviderContract, 'pricing'> | null | undefined,
): boolean {
  return record(contract?.pricing).kind === TOKEN_RATE_KIND;
}

export function buildOpenRouterTokenRatePricing(
  rates: OpenRouterTokenRates,
  sourceUrl: string,
  verifiedAt: Date,
): Record<string, string | number | null> {
  return {
    currency: 'USD',
    inputUsdPerMillion: rates.inputUsdPerMillion,
    kind: TOKEN_RATE_KIND,
    outputUsdPerMillion: rates.outputUsdPerMillion,
    source: 'openrouter-models-api',
    sourceUrl,
    verifiedAt: verifiedAt.toISOString(),
  };
}

export function readOpenRouterTokenRates(
  contract: Pick<ModelProviderContract, 'pricing'> | null | undefined,
): OpenRouterTokenRates | null {
  if (!contract || !isOpenRouterTokenRateContract(contract)) return null;
  const pricing = record(contract.pricing);
  return {
    inputUsdPerMillion: usdPerMillion(pricing.inputUsdPerMillion),
    outputUsdPerMillion: usdPerMillion(pricing.outputUsdPerMillion),
  };
}

/**
 * The approved provider rates in a row's token columns. Per-token rows store
 * credits there, not USD, so they have no comparable provider rate.
 */
export function approvedOpenRouterTokenRates(
  model: Omit<TokenRateModel, 'pendingProviderContractVersion'>,
): OpenRouterTokenRates | null {
  if (model.pricingType === 'per-token') return null;
  return {
    inputUsdPerMillion: usdPerMillion(model.inputCostPerMillionTokens),
    outputUsdPerMillion: usdPerMillion(model.outputCostPerMillionTokens),
  };
}

/** The same prices as per-token provider rates. */
export function openRouterProviderRates(
  rates: OpenRouterTokenRates,
): ReviewedProviderRate[] {
  const sides = [
    ['input', 'input-token', rates.inputUsdPerMillion],
    ['output', 'output-token', rates.outputUsdPerMillion],
  ] as const;
  return sides.flatMap(([component, unit, price]) =>
    price === null
      ? []
      : [
          {
            component,
            unit,
            unitPriceUsd: price / TOKENS_PER_MILLION,
            when: {},
          },
        ],
  );
}

/**
 * Per-token differences between the approved columns and an observed price. A
 * side the provider states no price for is not a change.
 */
export function describeOpenRouterTokenRateChanges(
  approved: OpenRouterTokenRates,
  observed: OpenRouterTokenRates,
): ModelPricingRateChange[] {
  return describeProviderRateChanges(
    openRouterProviderRates(approved),
    openRouterProviderRates(observed),
  )
    .filter((change) => change.newPriceUsd !== null)
    .map((change) => ({ ...change, variant: `${change.component} tokens` }));
}

/** The contract version of one observed price pair. */
export function openRouterTokenRateVersion(
  rates: OpenRouterTokenRates,
): string {
  return `${TOKEN_RATE_VERSION_PREFIX}${hashReviewedProviderRates(openRouterProviderRates(rates))}`;
}

export function isOpenRouterTokenRateVersion(
  version: string | null | undefined,
): boolean {
  return version?.startsWith(TOKEN_RATE_VERSION_PREFIX) ?? false;
}

/** The token price waiting for an operator on this row, if there is one. */
export function findPendingOpenRouterTokenRate<
  Contract extends TokenRateContract,
>(
  model: TokenRateModel,
  contracts: readonly Contract[],
): {
  changes: ModelPricingRateChange[];
  contract: Contract;
  rates: OpenRouterTokenRates;
} | null {
  if (!model.pendingProviderContractVersion) return null;
  const contract = contracts.find(
    (candidate) => candidate.version === model.pendingProviderContractVersion,
  );
  const rates = readOpenRouterTokenRates(contract);
  const approved = approvedOpenRouterTokenRates(model);
  if (!contract || !rates || !approved) return null;
  const changes = describeOpenRouterTokenRateChanges(approved, rates);
  return changes.length ? { changes, contract, rates } : null;
}
