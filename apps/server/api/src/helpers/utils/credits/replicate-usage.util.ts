import { AsyncLocalStorage } from 'node:async_hooks';
import { MODEL_KEYS } from '@genfeedai/contracts/constants/model-keys.constant';
import type { ModelBillableQuoteSnapshot } from '@genfeedai/contracts/interfaces';
import { z } from 'zod';

const resolutionImages = new Set<string>([
  MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_1,
  MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3,
]);
const qualityImages = new Set<string>([
  MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2_5_FLARE,
  MODEL_KEYS.REPLICATE_OPENAI_GPT_IMAGE_2_5_SUNBURST,
]);
const video = MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5;
const lite = MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_LITE;

function metric(model: string) {
  if (model === video) return 'second';
  if (model === lite || resolutionImages.has(model) || qualityImages.has(model))
    return 'output';
  return undefined;
}

/** Only the six native tariffs with confirmed prediction metrics. A different
 * provider's tokens, an input video and a legacy estimate cannot use this rule. */
export function replicateUsageBounds(
  quote?: ModelBillableQuoteSnapshot | null,
) {
  if (
    quote?.provider !== 'replicate' ||
    quote.costSource !== 'reviewed-provider' ||
    quote.providerQuote ||
    quote.credits <= 0 ||
    (quote.routedDispatch &&
      (quote.routedDispatch.provider !== 'replicate' ||
        quote.routedDispatch.endpoint !== quote.modelKey))
  )
    return;
  const unit = metric(quote.modelKey);
  const rates = quote.pricingProfile.reviewedPricing?.rates;
  if (
    !unit ||
    rates?.length !== 1 ||
    rates[0].unit !== unit ||
    rates[0].durationFormula ||
    rates[0].includedUnits ||
    rates[0].minimumUnits ||
    rates[0].roundUnitsTo ||
    (resolutionImages.has(quote.modelKey) && !rates[0].when.resolution) ||
    (qualityImages.has(quote.modelKey) && !rates[0].when.model_variant) ||
    (unit === 'second' &&
      (rates[0].isPerOutput !== true ||
        !rates[0].when.resolution ||
        rates[0].when.model_variant !== 'non_video_in' ||
        !quote.quantities.duration))
  )
    return;
  // These tariffs have an exact price for the requested units. The existing
  // authorization is the ceiling, with no extra buffer or later top-up.
  return { estimatedCredits: quote.credits, maximumCredits: quote.credits };
}

const receiptSchema = z.object({
  predictionId: z.string().min(1),
  model: z.string().min(1),
  units: z.number().finite().positive(),
  resolution: z.string().optional(),
  variant: z.string().optional(),
});
type Receipt = z.infer<typeof receiptSchema>;
const predictionSchema = z.object({
  id: z.string().min(1),
  status: z.enum(['succeeded', 'completed']),
  model: z.string().min(1),
  metrics: z.object({
    image_output_count: z.number().int().positive().optional(),
    video_output_duration_seconds: z.number().finite().positive().optional(),
    resolution_target: z.string().optional(),
    model_variant: z.string().optional(),
  }),
});

/** Called only with the re-fetched prediction. Never read metrics or a
 * billable model identity from the incoming webhook, even when signed. */
export function predictionReceipt(record: unknown): Receipt | undefined {
  const result = predictionSchema.safeParse(record);
  if (!result.success) return;
  const { id, model, metrics } = result.data;
  if (!metric(model)) return;
  const units =
    model === video
      ? metrics.video_output_duration_seconds
      : metrics.image_output_count;
  if (!units) return;
  return {
    predictionId: id,
    model,
    units,
    ...(metrics.resolution_target
      ? { resolution: metrics.resolution_target }
      : {}),
    ...(metrics.model_variant ? { variant: metrics.model_variant } : {}),
  };
}

const storage = new AsyncLocalStorage<Receipt | undefined>();
export function withPredictionReceipt<T>(
  receipt: unknown,
  run: () => Promise<T>,
) {
  return storage.run(receiptSchema.safeParse(receipt).data, run);
}

/** Keep only financial evidence alongside the durable workflow result. */
export function predictionEvidence(externalId: string) {
  const receipt = storage.getStore();
  return receipt?.predictionId === externalId
    ? { predictionUsage: receipt }
    : {};
}

export function reportedUnits(
  quote: ModelBillableQuoteSnapshot | undefined | null,
  externalId: string | null | undefined,
  evidence: unknown = storage.getStore(),
) {
  if (!quote || !externalId || !replicateUsageBounds(quote)) return;
  const receipt = receiptSchema.safeParse(evidence).data;
  if (!receipt || receipt.model !== quote.modelKey) return;
  const tier = quote.pricingProfile.reviewedPricing?.rates[0].when;
  if (
    (tier?.resolution !== undefined &&
      tier.resolution !== receipt.resolution) ||
    (tier?.model_variant !== undefined &&
      tier.model_variant !== receipt.variant)
  )
    return;
  if (receipt.model === video)
    return receipt.predictionId === externalId ? receipt.units : undefined;
  if (!Number.isSafeInteger(receipt.units)) return;
  // A batched prediction reports one count. Each indexed, delivered output
  // accounts for one unit, never the entire count for every slot.
  if (externalId === receipt.predictionId) return receipt.units;
  const prefix = `${receipt.predictionId}_`;
  if (!externalId.startsWith(prefix)) return;
  const index = Number(externalId.slice(prefix.length));
  return Number.isSafeInteger(index) &&
    index >= 0 &&
    index < receipt.units &&
    externalId === `${prefix}${index}`
    ? 1
    : undefined;
}

export function workflowPredictionUnits(
  continuation: { provider: string; providerResult?: unknown },
  quote: ModelBillableQuoteSnapshot | null | undefined,
  jobId: string | undefined,
) {
  if (continuation.provider !== 'replicate' || !jobId) return {};
  const result = z
    .object({ externalId: z.literal(jobId), predictionUsage: receiptSchema })
    .safeParse(continuation.providerResult);
  if (!result.success) return {};
  const units = reportedUnits(quote, jobId, result.data.predictionUsage);
  return units === undefined ? {} : { reportedUnits: units };
}
