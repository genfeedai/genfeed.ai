import type { ArticleStatus } from '@genfeedai/contracts';

/** What the brand check found in the article text. Ids and versions only. */
export interface ArticleBrandCheck {
  checkedRules: string[];
  receipt: Record<string, unknown>;
  ruleSetVersion: string;
  status: 'needs_review' | 'passed';
  violations: Array<{
    detail: string;
    offendingText: string;
    rule: string;
    ruleText: string;
  }>;
}

export interface ArticleResponse {
  brandCheck?: ArticleBrandCheck;
  id: string;
  title: string;
  content: string;
  status: ArticleStatus | 'draft' | 'published' | 'processing';
  wordCount: number;
  coverImageUrl?: string;
  createdAt: string;
  publishedAt?: string;
  updatedAt?: string;
}

export interface ArticleSearchParams {
  query: string;
  category?: string;
  limit?: number;
  offset?: number;
}

export interface ArticleSearchResult {
  id: string;
  title: string;
  excerpt: string;
  category?: string;
  createdAt: string;
}
