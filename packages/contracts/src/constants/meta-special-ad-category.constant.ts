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
