import type { MarketingLocale } from '../locale-codes';
import { FEATURES_COPY_DE } from './features.de';
import { FEATURES_COPY_EN } from './features.en';
import { FEATURES_COPY_ES } from './features.es';
import { FEATURES_COPY_FR } from './features.fr';
import type { FeaturesCopy } from './features-types';

const COPY: Readonly<Record<MarketingLocale, FeaturesCopy>> = {
  de: FEATURES_COPY_DE,
  en: FEATURES_COPY_EN,
  es: FEATURES_COPY_ES,
  fr: FEATURES_COPY_FR,
};

/** The words of the features page in one language. */
export function getFeaturesCopy(locale: MarketingLocale): FeaturesCopy {
  return COPY[locale];
}
