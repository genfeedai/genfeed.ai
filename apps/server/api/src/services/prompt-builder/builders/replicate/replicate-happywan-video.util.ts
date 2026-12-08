import type { PromptBuilderParams } from '@api/services/prompt-builder/interfaces/prompt-builder-params.interface';
import type { HappyWanInput } from '@api/services/prompt-builder/interfaces/replicate-input.interface';
import { getModelMaxReferences } from '@genfeedai/contracts/constants';
import {
  calculateAspectRatio,
  normalizeAspectRatioForModel,
} from '@genfeedai/helpers';

const HAPPY_WAN_RESOLUTIONS = ['480p', '720p', '1080p'];

export function buildHappyWanVideoPrompt(
  model: string,
  params: PromptBuilderParams,
  promptText: string,
): HappyWanInput {
  const aspectRatio = calculateAspectRatio(params.width, params.height);
  const normalizedRatio = normalizeAspectRatioForModel(model, aspectRatio);
  const duration = Math.min(Math.max(params.duration ?? 5, 2), 45);
  const requestedResolution = params.resolution?.toLowerCase();
  const resolution = HAPPY_WAN_RESOLUTIONS.includes(requestedResolution ?? '')
    ? (requestedResolution as string)
    : '1080p';

  const input: HappyWanInput = {
    aspect_ratio: normalizedRatio,
    duration,
    prompt: promptText,
    resolution,
  };

  if (params.isAudioEnabled !== undefined) {
    input.generate_audio = params.isAudioEnabled;
  }

  // HappyWan forbids combining first/last frames with reference inputs:
  // use frames when an end frame is set or only one image is provided,
  // and reference_images when multiple stills are supplied.
  if (params.endFrame) {
    if (params.references && params.references.length > 0) {
      input.first_frame_image = params.references[0];
    }
    input.last_frame_image = params.endFrame;
  } else if (params.references && params.references.length > 1) {
    input.reference_images = params.references.slice(
      0,
      getModelMaxReferences(model),
    );
    input.task_type = 'reference';
  } else if (params.references && params.references.length === 1) {
    input.first_frame_image = params.references[0];
  }

  return input;
}
