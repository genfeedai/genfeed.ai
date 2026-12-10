/** Why a photo failed, as far as the buyer can act on it. */
export type EventFailureKind = 'photo' | 'unknown';

/** Free retries a buyer gets for each photo that failed. */
export const EVENT_MAX_REGENERATIONS = 2;

/**
 * Words a provider uses when it refuses the input picture itself (safety or
 * face checks) rather than failing on its side. The provider's error codes are
 * not documented, so this is a best-effort match on the message; anything it
 * does not match stays `unknown` and the buyer may retry.
 */
const PHOTO_PROBLEM =
  /nsfw|safety|sensitive|flagged|content policy|prohibited|blocked|no face|face not|could not detect/i;

/** Sorts a failure message into a photo problem (retrying the same picture will not help) or unknown. */
export function classifyEventFailure(message: string): EventFailureKind {
  return PHOTO_PROBLEM.test(message) ? 'photo' : 'unknown';
}
