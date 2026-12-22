import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { TrendingVideoDocument } from '@api/collections/trends/schemas/trending-video.schema';
import type { TrendReferenceRecordData } from '@api/collections/trends/services/trend-reference-corpus.types';
import { OrganizationPaidAccessService } from '@api/common/subscriptions/organization-paid-access.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { scopedWhere } from '@api/index';
import {
  FILES_REQUEST_TIMEOUT_MS,
  FilesRetryPolicy,
  sendFilesRequest,
} from '@api/services/files-microservice/client/files-request-retry.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ITrendVideoPlayback } from '@genfeedai/contracts/interfaces';
import { filesServiceAuthHeaders } from '@libs/auth/files-service-key';
import { ConfigService } from '@libs/config/config.service';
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

/** A saved copy lives this long after the video was last scraped or played. */
export const TREND_PLAYBACK_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

const PLAYBACK_PLATFORMS: ReadonlySet<string> = new Set([
  'instagram',
  'tiktok',
]);
const PLAYBACK_HOSTS = ['tiktok.com', 'instagram.com'];
const SWEEP_BATCH_SIZE = 100;

export interface TrendPlaybackFields {
  playbackExpiresAtMs: number;
  playbackKey: string;
  playbackUrl: string;
}

/**
 * Where a saved copy is recorded. A video from the trending catalog, a source
 * reference and a followed creator's post (the tiles of the Discovery feed)
 * each keep it in their own row, in the same three fields. A source post keeps
 * them in its `raw` column, which has no sibling `data` one.
 */
type PlaybackStore =
  | 'source_posts'
  | 'trending_videos'
  | 'trend_source_references';

interface PlaybackTarget {
  data: unknown;
  id: string;
  platform: unknown;
  sourceUrl: unknown;
  store: PlaybackStore;
}

interface FilesPlaybackResponse {
  playbackKey: string;
  playbackUrl: string;
}

/** The saved-copy fields of a stored video, or null when it has no live copy. */
export function readPlaybackFields(data: unknown): TrendPlaybackFields | null {
  if (typeof data !== 'object' || data === null) {
    return null;
  }
  const { playbackExpiresAtMs, playbackKey, playbackUrl } = data as Record<
    string,
    unknown
  >;
  if (
    typeof playbackUrl !== 'string' ||
    typeof playbackKey !== 'string' ||
    typeof playbackExpiresAtMs !== 'number'
  ) {
    return null;
  }
  return { playbackExpiresAtMs, playbackKey, playbackUrl };
}

function isPlaybackSource(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return (
      url.protocol === 'https:' &&
      PLAYBACK_HOSTS.some(
        (allowed) => host === allowed || host.endsWith(`.${allowed}`),
      )
    );
  } catch {
    return false;
  }
}

/**
 * Plays TikTok and Instagram trend videos in Genfeed's own player. The clip is
 * saved on first play by a paid organization, never at scrape time, and the
 * copy is kept for seven days from the last scrape or play.
 */
