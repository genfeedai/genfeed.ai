// @vitest-environment node
import { AGENT_CLIENT_CHANNEL_SLUGS } from '@data/agent-client-channels.data';
import { AGENT_CLIENT_SLUGS } from '@data/agent-clients.data';
import { competitors } from '@data/competitors.data';
import {
  ARTICLE_OG_CARDS,
  EDITORIAL_OG_ARTWORKS,
  editorialSceneUrl,
  getEditorialArticleCard,
  getEditorialArticleCoverUrl,
} from '@data/editorial-og.data';
import { helpArticleSlugs } from '@data/help-articles.data';
import { integrations } from '@data/integrations.data';
import {
  getMarketingOgImage,
  MARKETING_OG_CARDS,
  MARKETING_OG_PATHS,
} from '@data/marketing-og.data';
import { products } from '@data/products.data';
import { useCases } from '@data/use-cases.data';
import { describe, expect, it } from 'vitest';

function expectDedicated(path: string) {
  const image = getMarketingOgImage(path, path);
  expect(image.url).not.toBe('https://genfeed.ai/og?v=giants-1');
  expect(MARKETING_OG_CARDS[MARKETING_OG_PATHS[path]].artwork).toBeTruthy();
}

describe('dedicated editorial OG coverage', () => {
  it('loads every scene from the CDN and gives all 57 owned covers their matching social image', () => {
    for (const [key, card] of Object.entries(MARKETING_OG_CARDS)) {
      expect(editorialSceneUrl(card.artwork), key).toBe(
        `https://cdn.genfeed.ai/assets/og/giants/${card.artwork}.jpg`,
      );
    }
    for (const [slug, id] of Object.entries(ARTICLE_OG_CARDS)) {
      const source = `https://cdn.genfeed.ai/assets/cards/articles/${id}.webp`;
      expect(getEditorialArticleCoverUrl(slug, source)).toBe(
        `https://genfeed.ai/og/${id}?v=giants-1`,
      );
      expect(MARKETING_OG_PATHS[`/@genfeedai/articles/${slug}`]).toBe(id);
    }
  });

  it('versions replaced article images while preserving custom covers and URL parameters', () => {
    const slug = 'ai-image-prompt-templates';
    const owned =
      'https://cdn.genfeed.ai/assets/cards/articles/card-0003.webp?width=1280';
    expect(getEditorialArticleCard(slug, owned)).toBe('card-0003');
    const versioned = new URL(
      getEditorialArticleCoverUrl(slug, owned) as string,
    );
    expect(versioned.searchParams.get('v')).toBe('giants-1');
    expect(versioned.searchParams.get('width')).toBe('1280');
    const published = `https://cdn.genfeed.ai/assets/cards/articles/${slug}.jpg`;
    expect(getEditorialArticleCard(slug, published)).toBe('card-0003');
    expect(getEditorialArticleCoverUrl(slug, published)).toBe(
      'https://genfeed.ai/og/card-0003?v=giants-1',
    );
    for (const custom of [
      'https://example.com/assets/cards/articles/card-0003.webp',
      'https://cdn.genfeed.ai/custom-cover.webp',
      '/custom-cover.webp',
      'https://cdn.genfeed.ai/assets/cards/articles/another-article.jpg',
    ]) {
      expect(getEditorialArticleCard(slug, custom)).toBeNull();
      expect(getEditorialArticleCoverUrl(slug, custom)).toBe(custom);
    }
    expect(getEditorialArticleCoverUrl('unmapped-article', owned)).toBe(owned);
    expect(getEditorialArticleCoverUrl(slug)).toBeUndefined();
  });
  it('covers every catalog product, integration and audience', () => {
    for (const product of products) expectDedicated(`/${product.slug}`);
    for (const integration of integrations)
      expectDedicated(`/integrations/${integration.slug}`);
    for (const audience of useCases)
      expectDedicated(`/use-cases/${audience.slug}`);
    expectDedicated('/');
  });

  it('gives every client/channel pair its own copy while sharing client artwork', () => {
    for (const slug of AGENT_CLIENT_SLUGS) {
      expectDedicated(`/${slug}`);
      for (const channel of AGENT_CLIENT_CHANNEL_SLUGS) {
        const path = `/${slug}/${channel}`;
        expectDedicated(path);
        const card = MARKETING_OG_CARDS[MARKETING_OG_PATHS[path]];
        expect(card.artwork).toBe(MARKETING_OG_CARDS[slug].artwork);
        expect(card.headline[1]).toMatch(/^on /);
      }
    }
  });

  it('names each comparison and keeps permanent article artwork identities unique', () => {
    for (const competitor of competitors) {
      const path = `/vs/${competitor.slug}`;
      expectDedicated(path);
      expect(MARKETING_OG_CARDS[MARKETING_OG_PATHS[path]].headline).toContain(
        competitor.name,
      );
    }
    expect(Object.keys(ARTICLE_OG_CARDS)).toHaveLength(57);
    expect(new Set(Object.values(ARTICLE_OG_CARDS)).size).toBe(57);
    for (const slug of Object.keys(ARTICLE_OG_CARDS))
      expectDedicated(`/@genfeedai/articles/${slug}`);
  });

  it('gives every Cloud help article matching header artwork and an editorial OG card', () => {
    for (const slug of helpArticleSlugs) {
      const id = ARTICLE_OG_CARDS[slug];
      const cover = `https://cdn.genfeed.ai/assets/cards/articles/${id}.webp`;
      expect(getEditorialArticleCard(slug, cover)).toBe(id);
      expectDedicated(`/@genfeedai/articles/${slug}`);
      expect(MARKETING_OG_CARDS[id].artwork).toBe(
        EDITORIAL_OG_ARTWORKS[id].artwork,
      );
      const words = MARKETING_OG_CARDS[id].headline.join(' ').split(/\s+/);
      expect(words.length).toBeGreaterThanOrEqual(2);
      expect(words.length).toBeLessThanOrEqual(4);
    }
  });

  it('reserves the generic card for utility and unknown routes', () => {
    expect(getMarketingOgImage('/privacy', 'Privacy').url).toBe(
      'https://genfeed.ai/og?v=giants-1',
    );
    expect(getMarketingOgImage('/does-not-exist', 'Missing').url).toBe(
      'https://genfeed.ai/og?v=giants-1',
    );
    expect(getMarketingOgImage('/claude/', 'Claude').url).toBe(
      'https://genfeed.ai/og/claude?v=giants-1',
    );
  });
});
