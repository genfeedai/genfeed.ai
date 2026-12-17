import type { Timeframe } from '@genfeedai/contracts';
import type { INewsItem } from '@genfeedai/contracts/interfaces';

export type NewsTimeframe = Timeframe.H24 | Timeframe.H72 | Timeframe.D7;

/** A story before ranking; a searched one already matched its search term. */
export type NewsCandidate = Omit<INewsItem, 'id'>;

export interface NewsRadarInput {
  brandId: string;
  /** Fill in with built-in feeds while the brand's own have no story. */
  includeBuiltInFeeds?: boolean;
  organizationId: string;
  timeframe?: NewsTimeframe;
  /** Extra terms to search and match, such as the topics of one agent. */
  topics?: string[];
}

export interface GeneratedNewsArticle {
  content: string;
  id: string;
  label: string;
}

export interface GeneratedNewsImage {
  ingredientId: string;
  mediaUrl: string;
}
