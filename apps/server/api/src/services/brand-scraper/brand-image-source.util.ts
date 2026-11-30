import type * as cheerio from 'cheerio';

const WIDTH_PLACEHOLDER_PATTERN = /\{width\}/g;
const QUERY_OR_HASH_PATTERN = /[?#]/;
const LOGO_KEYWORD_PATTERN = /logo/iu;

function selectedDomNodes(api: cheerio.CheerioAPI, selector: string) {
  return api(selector).toArray();
}

export type ParsedDomNode = ReturnType<typeof selectedDomNodes>[number];

const LAZY_IMAGE_ATTRIBUTES = [
  'src',
  'data-src',
  'data-original',
  'data-lazy-src',
];

/**
 * The real image URL of an `<img>`. Lazy-loading themes keep an inline
 * `data:` placeholder in `src` and the actual file in `data-src` (Shopify
 * themes also leave a `{width}` template in it), so a placeholder must not
 * hide the lazy attributes.
 */
export function readImageSource(
  $: cheerio.CheerioAPI,
  node: ParsedDomNode,
): { isSrcSet: boolean; value: string } | undefined {
  const element = $(node);
  for (const attribute of LAZY_IMAGE_ATTRIBUTES) {
    const value = element.attr(attribute)?.trim();
    if (value && !value.startsWith('data:')) {
      return {
        isSrcSet: false,
        value: value.replace(WIDTH_PLACEHOLDER_PATTERN, '1024'),
      };
    }
  }
  for (const attribute of ['srcset', 'data-srcset']) {
    const value = element.attr(attribute)?.trim();
    if (value && !value.startsWith('data:')) {
      return { isSrcSet: true, value };
    }
  }
  return undefined;
}

/**
 * A brand mark is the logo, never a reference photo of what it sells: judged
 * by its class, id, or file name (Shopify's lazy logo image carries no class).
 */
export function isLogoImage(
  $: cheerio.CheerioAPI,
  node: ParsedDomNode,
): boolean {
  const element = $(node);
  const fileName =
    readImageSource($, node)?.value.split(QUERY_OR_HASH_PATTERN)[0] ?? '';
  return LOGO_KEYWORD_PATTERN.test(
    [
      element.attr('class'),
      element.attr('id'),
      fileName.slice(fileName.lastIndexOf('/') + 1),
    ]
      .filter(Boolean)
      .join(' '),
  );
}

/**
 * Shopify storefronts render product grids client-side, so the HTML holds no
 * product photos; the scraper reads them from the public product feed.
 */
export function isShopifyStorefront($: cheerio.CheerioAPI): boolean {
  return (
    $(
      '[href*="cdn.shopify.com"], [src*="cdn.shopify.com"], [href*="/cdn/shop/"], [src*="/cdn/shop/"], meta[name="shopify-checkout-api-token"], meta[name="shopify-digital-wallet"]',
    ).length > 0
  );
}

/**
 * Storefronts often declare `http://` assets for an https page and rely on a
 * redirect, which the files service refuses to follow. Only an absolute URL on
 * the page's own host is rewritten; relative values stay verbatim.
 */
export function upgradeSameHostHttp(url: string, base: string): string {
  try {
    const target = new URL(url);
    const page = new URL(base);
    if (
      target.protocol === 'http:' &&
      page.protocol === 'https:' &&
      target.hostname === page.hostname
    ) {
      target.protocol = 'https:';
      return target.href;
    }
  } catch {
    // Relative or malformed values are returned unchanged.
  }
  return url;
}

// A logo is small and named for what it is. A hero poster or product shot in
// the page header is neither, and a `next/image` URL hides the file name in
// its `url` parameter.
const NON_LOGO_FILE_PATTERN =
  /(?:hero|poster|banner|screenshot|cover|background|backdrop|preview|og-?image|product|thumbnail)/iu;
const MAX_LOGO_DECLARED_DIMENSION = 600;
const STYLE_WIDTH_PATTERN = /(?:^|;)\s*width\s*:\s*(\d+)px/i;
const STYLE_HEIGHT_PATTERN = /(?:^|;)\s*height\s*:\s*(\d+)px/i;
const MAX_LOGO_REQUESTED_WIDTH = 1000;

/**
 * Whether an image picked only for sitting in a header is plausibly the
 * brand mark: small, and not a poster, product shot or banner. Unwraps a
 * `next/image` style URL, whose real file name is in its `url` parameter.
 */
export function looksLikeLogoImage(
  $: cheerio.CheerioAPI,
  node: ParsedDomNode,
  url: string,
): boolean {
  const element = $(node);
  const style = element.attr('style') ?? '';
  const declaredSizes = [
    element.attr('width') ?? style.match(STYLE_WIDTH_PATTERN)?.[1],
    element.attr('height') ?? style.match(STYLE_HEIGHT_PATTERN)?.[1],
  ];
  for (const size of declaredSizes) {
    if (Number.parseInt(size ?? '', 10) > MAX_LOGO_DECLARED_DIMENSION)
      return false;
  }
  try {
    const parsed = new URL(url);
    const requestedWidth = Number.parseInt(
      parsed.searchParams.get('w') ?? '',
      10,
    );
    if (requestedWidth > MAX_LOGO_REQUESTED_WIDTH) return false;
    const target = parsed.searchParams.get('url') ?? parsed.pathname;
    const fileName = target.slice(target.lastIndexOf('/') + 1);
    if (NON_LOGO_FILE_PATTERN.test(fileName)) return false;
    return !NON_LOGO_FILE_PATTERN.test(
      [element.attr('class'), element.attr('id'), element.attr('alt')]
        .filter(Boolean)
        .join(' '),
    );
  } catch {
    return false;
  }
}
