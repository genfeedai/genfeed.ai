import type {
  AdsEntityResultsParams,
  ICredential,
  UnifiedAd,
  UnifiedAdAccount,
  UnifiedInsights,
  UpdateAdSetInput,
} from '@genfeedai/contracts/interfaces';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';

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
  campaign?: string;
  adset?: string;
  range?: string;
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
  rows: AdsEntityRow[];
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
