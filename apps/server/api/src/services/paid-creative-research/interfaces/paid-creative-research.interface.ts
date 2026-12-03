import type {
  NormalizedPaidCreativeRecord,
  PaidCreativePlatform,
  PaidCreativeProvider,
} from '@genfeedai/integrations/ads';

/**
 * Why a transparency source cannot be polled right now. Every value is a
 * stable machine code: it is persisted on the watched advertiser row and
 * surfaced to the operator, so it must never carry provider prose.
 */
export type PaidCreativeReadinessBlocker =
  | 'google_ads_transparency_contract_fixtures_missing'
  | 'paid_creative_apify_token_missing'
  | 'paid_creative_source_unavailable'
  | 'x_ads_repository_commercial_use_not_approved'
  | 'x_ads_repository_contract_fixtures_missing'
  | 'x_ads_repository_entitlement_not_confirmed';

/**
 * Why one ingestion attempt produced no fresh snapshot. Readiness blockers are
 * a subset: a source can be perfectly reachable and still fail this run.
 */
export type PaidCreativeIngestionErrorCode =
  | PaidCreativeReadinessBlocker
  | 'paid_creative_platform_unsupported'
  | 'paid_creative_snapshot_write_failed'
  | 'research_collection_start_unreconciled'
  | 'research_paid_access_required'
  | 'research_scan_limit_reached'
  | 'research_subscription_unverified';

export interface PaidCreativeReadiness {
  available: boolean;
  blockers: PaidCreativeReadinessBlocker[];
  documentationUrl: string;
  status: 'available' | 'unavailable';
}

export interface PaidCreativeFetchRequest {
  /** ISO country codes to scope the archive query to, when it supports them. */
  countries?: string[];
  mediaType?: 'visual' | 'image' | 'video';
  externalAdvertiserId?: string;
  mode?: 'keyword' | 'advertiser';
  organizationId?: string;
  platform?: string;
  limit: number;
  /** Advertiser handle, page slug, or platform-native advertiser id. */
  query: string;
}

/**
 * One transparency archive behind one platform. Adapters never persist and
 * never decide tenancy — they translate a query into normalized records, or
 * report exactly why they cannot.
 */
export interface PaidCreativeProviderAdapter {
  fetchCreatives(
    request: PaidCreativeFetchRequest,
  ): Promise<NormalizedPaidCreativeRecord[]>;
  getReadiness(
    organizationId?: string,
  ): PaidCreativeReadiness | Promise<PaidCreativeReadiness>;
  readonly provider: PaidCreativeProvider;
}

export interface PaidCreativeIngestionResult {
  advertiserId: string;
  errorCode?: PaidCreativeIngestionErrorCode;
  /**
   * The watched row's platform as persisted. Deliberately not narrowed to
   * `PaidCreativePlatform`: a row can carry a value this build no longer
   * supports, and the operator needs to see which one it was.
   */
  platform: string;
  recordCount: number;
  /** When the next scan opens, set with `research_scan_limit_reached`. */
  nextScanAt?: string;
  status: 'success' | 'error' | 'unavailable';
}

export interface PaidCreativePlatformReadiness extends PaidCreativeReadiness {
  platform: PaidCreativePlatform;
  provider: PaidCreativeProvider;
}
