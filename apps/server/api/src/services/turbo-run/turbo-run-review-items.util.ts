import type {
  ReviewInboxItemSummary,
  TurboRunItemFull,
} from '@api/services/turbo-run/turbo-run.types';
import { ReviewDecision, TurboRunItemStatus } from '@genfeedai/contracts';
import type { VideoContinuityQaReport } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';

/**
 * The text of a draft as it stands. The post can be edited after it was
 * generated; the item only carries the generated text.
 */
export function resolveDraftText(
  post: { description?: string | null } | null | undefined,
  generatedText: string | undefined,
): string | undefined {
  return post?.description?.trim() ? post.description : generatedText;
}

export function toReviewInboxItemSummary(
  row: {
    turboRunId: string;
    createdAt: Date;
    data: Prisma.JsonValue;
    id: string;
    status: string;
  },
  postsById: ReadonlyMap<string, { description: string | null }>,
): ReviewInboxItemSummary {
  const data =
    typeof row.data === 'object' &&
    row.data !== null &&
    !Array.isArray(row.data)
      ? (row.data as Record<string, unknown>)
      : {};
  const format = typeof data.format === 'string' ? data.format : 'image';
  const postId = readReviewRowPostId(row.data);
  const caption = resolveDraftText(
    postId ? postsById.get(postId) : undefined,
    typeof data.caption === 'string' ? data.caption : undefined,
  );
  const prompt = typeof data.prompt === 'string' ? data.prompt : undefined;

  return {
    turboRunId: row.turboRunId,
    createdAt: row.createdAt.toISOString(),
    format,
    id: row.id,
    mediaUrl: typeof data.mediaUrl === 'string' ? data.mediaUrl : undefined,
    platform: typeof data.platform === 'string' ? data.platform : undefined,
    postId,
    reviewDecision: ReviewDecision.UNSET,
    status: row.status,
    summary:
      caption ??
      prompt ??
      `${format.charAt(0).toUpperCase()}${format.slice(1)} ready for review`,
    continuityQa: isContinuityQaReport(data.continuityQa)
      ? data.continuityQa
      : undefined,
  };
}

/** The post a stored review item points at. */
export function readReviewRowPostId(
  data: Prisma.JsonValue,
): string | undefined {
  const postId =
    typeof data === 'object' && data !== null && !Array.isArray(data)
      ? data.postId
      : undefined;
  return typeof postId === 'string' ? postId : undefined;
}

export function getSelectedPostIds(
  turboRunItems: TurboRunItemFull[],
  itemIdSet: Set<string>,
): string[] {
  return [
    ...new Set(
      turboRunItems
        .filter(
          (item) =>
            itemIdSet.has(item.id) &&
            item.status === TurboRunItemStatus.COMPLETED &&
            item.reviewDecision !== ReviewDecision.APPROVED &&
            Boolean(item.postId),
        )
        .flatMap((item) => (item.postId ? [item.postId] : [])),
    ),
  ];
}

function isContinuityQaReport(
  value: unknown,
): value is VideoContinuityQaReport {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (value as Record<string, unknown>).schemaVersion === 1 &&
    Array.isArray((value as Record<string, unknown>).clips)
  );
}
