import { withoutHiddenYoutube } from '@api/action-origin/youtube-app-only.policy';
import { scopedWhere } from '@api/index';
import type { AutonomousPublishPolicyService } from '@api/services/autonomous-publishing/autonomous-publish-policy.service';
import type { ReviewInboxSummary } from '@api/services/turbo-run/turbo-run.types';
import {
  readReviewRowPostId,
  toReviewInboxItemSummary,
} from '@api/services/turbo-run/turbo-run-review-items.util';
import { withMediaAssessmentReasons } from '@api/services/turbo-run/turbo-run-review-media-assessment.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  PersistedReviewDecision,
  TurboRunItemStatus,
} from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

/**
 * Bootstrap/overview review counts for an org (or brand).
 *
 * Counts and recent ready items come from typed `turbo_run_items` columns —
 * `groupBy` for the counters and a capped `findMany` for the preview strip.
 * The previous path loaded every run JSON blob and filtered in JS.
 */
export const readReviewInboxSummary = traced(
  'readReviewInboxSummary',
  async (
    prisma: PrismaService,
    autonomousPublishPolicy: AutonomousPublishPolicyService,
    orgId: string,
    brandId: string | undefined,
    limit: number,
  ): Promise<ReviewInboxSummary> => {
    const recentLimit = Math.max(1, Math.min(limit, 10));
    const itemWhere = scopedWhere(orgId, {
      ...(brandId ? { brandId } : {}),
    });

    const [groups, readyRows] = await Promise.all([
      prisma.turboRunItem.groupBy({
        _count: { _all: true },
        by: ['status', 'reviewDecision'],
        where: itemWhere,
      }),
      prisma.turboRunItem.findMany({
        orderBy: { createdAt: 'desc' },
        take: recentLimit,
        where: scopedWhere(orgId, {
          ...(brandId ? { brandId } : {}),
          reviewDecision: null,
          status: TurboRunItemStatus.COMPLETED,
        }),
      }),
    ]);

    const readyPostIds = readyRows.flatMap(
      (row) => readReviewRowPostId(row.data) ?? [],
    );
    const readyPosts = readyPostIds.length
      ? await prisma.post.findMany({
          select: { description: true, id: true },
          where: scopedWhere(orgId, { id: { in: readyPostIds } }),
        })
      : [];
    const readyPostsById = new Map(readyPosts.map((post) => [post.id, post]));

    let approvedCount = 0;
    let rejectedCount = 0;
    let changesRequestedCount = 0;
    let pendingCount = 0;
    let readyCount = 0;

    for (const group of groups) {
      const count = group._count._all;
      if (group.reviewDecision === PersistedReviewDecision.APPROVED) {
        approvedCount += count;
        continue;
      }
      if (group.reviewDecision === PersistedReviewDecision.REJECTED) {
        rejectedCount += count;
        continue;
      }
      if (group.reviewDecision === PersistedReviewDecision.REQUEST_CHANGES) {
        changesRequestedCount += count;
        continue;
      }
      if (
        group.status === TurboRunItemStatus.PENDING ||
        group.status === TurboRunItemStatus.PROCESSING
      ) {
        pendingCount += count;
        continue;
      }
      if (
        group.status === TurboRunItemStatus.COMPLETED &&
        group.reviewDecision == null
      ) {
        readyCount += count;
      }
    }

    return {
      approvedCount,
      changesRequestedCount,
      pendingCount,
      readyCount,
      recentItems: await withMediaAssessmentReasons(
        withoutHiddenYoutube(
          readyRows.map((row) => toReviewInboxItemSummary(row, readyPostsById)),
          (item) => item.platform,
        ),
        orgId,
        autonomousPublishPolicy,
      ),
      rejectedCount,
    };
  },
);