@Traced()
@Injectable()
export class TrendPlaybackService {
  private readonly filesServiceUrl: string;
  private readonly inFlight = new BrandGuardedMap<
    string,
    Promise<ITrendVideoPlayback>
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly paidAccess: OrganizationPaidAccessService,
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
    private readonly logger: LoggerService,
  ) {
    this.filesServiceUrl =
      this.configService.get('GENFEEDAI_MICROSERVICES_FILES_URL') ||
      'http://localhost:3012';
  }

  async getPlayback(
    videoId: string,
    user: AuthenticatedUser,
  ): Promise<ITrendVideoPlayback> {
    const row = await this.prisma.trendingVideo.findFirst({
      select: { data: true, id: true },
      where: { id: videoId, isDeleted: false },
    });
    if (!row) {
      throw new NotFoundException('Trend video', videoId);
    }

    const data = row.data as unknown as TrendingVideoDocument;
    return this.playTarget(
      {
        data,
        id: row.id,
        platform: data.platform,
        sourceUrl: data.videoUrl,
        store: 'trending_videos',
      },
      user,
    );
  }

  /**
   * The same first-play copy for a source reference: the id a Discovery feed
   * tile carries as `sourceReferenceId`, which is not a trending video's id.
   */
  async getReferencePlayback(
    referenceId: string,
    user: AuthenticatedUser,
  ): Promise<ITrendVideoPlayback> {
    const row = await this.prisma.trendSourceReference.findFirst({
      select: { canonicalUrl: true, data: true, id: true, platform: true },
      where: { id: referenceId, isDeleted: false },
    });
    if (!row) {
      throw new NotFoundException('Trend source reference', referenceId);
    }

    const data = row.data as unknown as Partial<TrendReferenceRecordData>;
    return this.playTarget(
      {
        data,
        id: row.id,
        platform: row.platform ?? data.platform,
        sourceUrl: row.canonicalUrl ?? data.canonicalUrl,
        store: 'trend_source_references',
      },
      user,
    );
  }

  /**
   * The same first-play copy for a followed creator's post. Unlike the two
   * global catalogs, a source post belongs to one organization, so the lookup
   * is scoped to the caller's.
   */
  async getSourcePostPlayback(
    postId: string,
    user: AuthenticatedUser,
  ): Promise<ITrendVideoPlayback> {
    if (!user.organizationId) {
      throw new ForbiddenException(
        'Playing TikTok and Instagram videos in Genfeed is on paid plans',
      );
    }
    const row = await this.prisma.sourcePost.findFirst({
      select: {
        id: true,
        mediaUrls: true,
        platform: true,
        raw: true,
        sourceUrl: true,
      },
      where: scopedWhere(user.organizationId, { id: postId }),
    });
    if (!row) {
      throw new NotFoundException('Source post', postId);
    }

    return this.playTarget(
      {
        data: row.raw,
        id: row.id,
        platform: row.platform,
        sourceUrl: row.sourceUrl ?? row.mediaUrls[0],
        store: 'source_posts',
      },
      user,
    );
  }

  private async playTarget(
    target: PlaybackTarget,
    user: AuthenticatedUser,
  ): Promise<ITrendVideoPlayback> {
    const { sourceUrl } = target;
    if (
      typeof target.platform !== 'string' ||
      !PLAYBACK_PLATFORMS.has(target.platform) ||
      !isPlaybackSource(sourceUrl)
    ) {
      throw new UnprocessableEntityException(
        'This video can only be played on its platform',
      );
    }

    await this.assertPaid(user);

    const existing = readPlaybackFields(target.data);
    if (existing && existing.playbackExpiresAtMs > Date.now()) {
      return this.extendCopy(target, existing);
    }

    const key = `${target.store}:${target.id}`;
    const running = this.inFlight.get(key);
    if (running) {
      return running;
    }
    const started = this.saveCopy(target, sourceUrl).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, started);
    return started;
  }

  /**
   * Deletes every saved copy that has run out, then strips its fields from the
   * stored row. Returns how many copies were removed.
   */
  async removeExpiredCopies(): Promise<number> {
    return (
      (await this.removeExpiredFrom('trending_videos')) +
      (await this.removeExpiredFrom('trend_source_references')) +
      (await this.removeExpiredFrom('source_posts'))
    );
  }

  private async removeExpiredFrom(store: PlaybackStore): Promise<number> {
    const rows = await this.findExpired(store);

    let removed = 0;
    for (const row of rows) {
      try {
        await sendFilesRequest(
          () =>
            this.httpService.post(
              `${this.filesServiceUrl}/v1/files/process/trend-playback/delete`,
              { playbackKey: row.playbackKey },
              {
                headers: this.authHeaders(),
                timeout: FILES_REQUEST_TIMEOUT_MS.QUICK,
              },
            ),
          {
            logger: this.logger,
            operation: 'removeTrendPlayback',
            retryPolicy: FilesRetryPolicy.IDEMPOTENT,
          },
        );
        await this.clearFields(store, row.id);
        removed += 1;
      } catch (error: unknown) {
        this.logger.warn('Trend playback copy could not be removed', {
          error: error instanceof Error ? error.message : String(error),
          rowId: row.id,
          store,
        });
      }
    }
    return removed;
  }

  private async findExpired(
    store: PlaybackStore,
  ): Promise<Array<{ id: string; playbackKey: string }>> {
    const now = Date.now();
    if (store === 'trending_videos') {
      // sql-risk-audit: ignore raw-sql-review -- Daily expiry cron only, LIMIT-bounded batch over the global trending_videos catalog (no tenant data); the playback keys live in the JSON `data` blob, so there is no column to index.
      return this.prisma.$queryRaw<Array<{ id: string; playbackKey: string }>>`
        SELECT "id", "data"->>'playbackKey' AS "playbackKey"
        FROM "trending_videos"
        WHERE "data"->>'playbackKey' IS NOT NULL
          AND COALESCE(("data"->>'playbackExpiresAtMs')::bigint, 0)
            < ${now}::bigint
        LIMIT ${SWEEP_BATCH_SIZE}`;
    }
    if (store === 'source_posts') {
      // sql-risk-audit: ignore raw-sql-review -- Daily expiry cron only, LIMIT-bounded batch that reads only the saved-copy keys of source_posts (no tenant content leaves the sweep); the keys live in the JSON `raw` blob, so there is no column to index.
      // tenant-scope-ignore: system sweep across every organization; it deletes expired copies and returns no post data
      return this.prisma.$queryRaw<Array<{ id: string; playbackKey: string }>>`
        SELECT "id", "raw"->>'playbackKey' AS "playbackKey"
        FROM "source_posts"
        WHERE "raw"->>'playbackKey' IS NOT NULL
          AND COALESCE(("raw"->>'playbackExpiresAtMs')::bigint, 0)
            < ${now}::bigint
        LIMIT ${SWEEP_BATCH_SIZE}`;
    }
    // sql-risk-audit: ignore raw-sql-review -- Daily expiry cron only, LIMIT-bounded batch over the global trend_source_references catalog (no tenant data); the playback keys live in the JSON `data` blob, so there is no column to index.
    return this.prisma.$queryRaw<Array<{ id: string; playbackKey: string }>>`
      SELECT "id", "data"->>'playbackKey' AS "playbackKey"
      FROM "trend_source_references"
      WHERE "data"->>'playbackKey' IS NOT NULL
        AND COALESCE(("data"->>'playbackExpiresAtMs')::bigint, 0)
          < ${now}::bigint
      LIMIT ${SWEEP_BATCH_SIZE}`;
  }

  private async assertPaid(user: AuthenticatedUser): Promise<void> {
    if (getIsSuperAdmin(user)) {
      return;
    }
    if (
      !user.organizationId ||
      (await this.paidAccess.isSubscriptionGated(user.organizationId))
    ) {
      throw new ForbiddenException(
        'Playing TikTok and Instagram videos in Genfeed is on paid plans',
      );
    }
  }

  private async saveCopy(
    target: PlaybackTarget,
    sourceUrl: string,
  ): Promise<ITrendVideoPlayback> {
    let saved: FilesPlaybackResponse;
    try {
      const response = await sendFilesRequest<FilesPlaybackResponse>(
        () =>
          this.httpService.post(
            `${this.filesServiceUrl}/v1/files/process/trend-playback`,
            { sourceUrl, videoId: target.id },
            {
              headers: this.authHeaders(),
              timeout: FILES_REQUEST_TIMEOUT_MS.HEAVY_PROCESSING,
            },
          ),
        { logger: this.logger, operation: 'prepareTrendPlayback' },
      );
      saved = response.data;
    } catch (error: unknown) {
      this.logger.warn('Trend video could not be saved for playback', {
        error: error instanceof Error ? error.message : String(error),
        rowId: target.id,
        store: target.store,
      });
      throw new UnprocessableEntityException(
        'This video cannot be played here',
      );
    }

    const playbackExpiresAtMs = Date.now() + TREND_PLAYBACK_RETENTION_MS;
    await this.writeFields(target, {
      playbackExpiresAtMs,
      playbackKey: saved.playbackKey,
      playbackUrl: saved.playbackUrl,
    });
    return {
      playbackExpiresAt: new Date(playbackExpiresAtMs).toISOString(),
      playbackUrl: saved.playbackUrl,
    };
  }

  private async extendCopy(
    target: PlaybackTarget,
    existing: TrendPlaybackFields,
  ): Promise<ITrendVideoPlayback> {
    const playbackExpiresAtMs = Date.now() + TREND_PLAYBACK_RETENTION_MS;
    await this.writeFields(target, { ...existing, playbackExpiresAtMs });
    return {
      playbackExpiresAt: new Date(playbackExpiresAtMs).toISOString(),
      playbackUrl: existing.playbackUrl,
    };
  }

  private async writeFields(
    target: PlaybackTarget,
    fields: TrendPlaybackFields,
  ): Promise<void> {
    const json = JSON.stringify(fields);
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
          // tenant-scope-ignore: the id was resolved through scopedWhere in getSourcePostPlayback
          this.prisma.$executeRaw`UPDATE "source_posts"
        SET "raw" = "raw" || ${json}::jsonb,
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

  private async clearFields(store: PlaybackStore, id: string): Promise<void> {
    if (store === 'trending_videos') {
      // sql-risk-audit: ignore raw-sql-review -- Primary-key update of one global trending_videos row; no tenant data.
      await this.prisma.$executeRaw`UPDATE "trending_videos"
        SET "data" = "data" - 'playbackKey' - 'playbackUrl' - 'playbackExpiresAtMs',
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${id}`;
      return;
    }
    if (store === 'source_posts') {
      // sql-risk-audit: ignore raw-sql-review -- Primary-key update of one source_posts row picked by the expiry sweep; it strips only the saved-copy keys.
      // tenant-scope-ignore: system sweep by primary key; it touches no tenant content
      await this.prisma.$executeRaw`UPDATE "source_posts"
        SET "raw" = "raw" - 'playbackKey' - 'playbackUrl' - 'playbackExpiresAtMs',
          "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = ${id}`;
      return;
    }
    // sql-risk-audit: ignore raw-sql-review -- Primary-key update of one global trend_source_references row; no tenant data.
    await this.prisma.$executeRaw`UPDATE "trend_source_references"
      SET "data" = "data" - 'playbackKey' - 'playbackUrl' - 'playbackExpiresAtMs',
        "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${id}`;
  }

  private authHeaders(): Record<string, string> {
    return filesServiceAuthHeaders((key) => this.configService.get(key));
  }
}
