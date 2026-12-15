import type { EventSlug } from '@genfeedai/contracts/constants';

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

type OrderableGift = Extract<EventSlug, (typeof GIFT_ROUTES)[number]>;
/**
 * Events a visitor can order. Prices and order buttons show for these only, so
 * an event joins the list together with its film in the order API.
 */
export const ORDERABLE_GIFTS = [
  'valentines-day',
] as const satisfies readonly OrderableGift[];
/** The languages the order flow is written in. */
const ORDER_LANGUAGES = ['en', 'de', 'fr', 'es'] as const;

/** The order flow of a gift page, or undefined when it has none. */
export function giftOrder(
  language: string,
  occasion: string,
  orderable: readonly OrderableGift[] = ORDERABLE_GIFTS,
) {
  const locale = ORDER_LANGUAGES.find((key) => key === language);
  const slug = orderable.find((key) => key === occasion);
  return locale && slug ? { locale, slug } : undefined;
}
export type GiftOrder = NonNullable<ReturnType<typeof giftOrder>>;
