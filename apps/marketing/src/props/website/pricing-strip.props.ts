import type { MarketingLocale } from '@website-src/i18n/locale-codes';

export interface PricingStripProps {
  /** Use dark text for light-background CTAs (e.g. creators page accent card) */
  inverted?: boolean;
  className?: string;
  /** The language of the page the strip sits on; English when absent. */
  locale?: MarketingLocale;
}
