export interface LinkedInAdsOAuthTokens {
  accessToken: string;
  expiresIn: number;
  /** Raw `scope` field, absent when LinkedIn did not name the grants. */
  scope?: unknown;
}

export interface LinkedInAdsAccount {
  id: string;
  name: string;
  currency: string;
  status: string;
}

export interface LinkedInAdsAccountElement {
  id: number;
  name?: string;
  currency?: string;
  status?: string;
}

export interface LinkedInAdsListResponse<T> {
  elements?: T[];
  metadata?: LinkedInAdsPageMetadata;
}

interface LinkedInAdsPageMetadata {
  nextPageToken?: string;
}
