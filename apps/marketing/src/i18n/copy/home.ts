import { FAQ_ITEMS_HOME } from '@data/faq.data';
import type { MarketingLocale } from '../locale-codes';
import { getFaqCategories } from './faq';
import type { FaqEntryCopy } from './faq-types';
import { HOME_COPY_DE } from './home.de';
import { HOME_COPY_EN } from './home.en';
import { HOME_COPY_ES } from './home.es';
import { HOME_COPY_FR } from './home.fr';
import type { HomeCopy } from './home-types';

const COPY: Readonly<Record<MarketingLocale, HomeCopy>> = {
  de: HOME_COPY_DE,
  en: HOME_COPY_EN,
  es: HOME_COPY_ES,
  fr: HOME_COPY_FR,
};

/** The words of the home page in one language. */
export function getHomeCopy(locale: MarketingLocale): HomeCopy {
  return COPY[locale];
}

/** The General question that is left out of the home page: who Genfeed is for. */
const WHO_IS_IT_FOR_INDEX = 4;

/**
 * The questions the home page ends on: the General category of /faq without
 * "Who is Genfeed for?", so the two pages can never answer differently.
 */
export function getHomeFaqItems(
  locale: MarketingLocale,
): readonly FaqEntryCopy[] {
  if (locale === 'en') {
    return FAQ_ITEMS_HOME;
  }

  const general = getFaqCategories(locale)[0]?.questions ?? [];
  return general.filter((_, index) => index !== WHO_IS_IT_FOR_INDEX);
}
