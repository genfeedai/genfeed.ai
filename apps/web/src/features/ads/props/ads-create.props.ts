import type { MetaSpecialAdCategory } from '@genfeedai/contracts/constants/meta-special-ad-category.constant';
import type {
  IIngredient,
  MetaDraftDefaults,
  MetaLibraryDraftInput,
  MetaLibraryDraftResult,
  UnifiedAdAccount,
} from '@genfeedai/contracts/interfaces';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';

/** A new ad as typed, before it is checked. */
export interface AdDraft {
  media: IIngredient[];
  name: string;
  headline: string;
  body: string;
  linkUrl: string;
  /** Empty until a person states it; it is never assumed. */
  category: MetaSpecialAdCategory | '';
  dailyBudget: string;
  countries: string[];
  ageMin: number;
  ageMax: number;
}

export type AdDraftErrorKey =
  | 'ages'
  | 'body'
  | 'budget'
  | 'budgetMinimum'
  | 'category'
  | 'countries'
  | 'headline'
  | 'linkUrl'
  | 'media'
  | 'name';

export type AdDraftErrors = Partial<Record<keyof AdDraft, AdDraftErrorKey>>;

/** The reviewed ad, without the id that names one attempt to create it. */
export type ReviewedAdDraft = Omit<MetaLibraryDraftInput, 'requestId'>;

export interface AdsCreateFormProps {
  account: UnifiedAdAccount;
  defaults: MetaDraftDefaults;
  onStartOver: () => void;
  scope: AdsAccountScope;
}

export interface AdsDraftFieldsProps {
  currency: string;
  draft: AdDraft;
  errors: AdDraftErrors;
  minDailyBudget?: number;
  onChange: (patch: Partial<AdDraft>) => void;
}

export interface AdsCountryPickerProps {
  id: string;
  onChange: (countries: string[]) => void;
  value: string[];
}

export interface AdsCreateReviewProps {
  accountName: string;
  currency: string;
  draft: AdDraft;
  isCreating: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

/**
 * How an attempt ended. `unknown`: no answer came back, so the ads may exist.
 * `refused`: nothing was created and the form can be corrected.
 */
export type AdsCreateOutcome =
  | { status: 'answered'; result: MetaLibraryDraftResult }
  | { status: 'refused'; message?: string }
  | { status: 'unknown' };

export interface AdsCreateResultProps {
  isRetrying: boolean;
  onRetry: () => void;
  onStartOver: () => void;
  outcome: Exclude<AdsCreateOutcome, { status: 'refused' }>;
  scope: AdsAccountScope;
}
