import Joi from 'joi';

const DIGITS_ONLY_PATTERN = /^\d+$/;

const DEFAULT_FFMPEG_MAX_CONCURRENCY = '4';

const positiveSafeIntegerString = Joi.string()
  .trim()
  .custom((value: string, helpers) => {
    const parsedValue = Number(value);

    if (
      !DIGITS_ONLY_PATTERN.test(value) ||
      !Number.isSafeInteger(parsedValue) ||
      parsedValue < 1
    ) {
      return helpers.error('any.invalid');
    }

    return value;
  }, 'positive safe integer validation');

/**
 * FFmpeg config for Files service
 */
export const ffmpegSchema = {
  FFMPEG_MAX_CONCURRENCY: positiveSafeIntegerString
    .empty('')
    .default(DEFAULT_FFMPEG_MAX_CONCURRENCY),
  TEMP_DIR: Joi.string().default('public/tmp/videos'),
  WEBSOCKET_URL: Joi.string().uri().optional().allow(''),
};
