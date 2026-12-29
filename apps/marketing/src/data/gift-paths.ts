import type { EventSlug, FilmRecipient } from '@genfeedai/contracts/constants';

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
] as const satisfies readonly EventSlug[];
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

/** The languages the order flow is written in. */
const ORDER_LANGUAGES = ['en', 'de', 'fr', 'es'] as const;

/** The order flow of a gift page, or undefined in a language it is not written in. */
export function giftOrder(language: string, occasion: string) {
  const locale = ORDER_LANGUAGES.find((key) => key === language);
  const slug = GIFT_ROUTES.find((key) => key === occasion);
  return locale && slug ? { locale, slug } : undefined;
}
export type GiftOrder = NonNullable<ReturnType<typeof giftOrder>> & {
  /** Set on a recipient's page, so the questionnaire does not ask again. */
  recipient?: FilmRecipient;
};
