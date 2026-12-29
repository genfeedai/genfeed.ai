import {
  listMetaDraftAds,
  META_DRAFT_MAX_ADS,
  type MetaDraftGoal,
} from '@genfeedai/contracts/constants/meta-draft-ads.constant';
import {
  META_AD_AGE,
  META_AD_MAX_COUNTRIES,
  META_AGE_LOCKED_CATEGORIES,
} from '@genfeedai/contracts/constants/meta-special-ad-category.constant';
import type {
  MetaAdPixel,
  MetaDraftDefaults,
} from '@genfeedai/contracts/interfaces';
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
    goal: '',
    headlines: [''],
    linkUrl: '',
    media: [],
    name: '',
    pixelId: '',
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

/** The pixel of a sales ad: the chosen one, else the only one there is. */
export function getDraftPixel(
  { goal, pixelId }: Pick<AdDraft, 'goal' | 'pixelId'>,
  pixels: MetaAdPixel[] = [],
): MetaAdPixel | undefined {
  if (goal !== 'SALES') return undefined;
  return pixels.length === 1
    ? pixels[0]
    : pixels.find(({ id }) => id === pixelId);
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
  {
    minDailyBudget,
    pixels,
  }: Pick<MetaDraftDefaults, 'minDailyBudget' | 'pixels'>,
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
    ...(!draft.goal && { goal: 'goal' }),
    ...(draft.goal === 'SALES' &&
      !getDraftPixel(draft, pixels) && { pixelId: 'pixel' }),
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
  draft: AdDraft & { goal: MetaDraftGoal },
  { adAccountId, credentialId }: AdsAccountScope,
  pixels?: MetaAdPixel[],
): ReviewedAdDraft {
  const pixel = getDraftPixel(draft, pixels);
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
    goal: draft.goal,
    headline,
    linkUrl: draft.linkUrl.trim(),
    name: draft.name.trim(),
    ...(pixel && { pixelId: pixel.id }),
    specialAdCategories: draft.category ? [draft.category] : [],
  };
}

/** `18–65+`: Meta's highest age stands for that age and over. */
export function formatAdAge(age: number): string {
  return age === META_AD_AGE.MAX ? `${age}+` : String(age);
}
