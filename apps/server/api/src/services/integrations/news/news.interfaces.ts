export interface NewsSearchArticle {
  title: string;
  url: string;
  summary?: string;
  imageUrl?: string;
  publishedAt?: string;
  sourceName?: string;
}

export interface NewsSearchOptions {
  /** Only stories published after this moment. */
  from?: Date;
  pageSize?: number;
}
