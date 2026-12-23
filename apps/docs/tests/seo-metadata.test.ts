import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PageMapItem } from 'nextra';
import { describe, expect, it } from 'vitest';
import { metadata as website } from '../../../packages/helpers/src/media/metadata/metadata.helper';
import { GET as getRobots } from '../app/robots.txt/route';
import {
  buildDocsArticleJsonLd,
  createDocsSitemap,
  DOCS_DEFAULT_TITLE,
  DOCS_DESCRIPTION,
  DOCS_ORIGIN,
  DOCS_SITE_NAME,
  DOCS_SOCIAL_CARD_URL,
  DOCS_TITLE_SUFFIX,
  DOCS_TITLE_TEMPLATE,
  getCanonicalUrl,
  stringifyJsonLd,
  withPageSeoMetadata,
} from '../app/seo';

const contentDirectory = fileURLToPath(new URL('../content', import.meta.url));
const layoutPath = fileURLToPath(new URL('../app/layout.tsx', import.meta.url));
const catchAllPagePath = fileURLToPath(
  new URL('../app/[[...mdxPath]]/page.tsx', import.meta.url),
);

// Match the shared SEO watchdog's inclusive Unicode character limits.
const TITLE_MIN_LENGTH = 30;
const TITLE_MAX_LENGTH = 60;

function readRenderedTitle(filePath: string): string {
  const source = fs.readFileSync(filePath, 'utf8');
  const frontmatterTitle = source.match(/^title:\s*['"]?(.+?)['"]?\s*$/m)?.[1];
  const firstHeading = source.match(/^# (.+)$/m)?.[1];
  const title = frontmatterTitle ?? firstHeading;

  expect(title, filePath).toBeDefined();
  return title as string;
}
const apiReferencePath = path.join(
  contentDirectory,
  'api-reference',
  'reference.mdx',
);

function findMdxFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    return entry.isDirectory()
      ? findMdxFiles(entryPath)
      : entry.name.endsWith('.mdx')
        ? [entryPath]
        : [];
  });
}

