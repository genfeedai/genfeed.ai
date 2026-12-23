/**
 * Why an approved post is refused when its account is no longer connected. The
 * refusal clears the approval, so the publish run records this on the post
 * itself; the due-post sweep would only see a post without an approval.
 */
export const PUBLISH_DESTINATION_DISCONNECTED_MESSAGE =
  'The account this post was approved for is no longer connected. Reconnect it, then review the post and schedule it again.';
