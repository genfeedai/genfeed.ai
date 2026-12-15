import type {
  AdWatchlistPlatform,
  CreateAdWatchedAdvertiserInput,
} from './ads-research.interface';

export interface AdsDiscoveryQuery {
  brandId?: string;
  countries?: string;
  keyword: string;
  mediaType?: 'visual' | 'image' | 'video';
  limit?: number;
  platform: AdWatchlistPlatform;
}
export interface AdsDiscoverySample {
  observedAt?: string;
  freshness?: 'saved' | 'stale' | 'unknown';
  id: string;
  adPerformanceId?: string;
  mediaType?: 'image' | 'video';
  archiveUrl?: string;
  headline?: string;
  mediaUrls: string[];
  imageUrls: string[];
  videoUrls: string[];
  startedAt?: string;
}
export interface AdsDiscoveryAdvertiser {
  id: string;
  name: string;
  handle?: string;
  externalAdvertiserId?: string;
  fundingEntity?: string;
  landingDomain?: string;
  platforms: string[];
  countries: string[];
  creativeCount: number;
  activeCreativeCount?: number;
  earliestStartDate?: string;
  longevityDays?: number;
  reachEstimateMin?: number;
  reachEstimateMax?: number;
  samples: AdsDiscoverySample[];
  watchInput?: CreateAdWatchedAdvertiserInput;
}
export interface AdsDiscoveryResponse {
  id: string;
  status: 'ready' | 'empty' | 'pending' | 'unavailable' | 'unsupported';
  reason?: string;
  capability: 'keyword' | 'advertiser_lookup' | 'unsupported';
  documentationUrl: string;
  platform: AdWatchlistPlatform;
  query: string;
  countries: string[];
  advertisers: AdsDiscoveryAdvertiser[];
  sampleCount: number;
  startedAt?: string;
  expiresAt?: string;
}

export type AdsLiveSearchStatus =
  | 'ready'
  | 'empty'
  | 'unavailable'
  | 'unsupported';

export interface AdsLiveSearchInput {
  brandId?: string;
  countries?: string[];
  keyword: string;
  limit?: number;
  mediaType?: 'visual' | 'image' | 'video';
  platform?: AdWatchlistPlatform | string;
}

export interface AdsLiveSearchAdvertiser {
  handle?: string;
  id?: string;
  name: string;
}

export interface AdsLiveSearchItem {
  /** Stable public AdPerformance ID resolvable via GET /ads/research/public/:id. */
  id: string;
  /** Platform-native archive ID (e.g. Meta ad_archive_id). */
  externalAdId: string;
  source: 'public';
  platform: AdWatchlistPlatform;
  advertiser: AdsLiveSearchAdvertiser;
  headline?: string;
  text?: string;
  cta?: string;
  mediaType: 'image' | 'video' | 'carousel' | 'text' | 'unknown';
  thumbnailUrl?: string;
  imageUrls: string[];
  videoUrls: string[];
  mediaUrls: string[];
  archiveUrl?: string;
  landingPageUrl?: string;
  startedAt?: string;
  endedAt?: string;
  isActive?: boolean;
  countries: string[];
  observedAt: string;
}

export interface AdsLiveSearchResponse {
  status: AdsLiveSearchStatus;
  reason?: string;
  reasonMessage?: string;
  nextScanAt?: string;
  platform: string;
  query: string;
  countries: string[];
  mediaType: 'visual' | 'image' | 'video';
  documentationUrl?: string;
  resultCount: number;
  ads: AdsLiveSearchItem[];
}
