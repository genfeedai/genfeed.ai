import {
  canonicalNewsUrl,
  rankNews,
} from '@api/collections/news-radar/utils/news-radar.util';
import { describe, expect, it } from 'vitest';

describe('canonicalNewsUrl', () => {
  it('reads one story from links that differ only in tracking and form', () => {
    const canonical = canonicalNewsUrl('https://example.com/story?id=1');
    expect(
      canonicalNewsUrl(
        'http://www.example.com/story/?utm_source=rss&id=1&fbclid=x#top',
      ),
    ).toBe(canonical);
  });

  it('keeps parameters that name a different story', () => {
    expect(canonicalNewsUrl('https://example.com/story?id=1')).not.toBe(
      canonicalNewsUrl('https://example.com/story?id=2'),
    );
  });

  it.each(['javascript:alert(1)', 'not a url', 'ftp://example.com/a'])(
    'refuses %s',
    (url) => {
      expect(canonicalNewsUrl(url)).toBeNull();
    },
  );
});

describe('rankNews', () => {
  const base = { matchedTerms: [], origin: 'rss' as const };

  it('puts the story matching most niche terms first, then the newest', () => {
    const ranked = rankNews(
      [
        {
          ...base,
          publishedAt: '2026-12-10T00:00:00.000Z',
          title: 'Weather report',
          url: 'https://a.example/1',
        },
        {
          ...base,
          publishedAt: '2026-12-01T00:00:00.000Z',
          title: 'Coffee prices fall',
          url: 'https://a.example/2',
        },
        {
          ...base,
          publishedAt: '2026-12-05T00:00:00.000Z',
          title: 'Coffee exports rise',
          url: 'https://a.example/3',
        },
        {
          ...base,
          publishedAt: '2026-11-01T00:00:00.000Z',
          summary: 'A roasting guide',
          title: 'Coffee at home',
          url: 'https://a.example/4',
        },
      ],
      ['coffee', 'roasting'],
    );

    expect(ranked.map((item) => item.url)).toEqual([
      'https://a.example/4',
      'https://a.example/3',
      'https://a.example/2',
      'https://a.example/1',
    ]);
    expect(ranked[0]?.matchedTerms).toEqual(['coffee', 'roasting']);
    expect(ranked[3]?.matchedTerms).toEqual([]);
  });

  it('joins copies of one story and keeps the feed copy', () => {
    const ranked = rankNews(
      [
        {
          ...base,
          sourceName: 'My feed',
          title: 'Prices fall',
          url: 'https://a.example/1',
        },
        {
          matchedTerms: ['coffee'],
          origin: 'search',
          sourceName: 'Search',
          title: 'Prices fall',
          url: 'https://www.a.example/1?utm_source=x',
        },
      ],
      ['coffee'],
    );

    expect(ranked).toHaveLength(1);
    expect(ranked[0]).toMatchObject({
      matchedTerms: ['coffee'],
      origin: 'rss',
      sourceName: 'My feed',
    });
  });
});
