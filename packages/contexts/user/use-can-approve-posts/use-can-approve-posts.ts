import { useOptionalUser } from '@genfeedai/contexts/user/user-context/user-context';
import { canApprovePosts } from '@genfeedai/contracts';
import {
  isPostHeld,
  needsPostApprover,
  type PostAwaitingReviewFields,
  type PostHoldFields,
} from '@genfeedai/helpers/content/post-review.helper';

/**
 * Whether the viewer may approve posts. An unknown role counts as yes, so the
 * button never flickers while the role loads; the API has the last word.
 */
export function useCanApprovePosts(): boolean {
  const role = useOptionalUser()?.memberRole;
  return !role || canApprovePosts(role);
}

/** Whether publishing this post would approve it, which the viewer may not do. */
export function useIsApproverMissing(
  post: (PostAwaitingReviewFields & PostHoldFields) | null,
): boolean {
  const canApprove = useCanApprovePosts();
  return (
    post !== null &&
    !canApprove &&
    (needsPostApprover(post) || isPostHeld(post))
  );
}