describe('docs SEO metadata', () => {
  it('builds exact self-referencing canonical URLs', () => {
    expect(getCanonicalUrl()).toBe('https://docs.genfeed.ai/');
    expect(getCanonicalUrl(['self-host', 'installation'])).toBe(
      'https://docs.genfeed.ai/self-host/installation',
    );

    const metadata = withPageSeoMetadata(
      {
        alternates: { languages: { en: '/guides' } },
        description: 'Route-specific description',
      },
      ['guides'],
    );

    expect(metadata.alternates).toEqual({
      canonical: 'https://docs.genfeed.ai/guides',
      languages: { en: '/guides' },
    });
  });

  it('creates an intended-origin sitemap from actual MDX pages', () => {
    const pageMap: PageMapItem[] = [
      { frontMatter: {}, name: 'index', route: '/' },
      {
        children: [
          { frontMatter: {}, name: 'index', route: '/guides' },
          {
            frontMatter: {},
            name: 'quickstart',
            route: '/guides/quickstart',
          },
        ],
        name: 'guides',
        route: '/guides',
      },
      { data: { guides: 'Guides' } },
    ];

    const sitemap = createDocsSitemap(pageMap);

    expect(sitemap.map((entry) => entry.url)).toEqual([
      'https://docs.genfeed.ai/',
      'https://docs.genfeed.ai/guides',
      'https://docs.genfeed.ai/guides/quickstart',
    ]);
    expect(
      sitemap.every((entry) => new URL(entry.url).origin === DOCS_ORIGIN),
    ).toBe(true);
  });

  it('allows docs crawling and declares the production sitemap', async () => {
    const response = getRobots();
    const body = await response.text();

    expect(response.headers.get('Content-Type')).toBe(
      'text/plain; charset=utf-8',
    );
    expect(body).toContain('User-agent: *');
    expect(body).toContain('Allow: /');
    expect(body).toContain('Sitemap: https://docs.genfeed.ai/sitemap.xml');
  });

  it('gives the reference page one authored h1 and demotes the Swagger title', () => {
    const source = fs.readFileSync(apiReferencePath, 'utf8');
    const swaggerSource = fs.readFileSync(
      fileURLToPath(new URL('../components/SwaggerUI.tsx', import.meta.url)),
      'utf8',
    );

    // Raw HTML has no Swagger title (the widget is client-only). One markdown
    // h1 is the document heading. SwaggerUI demotes its OpenAPI title so
    // hydration does not add a second h1.
    expect(source).toContain('<SwaggerUI />');
    expect(source.match(/^# .+$/gm) ?? []).toEqual(['# API Reference']);
    expect(swaggerSource).toContain('.info h1.title');
    expect(swaggerSource).toContain("createElement('p')");
  });

  it('builds a complete Open Graph card for every docs route', () => {
    const metadata = withPageSeoMetadata(
      { description: 'Route-specific description', title: 'Brands' },
      ['guides', 'brands'],
    );

    expect(metadata.openGraph).toEqual({
      description: 'Route-specific description',
      images: [DOCS_SOCIAL_CARD_URL],
      siteName: DOCS_SITE_NAME,
      title: `Brands${DOCS_TITLE_SUFFIX}`,
      type: 'website',
      url: 'https://docs.genfeed.ai/guides/brands',
    });
    expect(metadata.twitter).toEqual({
      card: 'summary_large_image',
      description: 'Route-specific description',
      images: [DOCS_SOCIAL_CARD_URL],
      title: `Brands${DOCS_TITLE_SUFFIX}`,
    });
  });

  it('previews docs links with the current website card', () => {
    const page = withPageSeoMetadata({ title: 'Brands' }, ['guides', 'brands']);

    expect(DOCS_SOCIAL_CARD_URL).toBe(website.cards.default);
    expect(page.openGraph?.images).toEqual([
      'https://genfeed.ai/og?v=giants-1',
    ]);
    expect(page.twitter?.images).toEqual(['https://genfeed.ai/og?v=giants-1']);
  });

  it('falls back to the docs-wide title and description when a route omits them', () => {
    const metadata = withPageSeoMetadata({}, ['cli']);

    expect(metadata.description).toBe(DOCS_DESCRIPTION);
    expect(metadata.openGraph).toMatchObject({
      description: DOCS_DESCRIPTION,
      title: DOCS_DEFAULT_TITLE,
      url: 'https://docs.genfeed.ai/cli',
    });
  });

  it('wires the page SEO builder into the catch-all route', () => {
    const source = fs.readFileSync(catchAllPagePath, 'utf8');

    expect(source).toContain('withPageSeoMetadata(metadata, params.mdxPath)');
  });

  it('suffixes every rendered title through the layout template', () => {
    const source = fs.readFileSync(layoutPath, 'utf8');

    expect(DOCS_TITLE_TEMPLATE).toBe(`%s${DOCS_TITLE_SUFFIX}`);
    expect(source).toContain(
      'title: { default: DOCS_DEFAULT_TITLE, template: DOCS_TITLE_TEMPLATE }',
    );
  });

  it('keeps every suffixed docs title inside the audit thresholds', () => {
    const mdxFiles = findMdxFiles(contentDirectory);

    expect(mdxFiles.length).toBeGreaterThan(0);

    for (const filePath of mdxFiles) {
      const renderedLength = Array.from(
        `${readRenderedTitle(filePath)}${DOCS_TITLE_SUFFIX}`,
      ).length;

      expect(renderedLength, filePath).toBeGreaterThanOrEqual(TITLE_MIN_LENGTH);
      expect(renderedLength, filePath).toBeLessThanOrEqual(TITLE_MAX_LENGTH);
    }
  });

  it('keeps every docs route description unique and within watchdog bounds', () => {
    const mdxFiles = findMdxFiles(contentDirectory);
    const descriptions = mdxFiles.map((filePath) => {
      const source = fs.readFileSync(filePath, 'utf8');
      const description = source.match(/^description: ['"](.+)['"]$/m)?.[1];

      expect(description, filePath).toBeDefined();
      expect(description?.length, filePath).toBeGreaterThanOrEqual(110);
      expect(description?.length, filePath).toBeLessThanOrEqual(160);
      return description;
    });

    // Count is derived from the content tree (#2444): adding a well-described
    // page must not require editing this test. A silent wipe of the tree still
    // fails because every discovered MDX file must carry a unique description.
    expect(mdxFiles.length).toBeGreaterThan(0);
    expect(descriptions.length).toBe(mdxFiles.length);
    expect(new Set(descriptions).size).toBe(descriptions.length);
  });
});

describe('docs article structured data', () => {
  it('describes a docs page as a TechArticle with its own title, text and URL', () => {
    const jsonLd = buildDocsArticleJsonLd(
      { description: 'How to install Genfeed.', title: 'Installation Options' },
      ['self-host', 'installation'],
    );

    expect(jsonLd).toMatchObject({
      '@type': 'TechArticle',
      description: 'How to install Genfeed.',
      headline: 'Installation Options',
      mainEntityOfPage: `${DOCS_ORIGIN}/self-host/installation`,
      publisher: { '@type': 'Organization', name: 'Genfeed' },
      url: `${DOCS_ORIGIN}/self-host/installation`,
    });
    expect(JSON.stringify(jsonLd)).not.toContain('aggregateRating');
  });

  it('leaves the docs home without an article', () => {
    expect(buildDocsArticleJsonLd({ title: 'Home' }, undefined)).toBeNull();
    expect(buildDocsArticleJsonLd({ title: 'Home' }, [])).toBeNull();
  });

  it('cannot close its script tag early', () => {
    expect(stringifyJsonLd({ headline: '</script><b>&' })).toBe(
      '{"headline":"\\u003c/script\\u003e\\u003cb\\u003e\\u0026"}',
    );
  });
});
