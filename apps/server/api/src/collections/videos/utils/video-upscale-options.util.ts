import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { BadRequestException } from '@nestjs/common';

/**
 * Throws unless the model supports the target resolution and frame rate, so a
 * quote and a charge accept exactly the same options.
 */
export function assertSupportedVideoUpscaleOptions(
  model: string,
  targetResolution: string,
  targetFps: number,
): void {
  const isTopaz = model === MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE;
  const isBytedance = model === MODEL_KEYS.REPLICATE_BYTEDANCE_VIDEO_UPSCALER;
  if (!isTopaz && !isBytedance) {
    throw new BadRequestException(`Unsupported video upscale model: ${model}`);
  }

  const resolutions = isTopaz
    ? new Set(['720p', '1080p', '4k'])
    : new Set(['720p', '1080p', '2k', '4k']);
  if (!resolutions.has(targetResolution)) {
    throw new BadRequestException(
      `${model} does not support target resolution "${targetResolution}".`,
    );
  }

  const isSupportedFps = isTopaz
    ? Number.isInteger(targetFps) && targetFps >= 15 && targetFps <= 60
    : new Set([24, 30, 60, 120]).has(targetFps);
  if (!isSupportedFps) {
    throw new BadRequestException(
      `${model} does not support target FPS ${targetFps}.`,
    );
  }
}

/**
 * What the price of an upscale depends on, the way the dispatch will send it.
 * The reviewed rates pick their variant from `providerInput` (ByteDance bills a
 * tier and a frame-rate band), so a quote without it cannot be priced.
 */
export function videoUpscalePricingInput(
  model: string,
  targetFps: number,
  targetResolution: string,
): {
  providerInput: Record<string, string | number>;
  selectors: Record<string, string | number>;
} {
  const selectors = {
    target_fps: targetFps,
    target_resolution: targetResolution,
  };
  return {
    providerInput:
      model === MODEL_KEYS.REPLICATE_BYTEDANCE_VIDEO_UPSCALER
        ? { ...selectors, processing_type: 'standard' }
        : { ...selectors },
    selectors,
  };
}

/** Both upscalers bill per second of the stored source video. */
export function isVideoUpscaleModel(model: string): boolean {
  return (
    model === MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE ||
    model === MODEL_KEYS.REPLICATE_BYTEDANCE_VIDEO_UPSCALER
  );
}
