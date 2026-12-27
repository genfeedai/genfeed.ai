import type {
  AdsPlatform,
  UnifiedAdAccount,
  UnifiedEntityResults,
  UnifiedInsights,
} from '@genfeedai/contracts/interfaces';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';
import type { AdsEntityRow } from '@/features/ads/props/ads-manager.props';

interface AdsPeriod {
  /** First and last UTC day, YYYY-MM-DD. */
  since: string;
  until: string;
}

export interface AdsOverviewPeriods {
  current: AdsPeriod;
  previous: AdsPeriod;
}

export interface AdsOverviewAccount {
  account: UnifiedAdAccount;
  key: string;
  scope: AdsAccountScope;
}

export interface AdsOverviewAccounts {
  accounts: AdsOverviewAccount[];
  /** Platforms with a login whose accounts could not be read. */
  failedPlatforms: AdsPlatform[];
}

/** What one account returned. An absent part could not be read. */
export interface AdsOverviewReport {
  current?: UnifiedEntityResults[];
  /** Also absent where the platform doesn't report by day. */
  daily?: UnifiedInsights[];
  key: string;
  previous?: UnifiedEntityResults[];
}

export interface AdsOverviewAd {
  entry: AdsOverviewAccount;
  row: AdsEntityRow;
}

export interface AdsOverviewAds {
  failedKeys: string[];
  strongest: AdsOverviewAd[];
  weakest: AdsOverviewAd[];
}

export interface AdsOverviewChartsProps {
  currency: string;
  entries: { daily: UnifiedInsights[]; platform: AdsPlatform }[];
  period: AdsPeriod;
}

export interface AdsOverviewAccountsTableProps {
  accounts: AdsOverviewAccount[];
  range: string;
  reports: AdsOverviewReport[];
}

export interface AdsOverviewHighlightsProps {
  ads: AdsOverviewAds;
  range: string;
}
