import type {
  AdsEntityResultsParams,
  AdsPlatform,
  ICredential,
  UnifiedAd,
  UnifiedAdAccount,
  UnifiedInsights,
  UpdateAdSetInput,
} from '@genfeedai/contracts/interfaces';
import type { ScopedQueryResult } from '@hooks/data/use-scoped-query/use-scoped-query';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';
import type { ReactNode } from 'react';

export type AdsEntityLevel = AdsEntityResultsParams['level'];

/** A campaign, ad set or ad as one table row. */
export interface AdsEntityRow {
  id: string;
  name: string;
  status: string;
  dailyBudget?: number;
  lifetimeBudget?: number;
  startDate?: string;
  endDate?: string;
  objective?: string;
  optimizationGoal?: string;
  creative?: UnifiedAd['creative'];
  /** Absent when the item had no delivery in the chosen dates. */
  insights?: UnifiedInsights;
}

/** The results ads can be ranked by. */
export type AdsCreativeSort =
  | 'spend'
  | 'roas'
  | 'conversions'
  | 'ctr'
  | 'clicks';

export interface AdsResultTotals {
  spend: number;
  impressions: number;
  clicks: number;
  ctr?: number;
  conversions?: number;
  roas?: number;
}

/** The part of the page that lives in the URL. */
export interface AdsManagerLocation {
  credential?: string;
  account?: string;
  /** The accounts Overview adds up, as `platform:id`, comma-separated. */
  accounts?: string;
  campaign?: string;
  adset?: string;
  currency?: string;
  page?: string;
  range?: string;
  sort?: string;
  status?: string;
}

interface AdsBreadcrumbEntry {
  label: string;
  /** Absent on the level being shown. */
  href?: string;
}

export interface AdsBreadcrumbProps {
  entries: AdsBreadcrumbEntry[];
}

export interface AdsEntityTableProps {
  account: UnifiedAdAccount;
  hasListError: boolean;
  isFiltered: boolean;
  isListLoading: boolean;
  isResultsLoading: boolean;
  level: AdsEntityLevel;
  onRetry: () => void;
  getDrillDownHref: (row: AdsEntityRow) => string | undefined;
  rows: AdsEntityRow[];
  /** Present when this person may change ads through this login. */
  writeScope?: AdsAccountScope;
}

export interface AdsEntitySummaryProps {
  account: UnifiedAdAccount;
  drillDownHref?: string;
  level: AdsEntityLevel;
  row: AdsEntityRow;
  writeScope?: AdsAccountScope;
}

export interface AdsEntityActionsProps {
  account: UnifiedAdAccount;
  level: AdsEntityLevel;
  row: AdsEntityRow;
  scope: AdsAccountScope;
}

export interface AdsEntityEditDialogProps {
  account: UnifiedAdAccount;
  level: AdsEntityLevel;
  onClose: () => void;
  /** Rejects when the ad platform refused the change. */
  onSave: (changes: UpdateAdSetInput) => Promise<void>;
  row: AdsEntityRow;
}

/** The budget an item already has. Meta allows one kind, on one level. */
export interface AdsEditableBudget {
  amount: number;
  field: 'dailyBudget' | 'lifetimeBudget';
}

/** The edit form as typed. */
export interface AdsEntityDraft {
  budget: string;
  endTime: string;
  name: string;
}

export interface AdsDraftReview {
  changes: UpdateAdSetInput;
  errors: Partial<
    Record<keyof AdsEntityDraft, 'budget' | 'endMissing' | 'endPast' | 'name'>
  >;
}

export interface AdsBudgetProps {
  currency: string;
  level: AdsEntityLevel;
  row: AdsEntityRow;
}

export interface AdsResultTotalsProps {
  currency: string;
  isLoading: boolean;
  /** The same rows a period earlier, to compare to. */
  previousRows?: Pick<AdsEntityRow, 'insights'>[];
  rows: Pick<AdsEntityRow, 'insights'>[];
}

export interface AdsEntityNameProps {
  /** Shown muted under the name. */
  detail?: string;
  row: Pick<AdsEntityRow, 'creative' | 'name'>;
}

/** The brand's connected ad logins, of every ad platform. */
export interface AdsLogins {
  areLoginsReady: boolean;
  /** The logins below, and the ones that must be connected again. */
  connections: ICredential[];
  hasCredentialsError: boolean;
  logins: ICredential[];
  refreshBrands: () => Promise<unknown>;
}

export interface AdsConnectionCardProps {
  credential: ICredential;
}

export interface AdsReconnectButtonProps {
  credential: ICredential;
  label: string;
}

export interface AdsLoginGateProps {
  children: ReactNode;
  logins: AdsLogins;
  /** The one platform the page works with; absent when it takes any. */
  only?: AdsPlatform;
}

/** The brand's ad logins, and the ad account an ads page is about. */
export interface AdsAccountSelection extends AdsLogins {
  account?: UnifiedAdAccount;
  accounts: ScopedQueryResult<UnifiedAdAccount[]>;
  login?: ICredential;
  /** The one platform the page works with; absent when it takes any. */
  only?: AdsPlatform;
  platform?: AdsPlatform;
  scope?: AdsAccountScope;
}

export interface AdsAccountGateProps {
  children: ReactNode;
  selection: AdsAccountSelection;
}

export interface AdsCreativesGridProps {
  account: UnifiedAdAccount;
  isLoadingPreviews: boolean;
  /** Absent where Genfeed cannot remake an ad of this platform. */
  onRemix?: (row: AdsEntityRow) => void;
  rows: AdsEntityRow[];
  sort: AdsCreativeSort;
}

export interface AdsConnectionNoticeProps {
  credential: ICredential;
  kind: 'permission' | 'editNotice' | 'editPermission';
}

export interface UseAdsManagerDataOptions {
  campaignId?: string;
  adSetId?: string;
  datePreset: string;
  level: AdsEntityLevel;
  scope?: AdsAccountScope;
}

export interface UseAdsCreativesOptions {
  datePreset: string;
  /** 1-based. A page past the end shows the last one. */
  page: number;
  scope?: AdsAccountScope;
  sort: AdsCreativeSort;
}
