import type { Prisma } from '@genfeedai/prisma';

/** The client or an open transaction. */
export type CollectedReplyReader = Pick<
  Prisma.TransactionClient,
  '$queryRaw' | 'socialMessage' | 'sourcePost'
>;

/** Which feed. Without a source filter: every source of the brand. */
export interface CollectedReplyFilter {
  brandId: string;
  excludeSourceTypes?: string[];
  /** Platform id of one reply. */
  externalId?: string;
  isLiveSourceOnly?: boolean;
  platform?: string;
  search?: string;
  /** Published at this time or later. */
  since?: Date;
  sourceIds?: string[];
  sourceTypes?: string[];
  /** Published at this time or earlier. */
  until?: Date;
}

export interface FeedWindow {
  /** The feeds list an item without a publish time first. */
  isUndatedLast?: boolean;
  skip?: number;
  take: number;
}
