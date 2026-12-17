import {
  CRYPTO_NEWS_FEEDS,
  GENERAL_NEWS_FEEDS,
  NICHE_NEWS_FEEDS,
} from '@api/collections/news-radar/data/built-in-news-feeds';
import { selectBuiltInNewsFeeds } from '@api/collections/news-radar/utils/built-in-news-feeds.util';
import { describe, expect, it } from 'vitest';

describe('built-in news feeds', () => {
  it('lists each feed of a niche once, over https', () => {
    for (const feeds of [
      ...Object.values(NICHE_NEWS_FEEDS),
      CRYPTO_NEWS_FEEDS,
      GENERAL_NEWS_FEEDS,
    ]) {
      expect(feeds.length).toBeGreaterThan(1);
      expect(new Set(feeds.map(({ url }) => url)).size).toBe(feeds.length);
      for (const { url } of feeds) expect(new URL(url).protocol).toBe('https:');
    }
  });

  it('finds the niche inside a phrase', () => {
    expect(selectBuiltInNewsFeeds(['ai content agent'])).toEqual(
      expect.arrayContaining([...NICHE_NEWS_FEEDS.ai]),
    );
  });

  it('gives a crypto brand crypto news, not stock market news', () => {
    const feeds = selectBuiltInNewsFeeds([
      'crypto joe rogan',
      'finance',
      'investing',
    ]);
    expect(feeds).toEqual(expect.arrayContaining([...CRYPTO_NEWS_FEEDS]));
    for (const feed of NICHE_NEWS_FEEDS.finance) {
      expect(feeds).not.toContainEqual(feed);
    }
  });

  it('reads no more than two niches', () => {
    const feeds = selectBuiltInNewsFeeds([
      'gym',
      'workout',
      'recipe',
      'cooking',
      'skincare',
    ]);
    expect(feeds).toEqual([
      ...NICHE_NEWS_FEEDS.fitness,
      ...NICHE_NEWS_FEEDS.food,
    ]);
  });

  it('gives general news to a brand whose terms name no niche', () => {
    expect(selectBuiltInNewsFeeds([])).toBe(GENERAL_NEWS_FEEDS);
    expect(selectBuiltInNewsFeeds(['truth seeker'])).toBe(GENERAL_NEWS_FEEDS);
  });
});
