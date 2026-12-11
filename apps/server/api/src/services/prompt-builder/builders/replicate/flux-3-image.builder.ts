import {
  type Flux3Resolution,
  isFlux3AspectRatio,
  isFlux3Resolution,
} from '@genfeedai/contracts/constants';
import { calculateAspectRatio } from '@genfeedai/helpers';

export interface Flux3ImageInput extends Record<string, unknown> {
  prompt: string;
  images: string[];
  aspect_ratio: string;
  resolution: Flux3Resolution;
  grounding: false;
  output_format: 'jpg';
  output_quality: 80;
}
export function buildFlux3ImageInput(
  prompt: string,
  images: string[] = [],
  resolution: string = '1k',
  aspectRatio: string = 'auto',
): Flux3ImageInput {
  if (
    !isFlux3Resolution(resolution) ||
    !isFlux3AspectRatio(aspectRatio) ||
    images.length > 10
  )
    throw new Error('Invalid FLUX.3 image controls');
  return {
    prompt,
    images,
    aspect_ratio: aspectRatio,
    resolution,
    grounding: false,
    output_format: 'jpg',
    output_quality: 80,
  };
}

/**
 * FLUX.3 takes the ratio from the request, not from the pixel size, so a
 * 1024x1024 workflow node would otherwise go out as `auto`. Dimensions whose
 * ratio FLUX.3 does not list stay `auto`.
 */
export function deriveFlux3AspectRatio(
  width?: number,
  height?: number,
): string {
  if (!width || !height) return 'auto';
  const ratio = calculateAspectRatio(width, height);
  return isFlux3AspectRatio(ratio) ? ratio : 'auto';
}
