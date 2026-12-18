import {
  MAX_CLIP_SOURCE_SIZE_BYTES,
  type PrepareClipperUploadDto,
} from '@api/collections/clipper-projects/dto/prepare-clipper-upload.dto';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { CLIPPER_SOURCE_MAX_DURATION_SECONDS } from '@genfeedai/contracts/constants';
import {
  type ClipProcessingFlow,
  DEFAULT_CLIP_RESULT_MODE,
} from '@genfeedai/contracts/interfaces';
import { podcastSettings } from '@genfeedai/workflows/contracts';
import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';

const AUDIO_OR_VIDEO_MIME_PATTERN = /^(audio|video)\//;

export interface AcceptedUploadedSource {
  durationSeconds: number;
  sizeBytes: number;
}

/**
 * Validates a stored clip source and returns its probed size and duration.
 * The media type is the allowlist-checked type recorded when the upload was
 * prepared, so a valid audio or video file always carries it.
 */
export function readAcceptedUploadedSource(
  ingredient: IngredientDocument,
): AcceptedUploadedSource {
  const durationSeconds = ingredient.metadata?.duration;
  const sizeBytes = ingredient.metadata?.size;
  if (
    typeof sizeBytes !== 'number' ||
    !Number.isFinite(sizeBytes) ||
    sizeBytes <= 0
  ) {
    throw new BadRequestException(
      'The uploaded clip source size is unavailable.',
    );
  }
  if (
    typeof durationSeconds !== 'number' ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0
  ) {
    throw new BadRequestException(
      'The uploaded clip source duration is unavailable.',
    );
  }
  if (sizeBytes > MAX_CLIP_SOURCE_SIZE_BYTES) {
    throw new BadRequestException('Clip sources may be up to 10 GB.');
  }
  if (!AUDIO_OR_VIDEO_MIME_PATTERN.test(String(ingredient.mimeType))) {
    throw new BadRequestException(
      'The uploaded clip source is not supported audio or video media.',
    );
  }
  if (durationSeconds > CLIPPER_SOURCE_MAX_DURATION_SECONDS) {
    throw new BadRequestException('Clip sources may be up to 6 hours long.');
  }
  return { durationSeconds, sizeBytes };
}

/** True when the file itself was refused (unreadable media or over the cap). */
export function isRejectedUpload(error: unknown): boolean {
  return (
    error instanceof HttpException &&
    (error.getStatus() === HttpStatus.UNPROCESSABLE_ENTITY ||
      error.getStatus() === HttpStatus.PAYLOAD_TOO_LARGE)
  );
}

export function resolveClipperUploadSettings(dto: PrepareClipperUploadDto) {
  const preset = podcastSettings(dto.name);
  const isPodcast = preset.preset === 'podcast';
  if (isPodcast && !dto.contentType.startsWith('video/')) {
    throw new BadRequestException('Podcast Shorts require a video recording.');
  }
  const flow: ClipProcessingFlow = isPodcast ? 'review' : (dto.flow ?? 'quick');
  const mode = preset.mode ?? dto.mode ?? DEFAULT_CLIP_RESULT_MODE;
  if (
    flow === 'quick' &&
    dto.contentType.startsWith('audio/') &&
    mode === 'raw-cut'
  ) {
    throw new BadRequestException(
      'Audio sources require avatar mode because raw-cut clips need source video.',
    );
  }
  return { ...preset, flow, mode };
}
