import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readSignedOutExamples } from './signed-out-examples.server';

const service = vi.hoisted(() => ({
  findPublicAnalytics: vi.fn(),
  findPublicPosts: vi.fn(),
  findPublicProfileBySlug: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ cacheLife: vi.fn() }));
vi.mock('@services/external/public.service', () => ({
  PublicService: { getInstance: () => service },
}));

const ANALYTICS = {
  platforms: [],
  totals: { engagements: 83, followers: 35, views: 3400 },
};

describe('readSignedOutExamples', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    service.findPublicProfileBySlug.mockImplementation(async (slug) =>
      slug === 'genfeedai' ? { id: 'genfeed-brand' } : null,
    );
    service.findPublicAnalytics.mockResolvedValue(ANALYTICS);
    service.findPublicPosts.mockImplementation(async ({ brand }) =>
      brand === 'genfeed-brand'
        ? [
            {
              crossPosts: [{ platform: 'TWITTER' }, { platform: 'instagram' }],
              description: '<p>Two bounces end the point.</p>',
              id: 'post-1',
              ingredients: [
                {
                  category: IngredientCategory.VIDEO,
                  height: 1920,
                  id: 'video-1',
                  ingredientUrl: 'https://cdn.genfeed.ai/reel.mp4',
                  status: IngredientStatus.GENERATED,
                  width: 1080,
                },
              ],
              label: 'Padel reel',
              platform: 'INSTAGRAM',
              publishedAt: '2026-12-23T13:29:17.693Z',
              totalLikes: 14,
              totalViews: 0,
            },
          ]
        : [],
    );
  });

  it('gives plain data of the posts on Genfeed’s own profile', async () => {
    const examples = await readSignedOutExamples();

    expect(examples.analytics).toEqual(ANALYTICS);
    expect(examples.posts).toEqual([
      {
        comments: 0,
        href: expect.stringMatching(/\/@genfeedai\/posts\/post-1$/),
        id: 'post-1',
        likes: 14,
        media: {
          height: 1920,
          isVideo: true,
          url: 'https://cdn.genfeed.ai/reel.mp4',
          width: 1080,
        },
        platforms: ['instagram', 'twitter'],
        publishedAt: '2026-12-23T13:29:17.693Z',
        title: 'Padel reel',
        views: null,
      },
    ]);
  });

  it('keeps the posts when only the numbers cannot be read', async () => {
    service.findPublicAnalytics.mockRejectedValue(new Error('down'));

    const examples = await readSignedOutExamples();

    expect(examples.analytics).toBeNull();
    expect(examples.posts).toHaveLength(1);
  });

  it('shows nothing, not an error, when the API is down', async () => {
    service.findPublicProfileBySlug.mockRejectedValue(new Error('down'));

    expect(await readSignedOutExamples()).toEqual({
      analytics: null,
      posts: [],
    });
  });
});
