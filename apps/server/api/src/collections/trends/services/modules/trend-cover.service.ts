import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { TrendingVideoDocument } from '@api/collections/trends/schemas/trending-video.schema';
import {
  isHttpsUrl,
  readStoredThumbnail,
  TrendThumbnailService,
} from '@api/collections/trends/services/modules/trend-thumbnail.service';
import type { TrendReferenceRecordData } from '@api/collections/trends/services/trend-reference-corpus.types';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ITrendVideoCover } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import {
  BrandGuardedMap,
  runHandledRawSql,
} from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import {
  ForbiddenException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const TIKTOK_OEMBED_URL = 'https://www.tiktok.com/oembed';
const OEMBED_TIMEOUT_MS = 8_000;

type CoverStore =
  | 'source_posts'
  | 'trending_videos'
  | 'trend_source_references';

interface CoverTarget {
  data: unknown;
  id: string;
  platform: unknown;
  sourceUrl: unknown;
  store: CoverStore;
}

function isTikTokPage(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return (
      url.protocol === 'https:' &&
      (host === 'tiktok.com' || host.endsWith('.tiktok.com'))
    );
  } catch {
    return false;
  }
}

/**
 * Repairs the cover of a TikTok video whose signed link has expired. TikTok's
 * public oEmbed answers with a fresh cover link, which is copied to Genfeed
 * storage and saved on the row, so each video is repaired once.
 */
@Traced()
@Injectable()
export class TrendCoverService {
  private readonly inFlight = new BrandGuardedMap<
    string,
    Promise<ITrendVideoCover>
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly httpService: HttpService,
    private readonly thumbnailService: TrendThumbnailService,
    private readonly logger: LoggerService,
  ) {}

  async getVideoCover(videoId: string): Promise<ITrendVideoCover> {
    const row = await this.prisma.trendingVideo.findFirst({
      select: { data: true, id: true },
      where: { id: videoId, isDeleted: false },
    });
    if (!row) {
      throw new NotFoundException('Trend video', videoId);
    }
    const data = row.data as unknown as TrendingVideoDocument;
    return this.repair({
      data,
      id: row.id,
      platform: data.platform,
      sourceUrl: data.videoUrl,
      store: 'trending_videos',
    });
  }

  async getReferenceCover(referenceId: string): Promise<ITrendVideoCover> {
    const row = await this.prisma.trendSourceReference.findFirst({
      select: { canonicalUrl: true, data: true, id: true, platform: true },
      where: { id: referenceId, isDeleted: false },
    });
    if (!row) {
      throw new NotFoundException('Trend source reference', referenceId);
    }
    const data = row.data as unknown as Partial<TrendReferenceRecordData>;
    return this.repair({
      data,
      id: row.id,
      platform: row.platform ?? data.platform,
      sourceUrl: row.canonicalUrl ?? data.canonicalUrl,
      store: 'trend_source_references',
    });
  }

  /** A source post belongs to one organization, so the lookup is scoped. */
  async getSourcePostCover(
    postId: string,
    user: AuthenticatedUser,
  ): Promise<ITrendVideoCover> {
    if (!user.organizationId) {
      throw new ForbiddenException('An organization is required');
    }
    const row = await this.prisma.sourcePost.findFirst({
      select: { id: true, platform: true, raw: true, sourceUrl: true },
      where: scopedWhere(user.organizationId, { id: postId }),
    });
    if (!row) {
      throw new NotFoundException('Source post', postId);
    }
    return this.repair({
      data: row.raw,
      id: row.id,
      platform: row.platform,
      sourceUrl: row.sourceUrl,
      store: 'source_posts',
    });
  }

  private repair(target: CoverTarget): Promise<ITrendVideoCover> {
    if (target.platform !== 'tiktok' || !isTikTokPage(target.sourceUrl)) {
      throw new UnprocessableEntityException(
        'Only TikTok covers can be repaired',
      );
    }
    const stored = readStoredThumbnail(target.data);
    if (stored) {
      return Promise.resolve({ thumbnailUrl: stored.thumbnailUrl });
    }

    const key = `${target.store}:${target.id}`;
    const running = this.inFlight.get(key);
    if (running !== undefined) {
      return running;
    }
    const started = this.storeFreshCover(target, target.sourceUrl).finally(
      () => {
        this.inFlight.delete(key);
      },
    );
    this.inFlight.set(key, started);
    return started;
  }

  private async storeFreshCover(
    target: CoverTarget,
    pageUrl: string,
  ): Promise<ITrendVideoCover> {
    const freshUrl = await this.fetchOEmbedCover(pageUrl);
    const stored = freshUrl
      ? await this.thumbnailService.uploadCover('tiktok', target.id, freshUrl)
      : null;
    if (!stored) {
      throw new UnprocessableEntityException(
        'TikTok has no cover for this video',
      );
    }
    await this.writeCover(target, stored);
    return { thumbnailUrl: stored.thumbnailUrl };
  }

  private async fetchOEmbedCover(pageUrl: string): Promise<string | null> {
    try {
      const response = await firstValueFrom(
        this.httpService.get<{ thumbnail_url?: unknown }>(TIKTOK_OEMBED_URL, {
          params: { url: pageUrl },
          timeout: OEMBED_TIMEOUT_MS,
        }),
      );
      const cover = response.data?.thumbnail_url;
      return typeof cover === 'string' && isHttpsUrl(cover) ? cover : null;
    } catch (error: unknown) {
      this.logger.warn('TikTok oEmbed did not return a cover', {
        error: error instanceof Error ? error.message : String(error),
        pageUrl,
      });
      return null;
    }
  }

  private async writeCover(
    target: CoverTarget,
    stored: { thumbnailStorageKey: string; thumbnailUrl: string },
  ): Promise<void> {
    const json = JSON.stringify(stored);
    if (target.store === 'trending_videos') {
      // sql-risk-audit: ignore raw-sql-review -- Primary-key update of one global trending_videos row; no tenant data.
      await this.prisma.$executeRaw`UPDATE "trending_videos"
        SET "data" = "data" || ${json}::jsonb,
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${target.id}`;
      return;
    }
    if (target.store === 'source_posts') {
      await runHandledRawSql(
        'checked-records',
        () =>
          // sql-risk-audit: ignore raw-sql-review -- Primary-key update of one source_posts row whose id was read under the caller's organization scope just before.
          // tenant-scope-ignore: the id was resolved through scopedWhere in getSourcePostCover
          this.prisma.$executeRaw`UPDATE "source_posts"
        SET "raw" = "raw" || ${json}::jsonb,
          "thumbnailUrl" = ${stored.thumbnailUrl},
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${target.id}`,
      );
      return;
    }
    // sql-risk-audit: ignore raw-sql-review -- Primary-key update of one global trend_source_references row; no tenant data.
    await this.prisma.$executeRaw`UPDATE "trend_source_references"
      SET "data" = "data" || ${json}::jsonb,
        "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${target.id}`;
  }
}
