import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { hasOrganizationBilling } from '@genfeedai/config';
import { categoryToPlural } from '@genfeedai/contracts';
import { INSTAGRAM_COVER_IMAGE_SETTING_KEY } from '@genfeedai/contracts/api-types/contracts/instagram-publishing.contract';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** How long an item stays in the Trash before its files are deleted. */
const TRASH_RETENTION_DAYS = 30;
const BATCH_SIZE = 100;
const DELETE_CONCURRENCY = 5;
const MAX_PURGES_PER_RUN = 5_000;
/** Failed attempts do not use up the purge cap, but a run still ends. */
const MAX_ATTEMPTS_PER_RUN = MAX_PURGES_PER_RUN * 2;
/** In a row: the files service is most likely down. */
const MAX_CONSECUTIVE_FAILURES = 25;
/** Only keys under this folder are ever deleted here. */
const INGREDIENT_KEY_PREFIX = 'ingredients/';

export type TrashPurgeTotals = {
  failed: number;
  purged: number;
};

type TrashRow = {
  category: string;
  id: string;
  organizationId: string | null;
  s3Key: string | null;
  thumbnailKey: string | null;
};

type PurgeOutcome = 'failed' | 'purged' | 'skipped';

/**
 * Deletes the stored files of Library items that have sat in the Trash for
 * 30 days (`trashedAt`, stamped by the `ingredients_trashed_at` trigger when
 * `isDeleted` becomes true). The row stays, stamped with `storagePurgedAt`, so
 * posts, receipts and personas that point at it still resolve; the Library
 * hides it from the Trash. Nothing is recoverable afterwards.
 *
 * Applies to every organization and category, including organizations exempt
 * from the 7-day video expiry: that exemption keeps live media, not what a
 * member deleted. An item a post uses, as media or as cover image, is kept until
 * that post is deleted: deleting it from the Library does not take it out of the
 * post. Deployments without organization billing (self-hosted) keep every file.
 */
