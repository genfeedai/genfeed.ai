/**
 * Why a publish is held when the brand Policy check could not run. A failed
 * publish run hands over only its text, so the worker recognises the hold by
 * this exact message and tries the check again.
 */
export const BRAND_POLICY_CHECK_UNAVAILABLE_MESSAGE =
  'This post is held because the brand Policy check is unavailable. Resume the existing release to check again, or retry the post if it already failed; do not create another release. A member can also review it in the app.';

/** The check can never read this draft, so trying it again does not help. */
export const BRAND_POLICY_TEXT_TOO_LONG_DETAIL =
  'The draft is too long for the brand Policy check to read.';

export const BRAND_POLICY_TEXT_TOO_LONG_MESSAGE =
  'This post is held because it is too long for the brand Policy check to read. Shorten it, or a member must approve it in the app before it can publish.';
