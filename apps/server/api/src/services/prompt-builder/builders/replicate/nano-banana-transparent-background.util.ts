import type { PromptBuilderParams } from '@api/services/prompt-builder/interfaces/prompt-builder-params.interface';
import type { NanoBanana2Input } from '@api/services/prompt-builder/interfaces/replicate-input.interface';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';

/**
 * Only Nano Banana 3 renders a transparent background, and an alpha channel
 * needs PNG. Other models in the family ignore the request.
 */
export function applyNanoBananaTransparentBackground(
  model: string,
  params: Pick<PromptBuilderParams, 'transparentBackground'>,
  input: NanoBanana2Input,
): void {
  if (
    params.transparentBackground &&
    model === MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3
  ) {
    input.transparent_background = true;
    input.output_format = 'png';
  }
}
