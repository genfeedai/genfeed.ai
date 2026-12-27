/**
 * Failed analytics collections in a row, about four days of them, before
 * Genfeed asks a post only weekly and its owner is asked whether it still exists.
 */
export const ANALYTICS_FAILURE_LIMIT = 10;

/**
 * Genfeed can no longer read this post, and its network does not say why, so
 * only its owner can tell whether it was deleted.
 */
export function needsLiveCheck(post: {
  analyticsFailureCount?: number | null;
  removedFromPlatformAt?: Date | string | null;
}): boolean {
  return (
    !post.removedFromPlatformAt &&
    (post.analyticsFailureCount ?? 0) >= ANALYTICS_FAILURE_LIMIT
  );
}
