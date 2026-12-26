import { useGenerationQuote } from '@genfeedai/agent/hooks/use-generation-quote';
import type {
  AgentApiService,
  EstimateGenerationCreditsParams,
  GenerationModel,
} from '@genfeedai/agent/services/agent-api.service';
import {
  type GenerationInputs,
  resolveSameRequestSettings,
} from '@genfeedai/agent/utils/generation-run-settings.util';
import { resolveGenerationChoice } from '@genfeedai/contracts/constants';
import { useMemo } from 'react';

interface UseGenerationHdOfferParams {
  apiService: AgentApiService;
  aspectRatio: string;
  duration: number;
  /** The quote of the render the card was asked for. */
  fullEstimateInput: EstimateGenerationCreditsParams;
  generationType: 'image' | 'video';
  hasImageInput: boolean;
  inputs: GenerationInputs;
  /** True while the card shows a finished draft that can be made again. */
  isDraftFinished: boolean;
  models: GenerationModel[];
  outputs: number;
  /** Everything else the quote depends on (references, scope). */
  quoteScope: readonly unknown[];
}

export interface GenerationHdOffer {
  duration: number;
  estimatedCredits: number;
  maximumCredits?: number;
  modelKey: string;
  outputs: number;
  resolution: string;
}

/**
 * A finished draft can be made again in HD: the same request on the model
 * that serves HD today, quoted at the exact settings it would run with. There
 * is no offer when that model would change the request, or without a price.
 */
export function useGenerationHdOffer({
  apiService,
  aspectRatio,
  duration,
  fullEstimateInput,
  generationType,
  hasImageInput,
  inputs,
  isDraftFinished,
  models,
  outputs,
  quoteScope,
}: UseGenerationHdOfferParams): GenerationHdOffer | null {
  const hdModelKey = isDraftFinished
    ? resolveGenerationChoice(generationType, 'hd', models, { hasImageInput })
        ?.key
    : undefined;
  const hdModel = models.find((model) => model.key === hdModelKey);
  const settings = hdModel
    ? resolveSameRequestSettings({
        aspectRatio,
        duration,
        generationType,
        inputs,
        model: hdModel,
        outputs,
      })
    : null;
  // Scalars, so the quote input stays referentially stable across renders.
  const hdDuration = settings?.duration;
  const hdOutputs = settings?.outputs;
  const hdResolution = settings?.resolution;
  const hdEstimateInput = useMemo(
    () => ({
      ...fullEstimateInput,
      autoSelectModel: undefined,
      duration: generationType === 'video' ? hdDuration : undefined,
      modelKey: hdModelKey,
      outputs: generationType === 'image' ? hdOutputs : undefined,
      resolution: hdResolution || undefined,
    }),
    [
      fullEstimateInput,
      generationType,
      hdDuration,
      hdModelKey,
      hdOutputs,
      hdResolution,
    ],
  );
  const {
    estimatedCredits,
    maximumCredits,
    isEstimateAvailable,
    resolvedModelKey,
  } = useGenerationQuote(
    apiService,
    hdEstimateInput,
    JSON.stringify([hdEstimateInput, quoteScope]),
    settings !== null,
  );

  return settings &&
    isEstimateAvailable &&
    estimatedCredits !== null &&
    resolvedModelKey
    ? {
        ...settings,
        estimatedCredits,
        maximumCredits,
        modelKey: resolvedModelKey,
      }
    : null;
}
