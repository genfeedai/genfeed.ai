export type GoogleSearchConsoleDimension =
  | 'query'
  | 'page'
  | 'country'
  | 'device'
  | 'date'
  | 'searchAppearance';

export interface GoogleSearchConsoleSite {
  id: string;
  siteUrl: string;
  permissionLevel: string;
}

export interface GoogleSearchConsoleSearchAnalyticsRow {
  keys: string[];
  query?: string;
  page?: string;
  country?: string;
  device?: string;
  date?: string;
  searchAppearance?: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GoogleSearchConsoleSearchAnalyticsParams {
  siteUrl: string;
  startDate: string;
  endDate: string;
  dimensions?: GoogleSearchConsoleDimension[];
  rowLimit?: number;
  startRow?: number;
  scope?: 'generativeAi';
}

export interface GoogleSearchConsoleSearchAnalyticsResult {
  id: string;
  siteUrl: string;
  startDate: string;
  endDate: string;
  dimensions: GoogleSearchConsoleDimension[];
  rows: GoogleSearchConsoleSearchAnalyticsRow[];
  responseAggregationType?: string;
}

export type SearchMetrics = Pick<
  GoogleSearchConsoleSearchAnalyticsRow,
  'clicks' | 'impressions' | 'position' | 'ctr'
>;
export interface SearchOpportunity {
  query: string;
  page: string;
  reason: 'decline' | 'ranking' | 'ctr' | 'overlap';
  impressions: number;
  clicks: number;
  position: number;
  previousClicks?: number;
  competingPage?: string;
  brief: string;
}
export interface SearchPageAudit {
  page: string;
  issues: string[];
  title?: string;
  canonical?: string;
  indexing?: string;
  internalLinks?: number;
}
export interface OrganicSearchReport {
  siteUrl: string;
  startDate: string;
  endDate: string;
  previousStartDate: string;
  previousEndDate: string;
  generativeAi: {
    current: Omit<SearchMetrics, 'position'> | null;
    previous: Omit<SearchMetrics, 'position'> | null;
  } | null;
  current: SearchMetrics;
  previous: SearchMetrics;
  daily: GoogleSearchConsoleSearchAnalyticsRow[];
  pages: GoogleSearchConsoleSearchAnalyticsRow[];
  queries: GoogleSearchConsoleSearchAnalyticsRow[];
  countries: GoogleSearchConsoleSearchAnalyticsRow[];
  devices: GoogleSearchConsoleSearchAnalyticsRow[];
  opportunities: SearchOpportunity[];
  audits: SearchPageAudit[];
  sitemaps: { path: string; errors: number; warnings: number }[] | null;
}
export interface OrganicSearchResult {
  properties: string[];
  report?: OrganicSearchReport;
  archive?: {
    day: string;
    generativeAi: boolean;
    clicks: number;
    impressions: number;
    position: number | null;
  }[];
  weeklyReview?: { endDate: string; opportunities: SearchOpportunity[] };
}
