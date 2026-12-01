import { LOCALIZED_MARKETING_LOCALE_PATTERN } from './locale-codes';

/**
 * Translations live at `genfeed.ai/<language>/...`. A route folder named after
 * a language would collide with the `[slug]` product pages, so the pages sit in
 * `app/locales/[locale]` and these rewrites serve them under the language, the
 * way creator profiles are served under `@handle`.
 */
export const LOCALE_ROUTE_PREFIX = '/locales';

const LOCALE_SEGMENT = `:locale(${LOCALIZED_MARKETING_LOCALE_PATTERN})`;

export const LOCALE_REWRITES = [
  {
    destination: `${LOCALE_ROUTE_PREFIX}/:locale`,
    source: `/${LOCALE_SEGMENT}`,
  },
  {
    destination: `${LOCALE_ROUTE_PREFIX}/:locale/:path*`,
    source: `/${LOCALE_SEGMENT}/:path*`,
  },
];

/**
 * The internal folder is not an address: a request for it goes to the public
 * URL, so one page never answers at two URLs.
 */
export const LOCALE_REDIRECTS = [
  {
    destination: '/:locale',
    permanent: true,
    source: `${LOCALE_ROUTE_PREFIX}/${LOCALE_SEGMENT}`,
  },
  {
    destination: '/:locale/:path*',
    permanent: true,
    source: `${LOCALE_ROUTE_PREFIX}/${LOCALE_SEGMENT}/:path*`,
  },
];
