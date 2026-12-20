import {
  ManagedInferenceProvider,
  type ManagedInferenceRequestDto,
} from '@api/endpoints/v1/managed-inference/dto/managed-inference-request.dto';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { BadRequestException } from '@nestjs/common';

const OUTPUT_COUNT_FIELDS = [
  'batch_size',
  'n',
  'num_images',
  'num_outputs',
  'num_videos',
  'number_of_images',
  'number_of_videos',
] as const;
/** The most outputs the pricing engine quotes in one request. */
const MAX_OUTPUT_COUNT = 10_000;
const LENGTH_FIELDS = ['duration', 'num_frames', 'seconds'] as const;
const POSITIVE_INTEGER_PATTERN = /^[1-9]\d*$/;
/** Their output is as long or as large as the source file, which is not measured here. */
const SOURCE_SIZED_MODEL_PATTERN =
  /avatar|lip-?sync|motion-control|music|reframe|upscale/i;
/** Names our rates use that are not provider fields. */
const RATE_ONLY_FIELDS = ['framesPerSecond', 'generate_audio_switch'] as const;

function readCount(field: string, value: unknown): number {
  const count =
    typeof value === 'string' && POSITIVE_INTEGER_PATTERN.test(value)
      ? Number(value)
      : value;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) {
    throw new BadRequestException(`${field} must be a positive whole number`);
  }
  return count;
}

function isSent(value: unknown): boolean {
  return value !== undefined && value !== null;
}

function readOutputs(input: Record<string, unknown>): number {
  if (isSent(input.max_images) && readCount('max_images', input.max_images) > 1)
    throw new BadRequestException(
      'max_images is not supported. Send the number of images instead.',
    );
  const outputs = Math.max(
    1,
    ...OUTPUT_COUNT_FIELDS.filter((field) => isSent(input[field])).map(
      (field) => readCount(field, input[field]),
    ),
  );
  if (outputs > MAX_OUTPUT_COUNT)
    throw new BadRequestException(
      `One request can make at most ${MAX_OUTPUT_COUNT} outputs`,
    );
  return outputs;
}

/** Only fal takes a pixel size that every model billed by size obeys. */
function readSize({
  input,
  provider,
}: ManagedInferenceRequestDto): { height: number; width: number } | undefined {
  const size = input.image_size;
  if (
    provider !== ManagedInferenceProvider.FAL ||
    !size ||
    typeof size !== 'object' ||
    !('height' in size) ||
    !('width' in size)
  ) {
    return undefined;
  }
  return {
    height: readCount('image_size.height', size.height),
    width: readCount('image_size.width', size.width),
  };
}

/**
 * What the price of a managed inference request depends on. It is read only
 * from fields the provider obeys, so the quote covers what the provider makes.
 */
export function managedInferenceQuoteInput(
  dto: ManagedInferenceRequestDto,
  organizationId: string,
): ModelCreditQuoteInput {
  if (SOURCE_SIZED_MODEL_PATTERN.test(dto.model)) {
    throw new BadRequestException(
      `${dto.model} is not available through managed inference`,
    );
  }
  if (LENGTH_FIELDS.filter((field) => isSent(dto.input[field])).length > 1) {
    throw new BadRequestException(
      `Send only one of ${LENGTH_FIELDS.join(', ')}`,
    );
  }

  const { height: _height, width: _width, ...providerInput } = dto.input;
  for (const field of RATE_ONLY_FIELDS) delete providerInput[field];

  return {
    ...readSize(dto),
    organizationId,
    outputs: readOutputs(dto.input),
    provider: dto.provider,
    providerInput,
    requests: 1,
  };
}
