import type {
  CrunModelInputContract,
  CrunNormalizedInput,
  CrunVideoQuoteControls,
} from '@genfeedai/contracts/interfaces';
import {
  normalizeCrunInput,
  normalizeCrunVideoDraft,
  projectCrunInputControls,
} from '@genfeedai/helpers';

export interface CrunImageProviderControls {
  aspectRatio?: string;
  outputFormat?: string;
  resolution?: string;
}

/** The provider input for an image request: the prompt, references and the controls the caller set. */
export function buildCrunImageProviderInput(
  contract: CrunModelInputContract,
  request: {
    controls: CrunImageProviderControls;
    /** Whatever the prompt builder returned; the contract rejects a non-string. */
    prompt: unknown;
    references: readonly string[];
  },
): CrunNormalizedInput {
  const { controls, prompt, references } = request;
  return normalizeCrunInput(contract, {
    prompt,
    ...(references.length ? { img_urls: [...references] } : {}),
    ...(controls.aspectRatio ? { aspect_ratio: controls.aspectRatio } : {}),
    ...(controls.resolution ? { resolution: controls.resolution } : {}),
    ...(controls.outputFormat ? { output_format: controls.outputFormat } : {}),
  });
}

/** The provider input for a video request: the draft the controls describe, frames by URL. */
export function buildCrunVideoProviderInput(
  contract: CrunModelInputContract,
  request: {
    controls: CrunVideoQuoteControls;
    modelKey: string;
    prompt: string;
    references: readonly string[];
  },
): CrunNormalizedInput {
  const { controls, modelKey, prompt, references } = request;
  return normalizeCrunVideoDraft(
    projectCrunInputControls(contract),
    {
      modelKey,
      contractVersion: controls.contractVersion,
      prompt,
      duration: controls.duration,
      ...(references[0] ? { startFrameId: references[0] } : {}),
      ...(references[1] ? { endFrameId: references[1] } : {}),
      ...(controls.aspectRatio ? { aspectRatio: controls.aspectRatio } : {}),
      ...(controls.resolution ? { resolution: controls.resolution } : {}),
      ...(controls.negativePrompt
        ? { negativePrompt: controls.negativePrompt }
        : {}),
      ...(controls.guidanceScale !== undefined
        ? { guidanceScale: controls.guidanceScale }
        : {}),
      ...(controls.translatePrompt !== undefined
        ? { translatePrompt: controls.translatePrompt }
        : {}),
    },
    'url',
  );
}
