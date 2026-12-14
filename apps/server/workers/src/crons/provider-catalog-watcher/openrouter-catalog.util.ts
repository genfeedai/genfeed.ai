import type { OpenRouterTokenRates } from '@api/collections/models/utils/openrouter-token-rate.util';
import { ModelCategory } from '@genfeedai/contracts';
import { z } from 'zod';

export const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';

/** A model listed this recently counts as newly listed; older ones were passed over before. */
const OPENROUTER_NEW_MODEL_WINDOW_DAYS = 30;

/** OpenRouter names read "Google: Gemini 4 Flash"; the vendor is already in the key. */
const VENDOR_PREFIX = /^[^:]+:\s*/;
const SECONDS_PER_DAY = 86_400;
const TOKENS_PER_MILLION = 1_000_000;

export interface OpenRouterCatalogEntry {
  category: ModelCategory.TEXT;
  description: string;
  endpoint: string;
  /** USD per million prompt tokens; null when OpenRouter states none. */
  inputUsdPerMillion: number | null;
  label: string;
  /** USD per million completion tokens; null when OpenRouter states none. */
  outputUsdPerMillion: number | null;
  sourceUrl: string;
}

const listedModel = z.object({
  architecture: z.object({ output_modalities: z.array(z.string()) }),
  created: z.number().optional(),
  description: z.string().optional(),
  expiration_date: z.string().nullish(),
  id: z.string().min(1),
  name: z.string().min(1),
  pricing: z
    .object({
      completion: z.string().optional(),
      prompt: z.string().optional(),
    })
    .optional(),
});

const catalogList = z.object({ data: z.array(z.unknown()) });
const catalogId = z.object({
  id: z.string().min(1),
  pricing: z.unknown().optional(),
});
const catalogPrices = z.object({
  completion: z.string().optional(),
  prompt: z.string().optional(),
});

/** `-1` is OpenRouter's "price depends on the request" marker; so is a missing price. */
function perMillion(price: string | undefined): number | null {
  const perToken = Number(price);
  if (price === undefined || !Number.isFinite(perToken) || perToken < 0)
    return null;
  return Number((perToken * TOKENS_PER_MILLION).toFixed(6));
}

/**
 * The text models OpenRouter listed inside the window. Routers and variant
 * suffixes (`:free`, `:thinking`) are not models of their own, an expired
 * model cannot be called, and a model that produces images or audio needs an
 * adapter this watcher does not claim to have.
 */
export function parseOpenRouterCatalog(
  payload: unknown,
  now: Date,
): OpenRouterCatalogEntry[] {
  const list = catalogList.safeParse(payload);
  if (!list.success) return [];
  const oldest =
    now.getTime() / 1000 - OPENROUTER_NEW_MODEL_WINDOW_DAYS * SECONDS_PER_DAY;
  const entries: OpenRouterCatalogEntry[] = [];
  for (const item of list.data.data) {
    const parsed = listedModel.safeParse(item);
    if (!parsed.success) continue;
    const model = parsed.data;
    const modalities = model.architecture.output_modalities;
    if (
      modalities.length !== 1 ||
      modalities[0] !== 'text' ||
      model.id.includes(':') ||
      model.id.startsWith('openrouter/') ||
      (model.expiration_date &&
        Date.parse(model.expiration_date) <= now.getTime()) ||
      (model.created ?? 0) < oldest
    )
      continue;
    entries.push({
      category: ModelCategory.TEXT,
      description: model.description?.trim() ?? '',
      endpoint: model.id,
      inputUsdPerMillion: perMillion(model.pricing?.prompt),
      label: model.name.replace(VENDOR_PREFIX, ''),
      outputUsdPerMillion: perMillion(model.pricing?.completion),
      sourceUrl: `https://openrouter.ai/${model.id}`,
    });
  }
  return entries;
}

/**
 * Every listed model id with its current token prices, unfiltered: a row the
 * registry already has is checked whatever its age or shape. Only the id is
 * required, so an odd entry never reads as a delisted model.
 */
export function parseOpenRouterListings(
  payload: unknown,
): Map<string, OpenRouterTokenRates> {
  const listings = new Map<string, OpenRouterTokenRates>();
  const list = catalogList.safeParse(payload);
  if (!list.success) return listings;
  for (const item of list.data.data) {
    const model = catalogId.safeParse(item);
    if (!model.success) continue;
    const prices = catalogPrices.safeParse(model.data.pricing);
    listings.set(model.data.id, {
      inputUsdPerMillion: perMillion(prices.data?.prompt),
      outputUsdPerMillion: perMillion(prices.data?.completion),
    });
  }
  return listings;
}
