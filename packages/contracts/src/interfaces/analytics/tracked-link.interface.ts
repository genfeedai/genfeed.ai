/** A first-party redirect link, as the tracked-links API returns it. */
export interface TrackedLink {
  id: string;
  campaignName?: string | null;
  createdAt?: string;
  isActive: boolean;
  originalUrl: string;
  platform?: string | null;
  postId?: string | null;
  shortCode: string;
  shortUrl: string;
  stats?: {
    lastClickAt?: string | null;
    totalClicks: number;
    uniqueClicks: number;
  } | null;
  title?: string | null;
}

export interface CreateTrackedLinkInput {
  brandId?: string;
  campaignName?: string;
  platform?: string;
  postId?: string;
  url: string;
}

export interface TrackedLinkListParams {
  brandId?: string;
  campaignName?: string;
  limit?: number;
  page?: number;
  platform?: string;
  postId?: string;
}

export interface TrackedLinkPage {
  links: TrackedLink[];
  total: number;
  totalPages: number;
}

export interface LinkResultsParams {
  brandId?: string;
  campaignName?: string;
  endDate?: string;
  platform?: string;
  postId?: string;
  startDate?: string;
}
