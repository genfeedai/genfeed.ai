import type {
  IReleasePolicyHold,
  IScheduledReleaseBatchItemError,
  IScheduledReleaseBatchPost,
} from '@genfeedai/contracts/interfaces';

/** One channel of a reviewed release, as the scheduler preview describes it. */
export interface ReleaseReviewPost extends IScheduledReleaseBatchPost {
  /** The release it belongs to, by position in the reviewed call. */
  releaseIndex: number;
  /** The release's target it shows; a release can post to several channels. */
  target: Record<string, unknown>;
}

/**
 * What a release review card shows (#13003), read before the person decides.
 * A part that could not be read is null, never empty: the card says so.
 */
export interface ReleaseReviewSnapshot {
  releases: Record<string, unknown>[];
  /** Null when the posts could not be previewed; the card cannot approve. */
  posts: ReleaseReviewPost[] | null;
  /** Null when the brand Policy could not be checked. */
  holds: IReleasePolicyHold[] | null;
  /** One fingerprint per release of what the card shows; null when it cannot approve. */
  digests: string[] | null;
  /** More channels than one preview covers; the card cannot approve. */
  isTooLarge: boolean;
}

/** How the review card is framed. */
export interface ReleaseReviewViewOptions {
  /** The call passed `releases`, so each release can be answered on its own. */
  isBatch: boolean;
  /** Releases the batch left out as invalid. */
  invalid?: IScheduledReleaseBatchItemError[];
  /** The person approved an earlier card and the content changed since. */
  isStale?: boolean;
}

/** What became of a release the person answered on the review card. */
export type ReleaseReviewOutcome =
  | 'changed'
  | 'changes_requested'
  | 'failed'
  | 'rejected'
  | 'scheduled'
  | 'scheduling';
