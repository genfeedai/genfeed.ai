import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { PublicModelCreditRate } from '@genfeedai/contracts/interfaces';
import { creditsForUnits, multiplierToMarkupPercent } from '@genfeedai/pricing';
import type { PublicModelCatalogItem } from '@public/models/models-loader';

export interface CreditRange {
  maxCredits: number;
  minCredits: number;
}

/**
 * The model prices the website quotes, read from the live catalog. `null` is a
 * price the API did not give: the page then shows no number.
 */
export interface ModelPrices {
  avatar4s: CreditRange | null;
  image1kTo2k: CreditRange | null;
  image4k: CreditRange | null;
  /** What is added to the provider's price, in percent. */
  markupPercent: number | null;
  video8s: CreditRange | null;
  voice1kCharacters: CreditRange | null;
}

/** "8 to 15", or "8" when every variant costs the same. */
export function formatCreditSpan(
  { maxCredits, minCredits }: CreditRange,
  to: string,
  format: (value: number) => string = String,
): string {
  return minCredits === maxCredits
    ? format(minCredits)
    : `${format(minCredits)} ${to} ${format(maxCredits)}`;
}

export const NO_MODEL_PRICES: ModelPrices = {
  avatar4s: null,
  image1kTo2k: null,
  image4k: null,
  markupPercent: null,
  video8s: null,
  voice1kCharacters: null,
};

export const FLUX_3 = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE;
const MINIMAX_H3 = MODEL_KEYS.REPLICATE_MINIMAX_H3;

function toRange(
  rates: readonly PublicModelCreditRate[],
  quantity: number,
): CreditRange | null {
  if (rates.length === 0) return null;
  const credits = rates.map((rate) =>
    creditsForUnits(rate.creditsPerUnit, quantity),
  );
  return {
    maxCredits: Math.max(...credits),
    minCredits: Math.min(...credits),
  };
}

/** The range over `resolutions`, or `null` when one of them has no price. */
function resolutionRange(
  models: readonly PublicModelCatalogItem[],
  key: string,
  unit: string,
  resolutions: readonly string[],
  quantity: number,
): CreditRange | null {
  const rates = models.find((model) => model.key === key)?.creditRates ?? [];
  const byResolution = resolutions.map((resolution) =>
    rates.filter(
      (rate) =>
        rate.unit === unit &&
        String(rate.when.resolution).toLowerCase() === resolution,
    ),
  );
  return byResolution.some((matches) => matches.length === 0)
    ? null
    : toRange(byResolution.flat(), quantity);
}

function categoryRange(
  models: readonly PublicModelCatalogItem[],
  category: string,
  keyPrefix: string,
  unit: string,
  quantity: number,
): CreditRange | null {
  return toRange(
    models
      .filter(
        (model) =>
          model.category === category && model.key.startsWith(keyPrefix),
      )
      .flatMap((model) => model.creditRates)
      .filter((rate) => rate.unit === unit),
    quantity,
  );
}

export function modelPricesFromCatalog(
  models: readonly PublicModelCatalogItem[],
  marginMultiplier: number | null,
): ModelPrices {
  return {
    avatar4s: categoryRange(models, 'avatar', 'heygen/', 'second', 4),
    image1kTo2k: resolutionRange(models, FLUX_3, 'output', ['1k', '2k'], 1),
    image4k: resolutionRange(models, FLUX_3, 'output', ['4k'], 1),
    markupPercent:
      marginMultiplier === null
        ? null
        : multiplierToMarkupPercent(marginMultiplier),
    video8s: resolutionRange(models, MINIMAX_H3, 'second', ['768p', '2k'], 8),
    voice1kCharacters: categoryRange(
      models,
      'voice',
      'elevenlabs/',
      'character',
      1_000,
    ),
  };
}
