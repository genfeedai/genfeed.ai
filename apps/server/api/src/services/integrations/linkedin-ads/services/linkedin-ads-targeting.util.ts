import type { LinkedInAdsLocale } from '@api/services/integrations/linkedin-ads/interfaces/linkedin-ads.interface';
import { isObjectLike } from '@genfeedai/utils/data/extract.util';
import { BadRequestException } from '@nestjs/common';

const LOCALE_FACET = 'urn:li:adTargetingFacet:interfaceLocales';
const LOCALE_URN = /^urn:li:locale:([a-z]{2,3})_([A-Z]{2})$/;

/**
 * The one language a campaign targets. LinkedIn wants it as a field of its own
 * beside the criteria, and picking one for the person would change who sees the
 * ad, so criteria without exactly one are refused.
 */
export function readLinkedInAdsTargetingLocale(
  targeting: Record<string, unknown>,
): LinkedInAdsLocale {
  const include = isObjectLike(targeting.include) ? targeting.include : {};
  const clauses: unknown[] = Array.isArray(include.and) ? include.and : [];
  const locales = clauses.flatMap((clause): unknown[] => {
    const facets = isObjectLike(clause) ? clause.or : undefined;
    const values = isObjectLike(facets) ? facets[LOCALE_FACET] : undefined;
    return Array.isArray(values) ? values : [];
  });
  const [locale] = locales;
  const match = typeof locale === 'string' ? LOCALE_URN.exec(locale) : null;
  const [, language, country] = match ?? [];

  if (locales.length !== 1 || !language || !country) {
    throw new BadRequestException({
      detail: `LinkedIn targeting must be LinkedIn targeting criteria that include exactly one ${LOCALE_FACET} value, such as urn:li:locale:en_US.`,
      title: 'Invalid LinkedIn Ads targeting',
    });
  }
  return { country, language };
}
