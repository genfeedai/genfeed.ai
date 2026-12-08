import type { ImageGenerationProvider } from '@api/collections/images/services/image-generation.types';
import {
  isFalDestination,
  isGenfeedAiDestination,
  isReplicateDestination,
} from '@api/collections/models/utils/model-key.util';
import { isHiggsFieldImageModel } from '@api/services/integrations/higgsfield/helpers/higgsfield.catalog';
import type { ModelProvider } from '@genfeedai/contracts';
import {
  MODEL_KEYS,
  MODEL_OUTPUT_CAPABILITIES,
} from '@genfeedai/contracts/constants';
import { BadRequestException } from '@nestjs/common';

/** Replicate image endpoints that do not match the generic `owner/model` key shape. */
export const REPLICATE_IMAGE_MODELS: readonly string[] = [
  MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_3,
  MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
  MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4_FAST,
  MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4_ULTRA,
];

type ImageProviderMatcher = {
  matches(model: string, provider?: ModelProvider | string): boolean;
  provider: ImageGenerationProvider;
};

/**
 * Ordered dispatch table. The first matching provider wins, exactly as the
 * adapter registry has always resolved it.
 */
const IMAGE_PROVIDER_MATCHERS: readonly ImageProviderMatcher[] = [
  {
    matches: (model, provider) =>
      provider === 'crun' &&
      ['crun/google/nano-banana-pro', 'crun/bytedance/seedream-4-5'].includes(
        model,
      ),
    provider: 'crun',
  },
  // A routed Fliq offer carries the logical fal model key with provider 'fliq'.
  { matches: (_model, provider) => provider === 'fliq', provider: 'fliq' },
  { matches: (model) => model === MODEL_KEYS.KLINGAI_V2, provider: 'klingai' },
  {
    matches: (model) => isHiggsFieldImageModel(model),
    provider: 'higgsfield',
  },
  {
    matches: (model, provider) => isFalDestination(model, provider),
    provider: 'fal',
  },
  { matches: (model) => model === MODEL_KEYS.LEONARDOAI, provider: 'leonardo' },
  {
    matches: (model, provider) =>
      provider
        ? isReplicateDestination(model, provider)
        : !isFalDestination(model) &&
          !isGenfeedAiDestination(model) &&
          (REPLICATE_IMAGE_MODELS.includes(model) ||
            isReplicateDestination(model)),
    provider: 'replicate',
  },
  { matches: (model) => model === MODEL_KEYS.SDXL, provider: 'sdxl' },
];

/**
 * #4813 Single source for "which provider executes this image model". The
 * dispatch registry and the shared credit calculator (fan-out semantics) both
 * resolve through here so a quote can never assume a different provider than
 * the charge.
 */
export function resolveImageGenerationProvider(
  model: string,
  provider?: ModelProvider | string,
): ImageGenerationProvider | null {
  return (
    IMAGE_PROVIDER_MATCHERS.find((matcher) => matcher.matches(model, provider))
      ?.provider ?? null
  );
}

/** Match the adapter that executes a native batch, rather than only its key. */
export function isNativeImageBatch(
  model: string,
  provider: string | null | undefined,
): boolean {
  return Boolean(
    MODEL_OUTPUT_CAPABILITIES[model]?.isBatchSupported &&
      (provider === 'replicate' || provider === 'higgsfield'),
  );
}

export function resolveImageBillableOutputs(
  provider: string | null | undefined,
  requested = 1,
): number {
  if (provider === 'higgsfield' && requested !== 1) {
    throw new BadRequestException(
      'Higgsfield image generation currently supports one funded output per request.',
    );
  }
  return provider === 'fal' ||
    provider === 'fliq' ||
    provider === 'replicate' ||
    provider === 'crun'
    ? requested
    : 1;
}