@Traced()
@Injectable()
export class TrashPurgeService {
  private readonly context = 'TrashPurgeService';

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesClientService,
    private readonly logger: LoggerService,
  ) {}

  /** Deletes up to one run's worth of files for items trashed 30+ days ago. */
  async sweep(now = new Date()): Promise<TrashPurgeTotals> {
    const totals: TrashPurgeTotals = { failed: 0, purged: 0 };
    if (!hasOrganizationBilling()) return totals;

    const cutoff = TrashPurgeService.cutoff(now);
    let afterId: string | null = null;
    let consecutiveFailures = 0;

    while (!this.isRunFull(totals)) {
      // tenant-scope-ignore: platform trash purge enumerating trashed rows across organizations; every write below is scoped by the row's organizationId.
      const rows: TrashRow[] = await this.prisma.ingredient.findMany({
        orderBy: { id: 'asc' },
        select: {
          category: true,
          id: true,
          organizationId: true,
          s3Key: true,
          thumbnailKey: true,
        },
        take: BATCH_SIZE,
        where: {
          ...TrashPurgeService.purgeableWhere(cutoff),
          ...(afterId ? { id: { gt: afterId } } : {}),
        },
      });
      if (rows.length === 0) break;
      afterId = rows[rows.length - 1]?.id ?? null;

      for (let i = 0; i < rows.length; i += DELETE_CONCURRENCY) {
        const chunk = rows.slice(i, i + DELETE_CONCURRENCY);
        const outcomes = await Promise.all(
          chunk.map((row) => this.purge(row, cutoff)),
        );
        for (const outcome of outcomes) {
          if (outcome === 'purged') {
            totals.purged += 1;
            consecutiveFailures = 0;
          } else if (outcome === 'failed') {
            totals.failed += 1;
            consecutiveFailures += 1;
          }
        }
        // A string of failures means the files service is down: end the run
        // and try again on the next one.
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) return totals;
        if (this.isRunFull(totals)) break;
      }
    }

    if (totals.purged + totals.failed > 0) {
      this.logger.log('Trash purge finished', {
        context: this.context,
        ...totals,
      });
    }
    return totals;
  }

  static cutoff(now: Date): Date {
    return new Date(now.getTime() - TRASH_RETENTION_DAYS * MS_PER_DAY);
  }

  /**
   * Trashed rows past the cutoff whose files are still stored and that are not
   * attached to a live post. Used for the listing and repeated in the claim.
   */
  static purgeableWhere(cutoff: Date) {
    return {
      trashedAt: { lt: cutoff },
      isDeleted: true,
      organizationId: { not: null },
      postEntities: {
        none: { isDeleted: false },
      },
      postLinks: {
        none: { post: { isDeleted: false } },
      },
      storagePurgedAt: null,
    };
  }

  /** The objects this row owns, all under `ingredients/`. */
  static storageKeys(row: TrashRow): string[] {
    const own = (key: string | null): string[] => {
      const trimmed = key?.trim();
      return trimmed?.startsWith(INGREDIENT_KEY_PREFIX) ? [trimmed] : [];
    };
    return [
      ...new Set([
        ...own(row.s3Key),
        `${INGREDIENT_KEY_PREFIX}${categoryToPlural(row.category)}/${row.id}`,
        ...own(row.thumbnailKey),
        `${INGREDIENT_KEY_PREFIX}thumbnails/${row.id}`,
      ]),
    ];
  }

  private isRunFull(totals: TrashPurgeTotals): boolean {
    return (
      totals.purged >= MAX_PURGES_PER_RUN ||
      totals.purged + totals.failed >= MAX_ATTEMPTS_PER_RUN
    );
  }

  /**
   * Claims the row with one conditional update that repeats every keep rule,
   * so an item that left the Trash or got a post since the batch was
   * listed is not claimed and nothing is deleted for it. A failed delete gives
   * the claim back so the next run retries.
   */
  private async purge(row: TrashRow, cutoff: Date): Promise<PurgeOutcome> {
    const organizationId = row.organizationId;
    if (!organizationId) return 'skipped';
    // The real time, not the start of the run: an import of the same source waits
    // from here until the files are gone (`TRASH_PURGE_DELETE_WINDOW_MS`).
    let claimedAt: Date;

    try {
      const coveredPost = await this.prisma.post.findFirst({
        select: { id: true },
        where: scopedWhere(organizationId, {
          targetSettings: {
            equals: row.id,
            path: [INSTAGRAM_COVER_IMAGE_SETTING_KEY],
          },
        }),
      });
      if (coveredPost) return 'skipped';

      claimedAt = new Date();
      const claim = await this.prisma.ingredient.updateMany({
        data: { storagePurgedAt: claimedAt },
        where: scopedWhere(organizationId, {
          ...TrashPurgeService.purgeableWhere(cutoff),
          id: row.id,
        }),
      });
      if (claim.count === 0) return 'skipped';
    } catch (error: unknown) {
      this.reportFailure(error, organizationId, row.id);
      return 'failed';
    }

    try {
      for (const storageKey of TrashPurgeService.storageKeys(row)) {
        await this.files.deleteStoredObject(storageKey);
      }
      return 'purged';
    } catch (error: unknown) {
      this.reportFailure(error, organizationId, row.id);
      await this.releaseClaim(organizationId, row.id, claimedAt);
      return 'failed';
    }
  }

  private async releaseClaim(
    organizationId: string,
    ingredientId: string,
    claimedAt: Date,
  ): Promise<void> {
    try {
      await this.prisma.ingredient.updateMany({
        data: { storagePurgedAt: null },
        where: scopedWhere(organizationId, {
          id: ingredientId,
          isDeleted: true,
          storagePurgedAt: claimedAt,
        }),
      });
    } catch (error: unknown) {
      this.reportFailure(error, organizationId, ingredientId);
    }
  }

  private reportFailure(
    error: unknown,
    organizationId: string,
    ingredientId: string,
  ): void {
    this.logger.error('Trash purge failed to purge an item', {
      context: this.context,
      error: getErrorMessage(error),
      ingredientId,
      organizationId,
    });
    Sentry.captureException(error, {
      tags: { area: 'trash-purge', ingredientId },
    });
  }
}
