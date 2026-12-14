import type { Platform } from '../../enums/platform.enum';

/** Where a news item was read from: a brand's RSS feed or a news search. */
export type NewsItemOrigin = 'rss' | 'search';

/** The drafts a news item can become; each lands in Publishing > Approvals. */
export type NewsDraftKind = 'post' | 'article' | 'image';

export interface INewsItem {
  /** Stable for one story: derived from its canonical URL. */
  id: string;
  title: string;
  url: string;
  summary?: string;
  imageUrl?: string;
  publishedAt?: string;
  sourceName?: string;
  origin: NewsItemOrigin;
  /** The brand niche terms this story mentions, or was found by. */
  matchedTerms: string[];
}

export interface INewsRadar {
  items: INewsItem[];
  summary: {
    /** The terms the stories are ranked on; empty when the brand set none. */
    nicheTerms: string[];
    /** Enabled RSS feeds this brand reads. */
    feedCount: number;
    /** Ranked stories before the page limit is applied. */
    totalItems: number;
  };
}

export interface INewsDraftRequest {
  brandId: string;
  title: string;
  url: string;
  summary?: string;
  sourceName?: string;
  platform?: Platform;
  /** UUID v4 of one click: a retry with the same key never drafts twice. */
  requestKey: string;
}

export interface INewsDraftResult {
  kind: NewsDraftKind;
  postId: string;
  /** The review run the draft waits in. */
  turboRunId: string;
}
