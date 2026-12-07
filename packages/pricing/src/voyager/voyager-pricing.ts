import { VOYAGER_CATALOG } from '../reviewed-rates/voyager-catalog.data';
import type {
  VoyagerCatalogModel,
  VoyagerPricePoint,
  VoyagerPriceSelector,
} from './voyager-catalog.types';

/** The Voyager plans that set a credit's dollar value. */
export type VoyagerPlan = 'payg' | 'starter' | 'creator' | 'ultra' | 'gigamax';

/**
 * Dollars per Voyager credit by plan, from Voyager's public developer and
 * pricing pages (checked December 2026): pay as you go about 1.2 cents, then
 * 1.06, 1.0, 0.93 and 0.83 cents from Starter up to GigaMax. Prices come back
 * in credits, so a dollar figure is only as good as this table: re-check it
 * when Voyager changes a plan. Pay as you go is the safe default, the dearest.
 */
export const VOYAGER_CREDIT_USD: Readonly<Record<VoyagerPlan, number>> = {
  creator: 0.01,
  gigamax: 0.0083,
  payg: 0.012,
  starter: 0.0106,
  ultra: 0.0093,
};

export interface VoyagerPriceQuote {
  credits: number;
  /** True when a price point matched the selector; false for the model's typical charge. */
  isExactMatch: boolean;
  label: string;
  unit: string;
  usd: number;
}

export function voyagerCreditsToUsd(
  credits: number,
  plan: VoyagerPlan = 'payg',
): number {
  return credits * VOYAGER_CREDIT_USD[plan];
}

export function findVoyagerModel(id: string): VoyagerCatalogModel | undefined {
  return VOYAGER_CATALOG.models.find((model) => model.id === id);
}

function pointMatches(
  point: VoyagerPricePoint,
  selector: VoyagerPriceSelector,
): boolean {
  const entries = Object.entries(point.when);
  return (
    entries.length > 0 &&
    entries.every(([key, value]) => String(selector[key]) === String(value))
  );
}

/**
 * What one unit of a Voyager model costs for a request. The most specific price
 * point that matches wins; with none, the model's typical charge answers and
 * `isExactMatch` is false. Null when Voyager lists no price for the model.
 */
export function quoteVoyagerUnitPrice(
  modelId: string,
  selector: VoyagerPriceSelector = {},
  plan: VoyagerPlan = 'payg',
): VoyagerPriceQuote | null {
  const price = findVoyagerModel(modelId)?.price;
  if (!price) return null;

  const matched = price.points
    .filter((point) => pointMatches(point, selector))
    .sort(
      (left, right) =>
        Object.keys(right.when).length - Object.keys(left.when).length,
    )[0];
  if (matched) {
    return {
      credits: matched.credits,
      isExactMatch: true,
      label: matched.label,
      unit: price.unit,
      usd: voyagerCreditsToUsd(matched.credits, plan),
    };
  }
  if (price.estimatedCharge === null) return null;
  return {
    credits: price.estimatedCharge,
    isExactMatch: false,
    label: 'typical charge',
    unit: price.unit,
    usd: voyagerCreditsToUsd(price.estimatedCharge, plan),
  };
}
