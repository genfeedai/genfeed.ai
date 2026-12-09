import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  STORED_STATUSES,
  VIDEO_CATEGORIES,
  VideoRetentionService,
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
};

export type BrokenVideoPurgeResult = {
  dryRun: boolean;
  failed: number;
  missingFile: number;
  purged: number;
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
    const selected = await this.select(organizationId, options, now);

    let purged = 0;
    if (!options.dryRun && selected.length > 0) {
      const result = await this.prisma.ingredient.updateMany({
        data: { isDeleted: true },
        where: scopedWhere(organizationId, {
          id: { in: selected.map((video) => video.id) },
          isDeleted: false,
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
      purged,
      videos: selected,
    };
  }

  private async select(
    organizationId: string,
    options: BrokenVideoPurgeOptions,
    now: Date,
  ): Promise<{ id: string; reason: BrokenVideoReason }[]> {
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
    if (remaining > 0) {
      selected.push(
        ...(await this.findMissingFiles(organizationId, remaining, now)),
      );
    }
    return selected;
  }

  /** Videos that claim a file the storage does not have, up to `limit`. */
  private async findMissingFiles(
    organizationId: string,
    limit: number,
    now: Date,
  ): Promise<{ id: string; reason: 'missing-file' }[]> {
    const cutoff = new Date(
      now.getTime() - MISSING_FILE_MIN_AGE_HOURS * MS_PER_HOUR,
    );
    const missing: { id: string; reason: 'missing-file' }[] = [];
    let afterId: string | null = null;
    let checked = 0;

    while (missing.length < limit && checked < MAX_FILE_CHECKS) {
      const rows: { id: string; s3Key: string | null }[] =
        await this.prisma.ingredient.findMany({
          orderBy: { id: 'asc' },
          select: { id: true, s3Key: true },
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
      if (rows.length === 0) break;
      afterId = rows[rows.length - 1]?.id ?? null;

      for (let i = 0; i < rows.length; i += FILE_CHECK_CONCURRENCY) {
        const chunk = rows.slice(i, i + FILE_CHECK_CONCURRENCY);
        checked += chunk.length;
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
    return missing;
  }
}
