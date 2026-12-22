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

    const existing = storedThumbnails.get(trendKey(platform, externalId));
    if (existing) {
      return { ...video, ...existing };
    }
    if (typeof thumbnailUrl !== 'string') {
      return video;
    }

    const stored = await this.uploadCover(platform, externalId, thumbnailUrl);
    // When the copy fails the scraped link still works for now; the next scrape retries.
    return stored ? { ...video, ...stored } : video;
  }

  /**
   * Copies one cover to Genfeed storage under `<platform>/<name>`. Returns
   * null when the copy fails, after logging why.
   */
  async uploadCover(
    platform: string,
    name: string,
    coverUrl: string,
  ): Promise<StoredTrendThumbnail | null> {
    if (!EXTERNAL_ID_PATTERN.test(name) || !isHttpsUrl(coverUrl)) {
      return null;
    }
    try {
      assertUrlNotPrivate(coverUrl);
      const metadata = await this.filesClientService.uploadToS3(
        `${platform}/${name}`,
        THUMBNAIL_UPLOAD_TYPE,
        { type: FileInputType.URL, url: coverUrl },
      );
      if (!metadata.publicUrl) {
        return null;
      }
      return {
        thumbnailStorageKey:
          metadata.s3Key ?? `${THUMBNAIL_UPLOAD_TYPE}/${platform}/${name}`,
        thumbnailUrl: metadata.publicUrl,
      };
    } catch (error: unknown) {
      this.logger.warn('Failed to store trend thumbnail', {
        error: error instanceof Error ? error.message : 'unknown',
        name,
        platform,
      });
      return null;
    }
  }
}

export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}
