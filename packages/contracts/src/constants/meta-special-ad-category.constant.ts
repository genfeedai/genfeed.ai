/**
 * What a person can declare about a Meta campaign. `NONE` stands alone.
 * Source: https://developers.facebook.com/docs/marketing-api/audiences/special-ad-category/
 */
export const META_SPECIAL_AD_CATEGORIES = [
  'NONE',
  'EMPLOYMENT',
  'FINANCIAL_PRODUCTS_SERVICES',
  'HOUSING',
  'ISSUES_ELECTIONS_POLITICS',
] as const;

export type MetaSpecialAdCategory = (typeof META_SPECIAL_AD_CATEGORIES)[number];

/**
 * Meta fixes the age range of these ads at 18 to 65+.
 * Source: https://developers.facebook.com/docs/marketing-api/audiences/special-ad-category/
 */
export const META_AGE_LOCKED_CATEGORIES: readonly MetaSpecialAdCategory[] = [
  'EMPLOYMENT',
  'FINANCIAL_PRODUCTS_SERVICES',
  'HOUSING',
];

/** Meta's age limits. Its highest age stands for that age and over. */
export const META_AD_AGE = { ADULT: 18, MAX: 65, MIN: 13 } as const;

/** The most countries one new Meta ad set can be shown in. */
export const META_AD_MAX_COUNTRIES = 25;

export const META_SPECIAL_AD_CATEGORY_LABELS: Record<
  MetaSpecialAdCategory,
  string
> = {
  EMPLOYMENT: 'Employment',
  FINANCIAL_PRODUCTS_SERVICES: 'Financial products and services',
  HOUSING: 'Housing',
  ISSUES_ELECTIONS_POLITICS: 'Social issues, elections or politics',
  NONE: 'None',
};
