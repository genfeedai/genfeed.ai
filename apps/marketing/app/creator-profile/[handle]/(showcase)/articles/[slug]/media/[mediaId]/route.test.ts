import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCreatorArticleCached = vi.hoisted(() => vi.fn());
const findArticleGenerations = vi.hoisted(() => vi.fn());

vi.mock('../../article-loader', () => ({ getCreatorArticleCached }));
vi.mock('@services/external/public.service', () => ({
  PublicService: { getInstance: () => ({ findArticleGenerations }) },
}));

import { GET } from './route';

const SIGNED_URL =
  'https://cdn.genfeed.ai/public/media/org/a.mp4?Expires=2&Signature=fresh';

async function request(mediaId: string): Promise<Response> {
  return await GET(new Request('https://genfeed.ai/'), {
    params: Promise.resolve({
      handle: 'shayla',
      mediaId,
      slug: 'bear-sheet',
    }),
  });
}

describe('article media route', () => {
  beforeEach(() => {
    getCreatorArticleCached.mockReset().mockResolvedValue({ id: 'article-1' });
    findArticleGenerations
      .mockReset()
      .mockResolvedValue([{ id: 'ing-1', ingredientUrl: SIGNED_URL }]);
  });

  it('redirects to the link read fresh from the article, cached for a minute', async () => {
    const response = await request('ing-1');

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(SIGNED_URL);
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=60, s-maxage=60',
    );
  });

  it('answers 404 for a media id the public article does not embed', async () => {
    expect((await request('other')).status).toBe(404);
  });

  it('answers 404 for an article that is not public', async () => {
    getCreatorArticleCached.mockResolvedValue(null);

    expect((await request('ing-1')).status).toBe(404);
  });

  it.each([
    ['the article', getCreatorArticleCached],
    ['its generations', findArticleGenerations],
  ])(
    'answers a retryable error no cache keeps when %s cannot be read',
    async (_what, lookup) => {
      lookup.mockRejectedValue(new Error('API unavailable'));

      const response = await request('ing-1');

      expect(response.status).toBe(503);
      expect(response.headers.get('cache-control')).toBe('no-store');
    },
  );

  it('never redirects to a host outside the media delivery', async () => {
    findArticleGenerations.mockResolvedValue([
      { id: 'ing-1', ingredientUrl: 'https://evil.example.com/a.mp4' },
    ]);

    expect((await request('ing-1')).status).toBe(404);
  });
});
