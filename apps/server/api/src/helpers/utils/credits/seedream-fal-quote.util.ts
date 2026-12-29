import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { BadRequestException } from '@nestjs/common';

const SEEDREAM_5_5_FAL_URL =
  'https://fal.ai/models/bytedance/seedream/v5.5/text-to-image';

/**
 * The most pixels fal makes at each Seedream 5.5 price
 * (fal.ai/models/bytedance/seedream/v5.5/text-to-image, read 2026-12-29).
 */
const SIZE_STEPS = [
  { maxPixels: 2_601_123, resolution: '1.5K' },
  { maxPixels: 4_624_220, resolution: '2K' },
  { maxPixels: 8_294_400, resolution: '4K' },
] as const;

/**
 * The named sizes fal states a price for. A request without a size is 2K. fal
 * gives no pixels for `square_hd` and the other names on this model, and most
 * of its general sizes for them are below what this model accepts.
 */
const NAMED_SIZES: Readonly<Record<string, string>> = {
  'auto_1.5K': '1.5K',
  auto_1K: '1.5K',
  auto_2K: '2K',
};
const DEFAULT_RESOLUTION = NAMED_SIZES.auto_2K;

function pixelSide(value: unknown): number {
  const side = typeof value === 'string' ? Number(value) : value;
  if (typeof side !== 'number' || !Number.isSafeInteger(side) || side < 1)
    throw new BadRequestException(
      'Send image_size with a whole width and height for Seedream 5.5.',
    );
  return side;
}

export function isSeedream55FalUrl(sourceUrl: string | undefined): boolean {
  return sourceUrl === SEEDREAM_5_5_FAL_URL;
}

/**
 * The price step of the picture fal is asked for. fal reads only `image_size`,
 * so it wins over the measured canvas.
 */
export function seedream55FalResolution({
  height,
  providerInput,
  width,
}: Pick<ModelCreditQuoteInput, 'height' | 'providerInput' | 'width'>): string {
  const size = providerInput?.image_size;
  if (typeof size === 'string') {
    if (!Object.hasOwn(NAMED_SIZES, size))
      throw new BadRequestException(
        `Seedream 5.5 has no price for image_size ${size}. Send a width and height, or one of ${Object.keys(NAMED_SIZES).join(', ')}.`,
      );
    return NAMED_SIZES[size];
  }
  if (size !== undefined && size !== null) {
    const custom = size as { height?: unknown; width?: unknown };
    height = pixelSide(custom.height);
    width = pixelSide(custom.width);
  }
  if (!height || !width) return DEFAULT_RESOLUTION;
  const pixels = height * width;
  const step = SIZE_STEPS.find(({ maxPixels }) => pixels <= maxPixels);
  if (!step)
    throw new BadRequestException(
      `Seedream 5.5 makes pictures up to 8.29 megapixels (3840 × 2160). ${width} × ${height} is too large. Choose a smaller size.`,
    );
  return step.resolution;
}
