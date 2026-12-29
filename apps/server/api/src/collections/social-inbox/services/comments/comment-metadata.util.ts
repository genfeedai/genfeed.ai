import type { CollectedReplyDetails } from '@api/collections/social-inbox/services/comments/comment-metadata.types';
import type { Prisma } from '@genfeedai/prisma';
import {
  readRecord,
  readRecordOrNull,
} from '@genfeedai/utils/data/extract.util';

/** What a collected reply carried in the feeds; null for any other comment. */
export function readCollectedDetails(
  metadata: unknown,
): CollectedReplyDetails | null {
  const collected = readRecordOrNull(readRecord(metadata).collected);
  return collected && Array.isArray(collected.sourceIds)
    ? (collected as unknown as CollectedReplyDetails)
    : null;
}

/**
 * Adds what a collector or the extension knew to a comment's metadata, and keeps
 * every other key. A reply can be collected through several sources: it stays in
 * each of their feeds, with the newest numbers. The first capture wins.
 *
 * Returns null when nothing changes.
 */
export function mergeCommentMetadata(
  stored: unknown,
  added: {
    collected?: CollectedReplyDetails | null;
    extensionCapture?: Prisma.JsonObject | null;
  },
): Prisma.InputJsonObject | null {
  const current = readRecord(stored);
  const merged: Record<string, unknown> = { ...current };
  if (added.extensionCapture && !current.extensionCapture)
    merged.extensionCapture = added.extensionCapture;
  if (added.collected) {
    const known = readCollectedDetails(stored);
    const newest =
      known && known.collectedAt > added.collected.collectedAt
        ? known
        : added.collected;
    merged.collected = {
      ...newest,
      sourceIds: [
        ...new Set([...(known?.sourceIds ?? []), ...added.collected.sourceIds]),
      ],
    };
  }
  const isChanged =
    merged.extensionCapture !== current.extensionCapture ||
    JSON.stringify(merged.collected) !== JSON.stringify(current.collected);
  return isChanged ? (merged as Prisma.InputJsonObject) : null;
}

/** Takes a reply out of one source's feed; the comment itself stays. */
export function withoutCollectedSource(
  metadata: unknown,
  sourceId: string,
): Prisma.InputJsonObject {
  const { collected: _collected, ...rest } = readRecord(metadata);
  const known = readCollectedDetails(metadata);
  const sourceIds = known?.sourceIds.filter((id) => id !== sourceId) ?? [];
  return (
    known && sourceIds.length > 0
      ? { ...rest, collected: { ...known, sourceIds } }
      : rest
  ) as Prisma.InputJsonObject;
}
