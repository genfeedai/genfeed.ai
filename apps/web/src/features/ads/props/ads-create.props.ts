import type { MetaDraftGoal } from '@genfeedai/contracts/constants/meta-draft-ads.constant';
import type { MetaSpecialAdCategory } from '@genfeedai/contracts/constants/meta-special-ad-category.constant';
import type {
  IIngredient,
  MetaAdPixel,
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
  /** At least one of each. Every combination with the media is one ad. */
  headlines: string[];
  bodies: string[];
  linkUrl: string;
  /** Empty until a person states it; it is never assumed. */
  category: MetaSpecialAdCategory | '';
  /** Empty until a person states it, for the same reason. */
  goal: MetaDraftGoal | '';
  /** The chosen pixel; empty while nobody had to choose. */
  pixelId: string;
  dailyBudget: string;
  countries: string[];
  ageMin: number;
  ageMax: number;
}

type AdDraftErrorKey =
  | 'ages'
  | 'body'
  | 'budget'
  | 'budgetMinimum'
  | 'category'
  | 'countries'
  | 'duplicate'
  | 'goal'
  | 'headline'
  | 'linkUrl'
  | 'media'
  | 'name'
  | 'pixel'
  | 'tooMany';

export type AdDraftErrors = Partial<
  Record<keyof AdDraft | 'total', AdDraftErrorKey>
>;

/** The reviewed ad, without the id that names one attempt to create it. */
export type ReviewedAdDraft = Omit<MetaLibraryDraftInput, 'requestId'>;

export interface AdsCreateFormProps {
  account: UnifiedAdAccount;
  defaults: MetaDraftDefaults;
  isReloading: boolean;
  /** Asks Meta again for what the ad account allows. */
  onReload: () => void;
  onStartOver: () => void;
  scope: AdsAccountScope;
}

export interface AdsAccountChoiceProps {
  accounts: UnifiedAdAccount[];
  onChoose: (accountId: string) => void;
}

export interface AdsDraftGoalFieldsProps
  extends Pick<AdsDraftFieldsProps, 'draft' | 'errors' | 'onChange'>,
    Pick<AdsCreateFormProps, 'isReloading' | 'onReload'>,
    Pick<MetaDraftDefaults, 'pixels'> {}

export interface AdsDraftFieldsProps {
  accountName: string;
  hasSubmitted: boolean;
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

export interface AdsDraftTextListProps {
  field: 'bodies' | 'headlines';
  hasSubmitted: boolean;
  onChange: (values: string[]) => void;
  values: string[];
}

export interface AdsCreateReviewProps {
  accountName: string;
  currency: string;
  draft: AdDraft;
  /** The pixel a sales ad aims with. */
  pixel?: MetaAdPixel;
  /** How many of the ads exist by now. */
  createdCount: number;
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
  /** How many ads were asked for. */
  total: number;
}
