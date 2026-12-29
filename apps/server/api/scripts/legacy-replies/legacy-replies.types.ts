import type { ReplyTable } from './legacy-replies.sql';

export type LegacyReplyCommand = 'copy' | 'hide' | 'undo';

export interface LegacyRepliesArgs {
  command: LegacyReplyCommand;
  isLive: boolean;
}

/**
 * - `copied`: it has a comment now, new or already stored.
 * - `commentDeleted`: a person deleted its comment; it points there and stays so.
 * - `originalDeleted`: deleted while the copy ran, so nothing was copied.
 * - `threadDeleted`: a person deleted its thread, so it is left as it is.
 * - `threadSegment`: part of the brand's own thread, which stays a post.
 * - `withoutPlatformId`: nothing names it on the platform; left as it is.
 */
export type CopyOutcome =
  | 'commentDeleted'
  | 'copied'
  | 'failed'
  | 'originalDeleted'
  | 'threadDeleted'
  | 'threadSegment'
  | 'withoutPlatformId';

export type CopyCounts = Record<CopyOutcome, number>;

export interface CopyReport {
  /** Per organization and table. */
  counts: Array<{
    counts: CopyCounts;
    organizationId: string;
    table: ReplyTable;
  }>;
  failures: Array<{ id: string; message: string; table: ReplyTable }>;
}

export type HideReport = Record<ReplyTable, number>;
