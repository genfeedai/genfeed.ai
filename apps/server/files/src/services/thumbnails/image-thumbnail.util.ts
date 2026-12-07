import path from 'node:path';
import type { StorageProvider } from '@genfeedai/storage';
import type { LoggerService } from '@libs/logger/logger.service';
import { safeSharp } from '@libs/media/safe-sharp.util';

export const IMAGE_THUMBNAIL_MAX_DIMENSION = 640;
const IMAGE_THUMBNAIL_QUALITY = 78;
const IMAGE_THUMBNAIL_EFFORT = 4;
const IMAGE_THUMBNAIL_SKIP_BYTES = 80_000;
/** Matches Sharp's default pixel cap (~16383x16383) to block decompression bombs. */
const IMAGE_THUMBNAIL_LIMIT_INPUT_PIXELS = 268_402_689;

const THUMBNAIL_RASTER_MIME_TYPES = new Set([
  'image/avif',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/tiff',
  'image/webp',
]);

const STRIPPABLE_RASTER_EXTENSIONS = new Set([
  '.avif',
  '.jpeg',
  '.jpg',
  '.png',
  '.tif',
  '.tiff',
  '.webp',
]);

interface GeneratedImageThumbnail {
  buffer: Buffer;
  contentType: 'image/webp';
  height: number;
  width: number;
}

interface UploadedImageThumbnail {
  thumbnailKey: string;
  thumbnailUrl: string;
}

function normalizeMimeType(contentType: string | undefined): string {
  return contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
}

export function isThumbnailEligibleMimeType(
  contentType: string | undefined,
): boolean {
  return THUMBNAIL_RASTER_MIME_TYPES.has(normalizeMimeType(contentType));
}

export function shouldGenerateImageThumbnail(params: {
  byteLength: number;
  height?: number;
  processedContentType: string;
  sourceContentType: string;
  width?: number;
}): boolean {
  if (
    params.byteLength <= 0 ||
    !isThumbnailEligibleMimeType(params.sourceContentType)
  ) {
    return false;
  }

  const normalizedProcessed = normalizeMimeType(params.processedContentType);
  const isAlreadyCompactWebp =
    normalizedProcessed === 'image/webp' &&
    typeof params.width === 'number' &&
    params.width > 0 &&
    params.width <= IMAGE_THUMBNAIL_MAX_DIMENSION &&
    typeof params.height === 'number' &&
    params.height > 0 &&
    params.height <= IMAGE_THUMBNAIL_MAX_DIMENSION &&
    params.byteLength <= IMAGE_THUMBNAIL_SKIP_BYTES;

  return !isAlreadyCompactWebp;
}

/**
 * Derive a sibling `-thumb.webp` object key in the exact same directory/prefix
 * as the full-resolution storage key.
 */
export function deriveImageThumbnailKey(storagePath: string): string {
  const dir = path.posix.dirname(storagePath);
  const base = path.posix.basename(storagePath);
  const ext = path.posix.extname(base);
  const lowerExt = ext.toLowerCase();
  const stem =
    ext &&
    STRIPPABLE_RASTER_EXTENSIONS.has(lowerExt) &&
    base.length > ext.length
      ? base.slice(0, -ext.length)
      : base;
  const thumbBase = `${stem}-thumb.webp`;
  return dir === '.' ? thumbBase : `${dir}/${thumbBase}`;
}

export async function generateImageThumbnail(
  input: Buffer,
): Promise<GeneratedImageThumbnail> {
  const rendered = await safeSharp(input, {
    limitInputPixels: IMAGE_THUMBNAIL_LIMIT_INPUT_PIXELS,
  })
    .rotate()
    .resize({
      fit: 'inside',
      height: IMAGE_THUMBNAIL_MAX_DIMENSION,
      width: IMAGE_THUMBNAIL_MAX_DIMENSION,
      withoutEnlargement: true,
    })
    .webp({
      effort: IMAGE_THUMBNAIL_EFFORT,
      quality: IMAGE_THUMBNAIL_QUALITY,
    })
    .toBuffer({ resolveWithObject: true });

  return {
    buffer: rendered.data,
    contentType: 'image/webp',
    height: rendered.info.height,
    width: rendered.info.width,
  };
}

/**
 * Best-effort upload-time WebP thumbnail generation. Any Sharp or storage error
 * logs a warning and returns `undefined` so the primary full-res upload never fails.
 */
export async function generateAndUploadImageThumbnail(params: {
  body?: Buffer;
  height?: number;
  logger: Pick<LoggerService, 'warn'>;
  processedContentType: string;
  sourceContentType: string;
  storage: Pick<StorageProvider, 'getUrl' | 'upload'>;
  storagePath: string;
  width?: number;
}): Promise<UploadedImageThumbnail | undefined> {
  const {
    body,
    height,
    logger,
    processedContentType,
    sourceContentType,
    storage,
    storagePath,
    width,
  } = params;

  if (
    !body ||
    !shouldGenerateImageThumbnail({
      byteLength: body.length,
      height,
      processedContentType,
      sourceContentType,
      width,
    })
  ) {
    return undefined;
  }

  try {
    const thumbnail = await generateImageThumbnail(body);
    if (!thumbnail.buffer || thumbnail.buffer.length === 0) {
      return undefined;
    }

    const thumbnailStoragePath = deriveImageThumbnailKey(storagePath);
    const storedKey = await storage.upload(
      thumbnail.buffer,
      thumbnailStoragePath,
      thumbnail.contentType,
    );
    return {
      thumbnailKey: storedKey,
      thumbnailUrl: storage.getUrl(storedKey),
    };
  } catch (error: unknown) {
    logger.warn(
      'Image thumbnail generation failed; continuing with full-resolution upload',
      {
        error: error instanceof Error ? error.message : String(error),
        storagePath,
      },
    );
    return undefined;
  }
}
