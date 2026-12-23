import type { Metadata, MetadataRoute } from 'next';
import type { PageMapItem } from 'nextra';

export const DOCS_ORIGIN = 'https://docs.genfeed.ai';

/**
 * Social identity for the docs host. The shared suffix is included in the
 * watchdog's 30–60 Unicode character title budget. Route frontmatter supplies
 * descriptive search titles while preserving the authored headings;
 * `tests/seo-metadata.test.ts` checks the complete content tree.
 */
export const DOCS_SITE_NAME = 'Genfeed.ai Docs';
export const DOCS_TITLE_SUFFIX = ` | ${DOCS_SITE_NAME}`;
export const DOCS_TITLE_TEMPLATE = `%s${DOCS_TITLE_SUFFIX}`;
export const DOCS_DEFAULT_TITLE = 'Genfeed.ai Documentation';
export const DOCS_DESCRIPTION =
  'Documentation for self-hosting Genfeed: installation, configuration, provider keys, content workflows, publishing, and the API, MCP, and CLI.';
/** The website's default card. A test keeps it equal to `metadata.cards.default`. */
export const DOCS_SOCIAL_CARD_URL = 'https://genfeed.ai/og?v=giants-1';

function normalizeRoute(route: string): string {
  const segments = route.split('/').filter(Boolean).map(encodeURIComponent);
  return segments.length === 0 ? '/' : `/${segments.join('/')}`;
}

function getDocsUrl(route = '/'): string {
  return new URL(normalizeRoute(route), DOCS_ORIGIN).toString();
}

export function getCanonicalUrl(mdxPath?: readonly string[]): string {
  return getDocsUrl(mdxPath?.join('/') ?? '/');
}

/**
 * Nextra hands `generateMetadata` the MDX frontmatter as a bare title plus
 * description. Next.js shallow-replaces `openGraph` rather than merging it, so
 * a route that omits the object inherits the layout's generic card verbatim —
 * which is how all 55 docs routes ended up sharing one og:title and shipping no
 * og:url at all. Build the full card here instead of leaning on inheritance.
 */
function resolveSocialTitle(title: Metadata['title']): string {
  if (typeof title === 'string' && title.length > 0) {
    return `${title}${DOCS_TITLE_SUFFIX}`;
  }

  if (title && typeof title === 'object') {
    if ('absolute' in title && title.absolute.length > 0) {
      return title.absolute;
    }

    if ('default' in title && title.default.length > 0) {
      return `${title.default}${DOCS_TITLE_SUFFIX}`;
    }
  }

  return DOCS_DEFAULT_TITLE;
}

const JSON_SCRIPT_ESCAPES: Record<string, string> = {
  '&': '\\u0026',
  '<': '\\u003c',
  '>': '\\u003e',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

/** JSON for an inline script: no character in it can close the tag early. */
export function stringifyJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (character) => JSON_SCRIPT_ESCAPES[character],
  );
}

/**
 * The `TechArticle` a docs page publishes. Title, description and canonical
 * URL are the page's own, from the same metadata the head uses; the publisher
 * is the organization behind the main site. Nothing about ratings or dates is
 * invented: the home route is the site itself and carries none.
 */
export function buildDocsArticleJsonLd(
  metadata: Metadata,
  mdxPath?: readonly string[],
): Record<string, unknown> | null {
  if (!mdxPath || mdxPath.length === 0) {
    return null;
  }

  const url = getCanonicalUrl(mdxPath);
  const description =
    typeof metadata.description === 'string' && metadata.description.length > 0
      ? metadata.description
      : DOCS_DESCRIPTION;
  const headline =
    typeof metadata.title === 'string' && metadata.title.length > 0
      ? metadata.title
      : DOCS_DEFAULT_TITLE;

  return {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    description,
    headline,
    inLanguage: 'en',
    isPartOf: { '@type': 'WebSite', name: DOCS_SITE_NAME, url: DOCS_ORIGIN },
    mainEntityOfPage: url,
    publisher: {
      '@type': 'Organization',
      logo: 'https://cdn.genfeed.ai/assets/branding/logo.jpg',
      name: 'Genfeed',
      url: 'https://genfeed.ai',
    },
    url,
  };
}

export function withPageSeoMetadata(
  metadata: Metadata,
  mdxPath?: readonly string[],
): Metadata {
  const canonical = getCanonicalUrl(mdxPath);
  const socialTitle = resolveSocialTitle(metadata.title);
  const description =
    typeof metadata.description === 'string' && metadata.description.length > 0
      ? metadata.description
      : DOCS_DESCRIPTION;
  const images = [DOCS_SOCIAL_CARD_URL];

  return {
    ...metadata,
    alternates: {
      ...metadata.alternates,
      canonical,
    },
    description,
    openGraph: {
      description,
      images,
      siteName: DOCS_SITE_NAME,
      title: socialTitle,
      type: 'website',
      url: canonical,
    },
    twitter: {
      card: 'summary_large_image',
      description,
      images,
      title: socialTitle,
    },
  };
}

function collectPageRoutes(pageMap: PageMapItem[], routes: Set<string>): void {
  for (const item of pageMap) {
    if ('children' in item) {
      collectPageRoutes(item.children, routes);
      continue;
    }

    if ('route' in item) {
      routes.add(item.route);
    }
  }
}

export function createDocsSitemap(
  pageMap: PageMapItem[],
): MetadataRoute.Sitemap {
  const routes = new Set<string>();
  collectPageRoutes(pageMap, routes);

  return [...routes].map((route) => ({
    changeFrequency: 'weekly',
    priority: route === '/' ? 1 : 0.7,
    url: getDocsUrl(route),
  }));
}
