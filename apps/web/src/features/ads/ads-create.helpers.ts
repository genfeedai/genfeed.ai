import {
  listMetaDraftAds,
  META_DRAFT_MAX_ADS,
} from '@genfeedai/contracts/constants/meta-draft-ads.constant';
import {
  META_AD_AGE,
  META_AD_MAX_COUNTRIES,
  META_AGE_LOCKED_CATEGORIES,
} from '@genfeedai/contracts/constants/meta-special-ad-category.constant';
import type { MetaDraftDefaults } from '@genfeedai/contracts/interfaces';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';
import type {
  AdDraft,
  AdDraftErrors,
  ReviewedAdDraft,
} from '@/features/ads/props/ads-create.props';

/** The longest texts the API takes. */
export const AD_DRAFT_LIMITS = {
  bodies: 5000,
  headlines: 255,
  linkUrl: 2048,
  name: 200,
} as const;

export function toAdDraft({
  country,
  minDailyBudget,
}: MetaDraftDefaults): AdDraft {
  return {
    ageMax: META_AD_AGE.MAX,
    ageMin: META_AD_AGE.ADULT,
    bodies: [''],
    category: '',
    countries: country ? [country] : [],
    dailyBudget: minDailyBudget === undefined ? '' : String(minDailyBudget),
    headlines: [''],
    linkUrl: '',
    media: [],
    name: '',
  };
}

export function hasLockedAges(category: AdDraft['category']): boolean {
  return category !== '' && META_AGE_LOCKED_CATEGORIES.includes(category);
}

/** A change to the draft; a category with fixed ages also sets the ages. */
export function patchAdDraft(draft: AdDraft, patch: Partial<AdDraft>): AdDraft {
  const next = { ...draft, ...patch };
  return hasLockedAges(next.category)
    ? { ...next, ageMax: META_AD_AGE.MAX, ageMin: META_AD_AGE.ADULT }
    : next;
}

function isWebLink(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { hostname, password, protocol, username } = new URL(value);
  return (
    protocol === 'https:' && hostname.includes('.') && !username && !password
  );
}

/** What is wrong with one of several headlines or texts. */
export function checkAdText(
  field: 'bodies' | 'headlines',
  values: string[],
  index: number,
): 'body' | 'duplicate' | 'headline' | undefined {
  const value = values[index].trim();
  if (!value) return field === 'bodies' ? 'body' : 'headline';
  return values.findIndex((other) => other.trim() === value) < index
    ? 'duplicate'
    : undefined;
}

function checkAdTexts(
  field: 'bodies' | 'headlines',
  values: string[],
): ReturnType<typeof checkAdText> {
  return values
    .map((_, index) => checkAdText(field, values, index))
    .find(Boolean);
}

export function countDraftAds({
  bodies,
  headlines,
  media,
}: Pick<AdDraft, 'bodies' | 'headlines' | 'media'>): number {
  return media.length * headlines.length * bodies.length;
}

/** Every ad this draft makes, as Meta gets it. */
export function listDraftAds({ bodies, headlines, media, name }: AdDraft) {
  return listMetaDraftAds(
    name.trim(),
    media,
    headlines.map((headline) => headline.trim()),
    bodies.map((body) => body.trim()),
  );
}

export function checkAdDraft(
  draft: AdDraft,
  { minDailyBudget }: Pick<MetaDraftDefaults, 'minDailyBudget'>,
): AdDraftErrors {
  const budget = Number(draft.dailyBudget);
  const headlines = checkAdTexts('headlines', draft.headlines);
  const bodies = checkAdTexts('bodies', draft.bodies);
  return {
    ...(countDraftAds(draft) > META_DRAFT_MAX_ADS && { total: 'tooMany' }),
    ...(draft.media.length === 0 && { media: 'media' }),
    ...(!draft.name.trim() && { name: 'name' }),
    ...(headlines && { headlines }),
    ...(bodies && { bodies }),
    ...(!isWebLink(draft.linkUrl.trim()) && { linkUrl: 'linkUrl' }),
    ...(!draft.category && { category: 'category' }),
    ...(!(budget > 0 && Number.isFinite(budget))
      ? { dailyBudget: 'budget' }
      : minDailyBudget !== undefined &&
        budget < minDailyBudget && { dailyBudget: 'budgetMinimum' }),
    ...((draft.countries.length === 0 ||
      draft.countries.length > META_AD_MAX_COUNTRIES) && {
      countries: 'countries',
    }),
    ...(draft.ageMin > draft.ageMax && { ageMax: 'ages' }),
  };
}

export function toReviewedAdDraft(
  draft: AdDraft,
  { adAccountId, credentialId }: AdsAccountScope,
): ReviewedAdDraft {
  const [headline, ...extraHeadlines] = draft.headlines.map((text) =>
    text.trim(),
  );
  const [body, ...extraBodies] = draft.bodies.map((text) => text.trim());
  return {
    adAccountId,
    assetIds: draft.media.map(({ id }) => id),
    body,
    credentialId,
    delivery: {
      ageMax: draft.ageMax,
      ageMin: draft.ageMin,
      countries: draft.countries,
      dailyBudget: Math.round(Number(draft.dailyBudget) * 100) / 100,
    },
    ...(extraBodies.length > 0 && { extraBodies }),
    ...(extraHeadlines.length > 0 && { extraHeadlines }),
    headline,
    linkUrl: draft.linkUrl.trim(),
    name: draft.name.trim(),
    specialAdCategories: draft.category ? [draft.category] : [],
  };
}

/** `18–65+`: Meta's highest age stands for that age and over. */
export function formatAdAge(age: number): string {
  return age === META_AD_AGE.MAX ? `${age}+` : String(age);
}
