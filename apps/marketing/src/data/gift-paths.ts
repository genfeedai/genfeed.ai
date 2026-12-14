// Explicit route ownership prevents content from shadowing an existing page.
export const GIFT_ROUTES = [
  'valentines-day',
  'birthday',
  'anniversary',
  'wedding',
  'new-baby',
  'pet-memorial',
  'retirement',
  'mothers-day',
  'fathers-day',
  'easter',
  'hanukkah',
  'diwali',
  'eid-al-fitr',
  'eid-al-adha',
  'thanksgiving-ca',
  'thanksgiving',
] as const;
export const GIFT_LANGUAGES = [
  'en',
  'fr',
  'de',
  'es',
  'he',
  'hi',
  'ta',
  'ar',
] as const;
export type GiftLocale = (typeof GIFT_LANGUAGES)[number];
export function giftPath(locale: GiftLocale, slug: string, recipient?: string) {
  return `${locale === 'en' ? '' : `/${locale}`}/${slug}${recipient ? `/${recipient}` : ''}`;
}
