import type { CampaignTargetDocument } from '@api/collections/campaign-targets/schemas/campaign-target.schema';
import { readXPostDate } from '@api/collections/outreach-campaigns/services/campaign-target-url.util';
import { CampaignPlatform } from '@genfeedai/contracts';
import { OUTREACH_MAX_POST_AGE_DAYS } from '@genfeedai/contracts/constants';

export const MAX_POST_AGE_MS = OUTREACH_MAX_POST_AGE_DAYS * 24 * 60 * 60 * 1000;

/**
 * Whether the post of a reply target is past the maximum age. A post is at
 * least as old as its target, and the id of an X post tells its date, so an old
 * target without a stored date is found too. Not for a person to message.
 */
export function isPostTooOld(
  target: Pick<
    CampaignTargetDocument,
    'contentCreatedAt' | 'createdAt' | 'externalId' | 'platform'
  >,
  now: Date = new Date(),
): boolean {
  const { contentCreatedAt, createdAt, externalId, platform } = target;
  const postedAt =
    contentCreatedAt ??
    ((platform ?? CampaignPlatform.TWITTER) === CampaignPlatform.TWITTER &&
    externalId
      ? readXPostDate(externalId)
      : undefined);
  const oldest = now.getTime() - MAX_POST_AGE_MS;
  return [postedAt, createdAt].some(
    (date) =>
      date != null && new Date(date as Date | string).getTime() < oldest,
  );
}
