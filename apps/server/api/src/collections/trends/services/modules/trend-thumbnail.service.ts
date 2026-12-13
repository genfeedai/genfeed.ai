import type { StoredTrendThumbnail } from '@api/collections/trends/interfaces/trend.interfaces';
import { trendKey } from '@api/collections/trends/utils/trend-video-persistence.util';
import { assertUrlNotPrivate } from '@api/helpers/utils/ssrf/ssrf.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { FileInputType } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * TikTok signs its cover URLs for a few hours, so a cover saved as the
 * scraped link breaks long before the trend leaves the catalog.
 */
const STORED_THUMBNAIL_PLATFORMS: ReadonlySet<string> = new Set(['tiktok']);
const THUMBNAIL_UPLOAD_TYPE = 'trend-thumbnails';
const EXTERNAL_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** The stored cover of a trend row, or null when it still points at the platform. */
export function readStoredThumbnail(
  data: unknown,
): StoredTrendThumbnail | null {
  if (typeof data !== 'object' || data === null) {
    return null;
  }
  const { thumbnailStorageKey, thumbnailUrl } = data as Record<string, unknown>;
  return typeof thumbnailStorageKey === 'string' &&
    typeof thumbnailUrl === 'string'
    ? { thumbnailStorageKey, thumbnailUrl }
    : null;
}

/** Index the stored covers of existing rows by platform and external id. */
export function indexStoredThumbnails(
  docs: ReadonlyArray<{ data: unknown }>,
): Map<string, StoredTrendThumbnail> {
  const stored = new Map<string, StoredTrendThumbnail>();
  for (const doc of docs) {
    const thumbnail = readStoredThumbnail(doc.data);
    const data = doc.data as Record<string, unknown>;
    if (
      thumbnail &&
      typeof data.externalId === 'string' &&
      typeof data.platform === 'string'
    ) {
      const key = trendKey(data.platform, data.externalId);
      if (!stored.has(key)) {
        stored.set(key, thumbnail);
      }
    }
  }
  return stored;
}

/**
 * Copies a trend's cover to Genfeed storage when it is scraped, so the
 * catalog keeps showing it after the platform link expires. Each video is
 * copied once: a re-scrape reuses the stored cover.
 */
@Traced()
@Injectable()
export class TrendThumbnailService {
  constructor(
    private readonly filesClientService: FilesClientService,
    private readonly logger: LoggerService,
  ) {}

  async storeThumbnail(
    platform: string,
    video: Record<string, unknown>,
    storedThumbnails: ReadonlyMap<string, StoredTrendThumbnail>,
  ): Promise<Record<string, unknown>> {
    const { externalId, thumbnailUrl } = video;
    if (
      !STORED_THUMBNAIL_PLATFORMS.has(platform) ||
      typeof externalId !== 'string' ||
      !EXTERNAL_ID_PATTERN.test(externalId)
    ) {
      return video;
    }

    const stored = storedThumbnails.get(trendKey(platform, externalId));
    if (stored) {
      return { ...video, ...stored };
    }
    if (typeof thumbnailUrl !== 'string' || !isHttpsUrl(thumbnailUrl)) {
      return video;
    }

    try {
      assertUrlNotPrivate(thumbnailUrl);
      const metadata = await this.filesClientService.uploadToS3(
        `${platform}/${externalId}`,
        THUMBNAIL_UPLOAD_TYPE,
        { type: FileInputType.URL, url: thumbnailUrl },
      );
      if (!metadata.publicUrl) {
        return video;
      }
      return {
        ...video,
        thumbnailStorageKey:
          metadata.s3Key ??
          `${THUMBNAIL_UPLOAD_TYPE}/${platform}/${externalId}`,
        thumbnailUrl: metadata.publicUrl,
      };
    } catch (error: unknown) {
      // The scraped link still works for now; the next scrape retries.
      this.logger.warn('Failed to store trend thumbnail', {
        error: error instanceof Error ? error.message : 'unknown',
        externalId,
        platform,
      });
      return video;
    }
  }
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}
