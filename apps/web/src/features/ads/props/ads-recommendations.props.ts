import type {
  UnifiedAdAccount,
  UnifiedInsights,
} from '@genfeedai/contracts/interfaces';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';
import type {
  AdsEntityLevel,
  AdsEntityRow,
} from '@/features/ads/props/ads-manager.props';

interface AdsRecommendationBase {
  /** What the ad set or campaign this item is in is called. */
  parentName?: string;
  /** Present on every recommendation: without results there is no advice. */
  row: AdsEntityRow & { insights: UnifiedInsights };
}

/** An ad to stop, for its return or for its click rate. */
export interface AdsPauseRecommendation extends AdsRecommendationBase {
  /** The click rate of all ads in the account, when that is the reason. */
  accountCtr?: number;
  kind: 'pause';
  level: 'ad';
}

/** A daily budget to raise or lower, on the item that holds it. */
export interface AdsBudgetRecommendation extends AdsRecommendationBase {
  from: number;
  kind: 'lower' | 'raise';
  level: Exclude<AdsEntityLevel, 'ad'>;
  to: number;
}

export type AdsRecommendation =
  | AdsBudgetRecommendation
  | AdsPauseRecommendation;

export interface AdsRecommendationsTableProps {
  account: UnifiedAdAccount;
  recommendations: AdsRecommendation[];
  /** Present when this person may change ads through this login. */
  writeScope?: AdsAccountScope;
}

export interface AdsRecommendationActionProps {
  account: UnifiedAdAccount;
  label: string;
  recommendation: AdsRecommendation;
  scope: AdsAccountScope;
}
