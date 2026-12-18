export interface LinkClickTotals {
  clicks: number;
  uniqueClicks: number;
}

/** Clicks grouped by one value: a referrer host, a platform or a campaign. */
export interface LinkClickBucket extends LinkClickTotals {
  key: string;
}

export interface LinkPostClicks extends LinkClickTotals {
  brandId: string;
  label: string;
  platform: string | null;
  postId: string;
}

/** Clicks on an organization's short links over a period. */
export interface LinkResults {
  campaigns: LinkClickBucket[];
  /** One entry per UTC day with clicks, oldest first. */
  clicksByDate: Array<LinkClickTotals & { date: string }>;
  platforms: LinkClickBucket[];
  posts: LinkPostClicks[];
  /** Hosts the clicks came from; `direct` when the browser sent none. */
  referrers: LinkClickBucket[];
  totals: LinkClickTotals;
}
