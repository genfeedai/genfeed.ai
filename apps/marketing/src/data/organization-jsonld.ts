import { cdnAsset } from '@helpers/media/cdn/cdn.helper';

/**
 * Genfeed as the publisher, provider or brand of a page's structured data.
 * Search tools expect an Organization to carry its url and logo wherever it
 * appears, so every page points at this one object instead of spelling the
 * name out again.
 */
export function buildGenfeedOrganizationJsonLd() {
  return {
    '@type': 'Organization',
    logo: cdnAsset('/assets/branding/logo.jpg'),
    name: 'Genfeed',
    url: 'https://genfeed.ai',
  } as const;
}
