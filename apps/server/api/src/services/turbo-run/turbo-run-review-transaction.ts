import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import {
  resolveTurboRunItems,
  type TurboRunWithConfig,
  toTurboRunWithConfig,
} from '@api/services/turbo-run/turbo-run.types';
import { turboRunItemRowsInclude } from '@api/services/turbo-run/turbo-run-item-rows';
import type { TurboRunReviewLockService } from '@api/services/turbo-run/turbo-run-review-lock';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Prisma } from '@genfeedai/prisma';

/**
 * An approval writes one post per account, each with its approval, pin and
 * history, so it can outlast the default five seconds.
 */
const REVIEW_TRANSACTION_OPTIONS = { maxWait: 5_000, timeout: 30_000 };

export function runLockedReviewTransaction<T>(
  prisma: PrismaService,
  reviewLocks: TurboRunReviewLockService,
  turboRunId: string,
  orgId: string,
  operation: (
    transaction: Prisma.TransactionClient,
    turboRun: TurboRunWithConfig,
  ) => Promise<T>,
  /** Runs under the review lock, before the transaction opens. */
  prepare: () => Promise<void> = async () => {},
): Promise<T> {
  return reviewLocks.run([turboRunId], orgId, async () => {
    await prepare();
    return prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw(
        Prisma.sql`SELECT "id" FROM "turbo_runs" WHERE "id" = ${turboRunId} AND "organizationId" = ${orgId} AND "isDeleted" = false FOR UPDATE`,
      );
      const turboRun = await transaction.turboRun.findFirst({
        include: turboRunItemRowsInclude(orgId),
        where: scopedWhere(orgId, { id: turboRunId }),
      });
      if (!turboRun) throw new NotFoundException('Turbo run', turboRunId);
      const postIds = [
        ...new Set(
          resolveTurboRunItems(turboRun).flatMap((item) =>
            item.postId ? [item.postId] : [],
          ),
        ),
      ].sort();
      if (postIds.length)
        await transaction.$queryRaw(
          Prisma.sql`SELECT "id" FROM "posts" WHERE "id" IN (${Prisma.join(postIds)}) AND "organizationId" = ${orgId} AND "isDeleted" = false ORDER BY "id" FOR UPDATE`,
        );
      reviewLocks.assertActive();
      return operation(transaction, toTurboRunWithConfig(turboRun));
    }, REVIEW_TRANSACTION_OPTIONS);
  });
}
