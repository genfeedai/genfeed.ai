/** Text a person reviewed in one week, by the week of the review decision. */
export interface IOutputQualityTextWeek {
  approved: number;
  /** Approved posts whose generated text is on record, so an edit can be seen. */
  approvedComparable: number;
  approvedUnedited: number;
  /** `approvedUnedited` of `approvedComparable`, 0 to 1; null with nothing to compare. */
  approvedUneditedShare: number | null;
  reviewed: number;
  /** Monday of the week, UTC (YYYY-MM-DD). */
  weekStart: string;
}

/** Generated files of one kind, by the week they were made. */
export interface IOutputQualityMediaWeek {
  /** Files in a post a person approved. */
  approved: number;
  category: string;
  /** Files the quality check failed. */
  failed: number;
  /** Files that failed the quality check and were approved in a post anyway. */
  failedThenApproved: number;
  /** `failedThenApproved` of `failed`: the check's false alarms, 0 to 1. */
  failedThenApprovedShare: number | null;
  /** `failed` of `checked`, 0 to 1. */
  failedShare: number | null;
  /**
   * Files the quality check reached a verdict on. Since v0.3.43 it looks at a
   * generated video when a post with it is scheduled or sent for approval, so
   * most videos are never checked; before, it looked at each finished video.
   */
  checked: number;
  generated: number;
  /** Files the same person made again from the same brief within a day of seeing them. */
  remade: number;
  /** `remade` of `generated`, 0 to 1. */
  remadeShare: number | null;
  weekStart: string;
}

export interface IOutputQualityFailureReason {
  category: string;
  /** The quality check that failed, such as `black_frames`. */
  check: string;
  files: number;
}

export interface IOutputQualityCreditsWeek {
  approvedPosts: number;
  creditsPerApprovedPost: number | null;
  creditsUsed: number;
  weekStart: string;
}

/**
 * Whether what Genfeed makes is good enough to use, platform-wide: counts and
 * shares only, with no organization, brand or content in it.
 */
export interface IOutputQualityReport {
  credits: IOutputQualityCreditsWeek[];
  failureReasons: IOutputQualityFailureReason[];
  generatedAt: string;
  media: IOutputQualityMediaWeek[];
  since: string;
  text: IOutputQualityTextWeek[];
  windowDays: number;
}
