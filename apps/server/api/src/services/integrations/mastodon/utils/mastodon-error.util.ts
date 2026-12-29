import { readRecordOrNull } from '@genfeedai/utils/data/extract.util';

/**
 * Mastodon answers 404 for a status that does not exist or that this login may
 * not see. Its author sees their own private statuses, so for them it is gone.
 */
export function isMastodonStatusMissingError(error: unknown): boolean {
  const response = readRecordOrNull(readRecordOrNull(error)?.response);
  return response?.status === 404;
}
