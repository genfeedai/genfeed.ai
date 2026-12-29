import type { MetaDraftGoal } from '../../constants/meta-draft-ads.constant';
import type { MetaSpecialAdCategory } from '../../constants/meta-special-ad-category.constant';

/** What a new Meta ad set spends a day, and who can see it. */
export interface MetaDraftDelivery {
  /** In the ad account's currency. */
  dailyBudget: number;
  /** Two-letter country codes. */
  countries: string[];
  ageMin: number;
  /** 65 stands for 65 and over. */
  ageMax: number;
}

/** A tracking pixel that an ad account can use. */
export interface MetaAdPixel {
  id: string;
  name: string;
  /** When Meta last got any event from it, if Meta says so. */
  lastEventAt?: string;
}

/** What the ad account itself says, to start a new ad from. */
export interface MetaDraftDefaults {
  country?: string;
  currency: string;
  /** The least Meta accepts, in the ad account's currency. */
  minDailyBudget?: number;
  /** Left out when Meta did not answer, which is not the same as none. */
  pixels?: MetaAdPixel[];
}

/**
 * A new paused Meta campaign with one ad for each Library asset, or for each
 * combination of asset, headline and text.
 */
export interface MetaLibraryDraftInput {
  /** The same id again resumes this draft instead of creating a second one. */
  requestId: string;
  credentialId: string;
  adAccountId: string;
  specialAdCategories: MetaSpecialAdCategory[];
  goal: MetaDraftGoal;
  /** The pixel whose purchases a `SALES` draft aims for; no other goal has one. */
  pixelId?: string;
  assetIds: string[];
  name: string;
  headline: string;
  /** More headlines, each combined with every asset and text. */
  extraHeadlines?: string[];
  body: string;
  /** More texts, each combined with every asset and headline. */
  extraBodies?: string[];
  linkUrl: string;
  /** Left out: the account's own country and Meta's lowest budget. */
  delivery?: MetaDraftDelivery;
}

export interface MetaLibraryDraftResult {
  /** `review_required`: Meta gave no clear answer, so nothing is retried. */
  outcome: 'complete' | 'partial' | 'review_required';
  /** Where it stopped. `time_limit`: nothing failed, there is only more to do. */
  step?: string;
  requestId: string;
  campaignId?: string;
  adSetId?: string;
  adIds: string[];
  adsManagerUrl: string;
}
