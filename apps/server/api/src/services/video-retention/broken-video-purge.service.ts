import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  STORED_STATUSES,
  VIDEO_CATEGORIES,
  VideoRetentionService,
  type VideoRow,
} from '@api/services/video-retention/video-retention.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { IngredientStatus } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const MS_PER_HOUR = 60 * 60 * 1000;
/** A video this young may still be uploading or processing. */
const MISSING_FILE_MIN_AGE_HOURS = 24;
const FILE_CHECK_CONCURRENCY = 5;
/** Storage lookups one call may make; a larger Library takes several calls. */
const MAX_FILE_CHECKS = 1_000;

export type BrokenVideoReason = 'failed' | 'missing-file';

export type BrokenVideoPurgeOptions = {
  /** Count and list what would be removed, change nothing. */
  dryRun: boolean;
  /** A FAILED video counts as broken once it is this old. */
  failedOlderThanHours: number;
  /** Most videos one call removes or lists. */
  limit: number;
  /** Resume the missing-file scan after this video id (a previous `nextAfterId`). */
  afterId?: string;
};

export type BrokenVideoPurgeResult = {
  dryRun: boolean;
  failed: number;
  missingFile: number;
  purged: number;
  /**
   * Set when the missing-file scan stopped before the end of the Library; pass
   * it as `afterId` to continue. Null when the scan reached the end.
   */
  nextAfterId: string | null;
  /** The videos selected, with why. At most `limit`. */
  videos: { id: string; reason: BrokenVideoReason }[];
};

/**
 * Removes clearly broken, never-posted videos from one organization's Library:
 * a video whose generation FAILED, and a video that claims a stored file the
 * storage does not have. Broken means there is nothing to keep, so an
 * organization exempt from retention is purged too.
 *
 * The removal is the same soft delete a user's Library delete does (`isDeleted`),
 * so a wrong pick is reversible from the database. A video attached to a
 * scheduled, publishing, published or failed post, or recorded as posted, is
 * never selected. A storage check that errors stops the run: an unreachable
 * files service must never read as a missing file.
 */
@Traced()
@Injectable()
export class BrokenVideoPurgeService {
  private readonly context = 'BrokenVideoPurgeService';

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesClientService,
    private readonly logger: LoggerService,
  ) {}

  async purge(
    organizationId: string,
    options: BrokenVideoPurgeOptions,
    now = new Date(),
  ): Promise<BrokenVideoPurgeResult> {
    const { nextAfterId, selected } = await this.select(
      organizationId,
      options,
      now,
    );

    let purged = 0;
    if (!options.dryRun && selected.length > 0) {
      // Each reason repeats the condition it was selected under, so a video
      // retried since (FAILED to PROCESSING) or expired since is left alone.
      const idsFor = (reason: BrokenVideoReason) =>
        selected.filter((video) => video.reason === reason).map((v) => v.id);
      const result = await this.prisma.ingredient.updateMany({
        data: { isDeleted: true },
        where: scopedWhere(organizationId, {
          isDeleted: false,
          OR: [
            { id: { in: idsFor('failed') }, status: IngredientStatus.FAILED },
            {
              id: { in: idsFor('missing-file') },
              status: { in: STORED_STATUSES },
              storageExpiredAt: null,
            },
          ],
          ...VideoRetentionService.neverPostedWhere(),
        }),
      });
      purged = result.count;
      this.logger.log('Broken videos purged', {
        context: this.context,
        organizationId,
        purged,
      });
    }

    return {
      dryRun: options.dryRun,
      failed: selected.filter((video) => video.reason === 'failed').length,
      missingFile: selected.filter((video) => video.reason === 'missing-file')
        .length,
      nextAfterId,
      purged,
      videos: selected,
    };
  }

  private async select(
    organizationId: string,
    options: BrokenVideoPurgeOptions,
    now: Date,
  ): Promise<{
    nextAfterId: string | null;
    selected: { id: string; reason: BrokenVideoReason }[];
  }> {
    const failedBefore = new Date(
      now.getTime() - options.failedOlderThanHours * MS_PER_HOUR,
    );
    const failedRows = await this.prisma.ingredient.findMany({
      orderBy: { id: 'asc' },
      select: { id: true },
      take: options.limit,
      where: scopedWhere(organizationId, {
        category: { in: VIDEO_CATEGORIES },
        createdAt: { lt: failedBefore },
        isDeleted: false,
        status: IngredientStatus.FAILED,
        ...VideoRetentionService.neverPostedWhere(),
      }),
    });
    const selected: { id: string; reason: BrokenVideoReason }[] =
      failedRows.map((row) => ({ id: row.id, reason: 'failed' }));

    const remaining = options.limit - selected.length;
    let nextAfterId: string | null = null;
    if (remaining > 0) {
      const scan = await this.findMissingFiles(
        organizationId,
        remaining,
        now,
        options.afterId ?? null,
      );
      selected.push(...scan.missing);
      nextAfterId = scan.nextAfterId;
    }
    return { nextAfterId, selected };
  }

  /** Videos that claim a file the storage does not have, up to `limit`. */
  private async findMissingFiles(
    organizationId: string,
    limit: number,
    now: Date,
    startAfterId: string | null,
  ): Promise<{
    missing: { id: string; reason: 'missing-file' }[];
    nextAfterId: string | null;
  }> {
    const cutoff = new Date(
      now.getTime() - MISSING_FILE_MIN_AGE_HOURS * MS_PER_HOUR,
    );
    const missing: { id: string; reason: 'missing-file' }[] = [];
    let afterId: string | null = startAfterId;
    let lastCheckedId: string | null = null;
    let isExhausted = false;
    let checked = 0;

    while (missing.length < limit && checked < MAX_FILE_CHECKS) {
      const rows: VideoRow[] = await this.prisma.ingredient.findMany({
        orderBy: { id: 'asc' },
        select: { category: true, id: true, s3Key: true },
        take: limit,
        where: scopedWhere(organizationId, {
          category: { in: VIDEO_CATEGORIES },
          createdAt: { lt: cutoff },
          isDeleted: false,
          status: { in: STORED_STATUSES },
          storageExpiredAt: null,
          ...VideoRetentionService.neverPostedWhere(),
          ...(afterId ? { id: { gt: afterId } } : {}),
        }),
      });
      if (rows.length === 0) {
        isExhausted = true;
        break;
      }
      afterId = rows[rows.length - 1]?.id ?? null;

      for (let i = 0; i < rows.length; i += FILE_CHECK_CONCURRENCY) {
        const chunk = rows.slice(i, i + FILE_CHECK_CONCURRENCY);
        checked += chunk.length;
        lastCheckedId = chunk[chunk.length - 1]?.id ?? lastCheckedId;
        const exists = await Promise.all(
          chunk.map((row) =>
            this.files.storedObjectExists(
              VideoRetentionService.storageKey(row),
            ),
          ),
        );
        chunk.forEach((row, index) => {
          if (!exists[index] && missing.length < limit) {
            missing.push({ id: row.id, reason: 'missing-file' });
          }
        });
        if (missing.length >= limit || checked >= MAX_FILE_CHECKS) break;
      }
    }
    return { missing, nextAfterId: isExhausted ? null : lastCheckedId };
  }
}
