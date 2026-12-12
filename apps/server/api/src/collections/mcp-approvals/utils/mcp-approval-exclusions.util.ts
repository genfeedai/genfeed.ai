import { SCHEDULED_RELEASE_TOOL_NAME } from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';

/**
 * The batch posts a requester left out on the review card (#13003), sorted,
 * or the reason they cannot be recorded. Only an Approve of a batch release
 * leaves posts out, and at least one post must stay.
 */
export function readConfirmExclusions(
  toolName: string,
  args: unknown,
  decision: 'approve' | 'decline',
  excludedIndexes: readonly number[] | undefined,
): { error: string } | { indexes: number[] } {
  if (!excludedIndexes?.length) return { indexes: [] };
  if (decision !== 'approve') {
    return { error: 'Only an approve can leave posts out.' };
  }
  const releases =
    toolName === SCHEDULED_RELEASE_TOOL_NAME &&
    isRecord(args) &&
    Array.isArray(args.releases)
      ? args.releases
      : undefined;
  if (!releases) {
    return { error: 'Only a batch of posts can leave posts out.' };
  }
  const indexes = [...new Set(excludedIndexes)].sort((a, b) => a - b);
  if (indexes.length !== excludedIndexes.length) {
    return { error: 'Each left-out post can be named only once.' };
  }
  if (indexes.some((index) => index >= releases.length)) {
    return { error: 'A left-out post is not in this batch.' };
  }
  if (indexes.length >= releases.length) {
    return { error: 'At least one post must stay to approve the batch.' };
  }
  return { indexes };
}
