import { OutlierLibraryService } from '@api/collections/outlier-library/services/outlier-library.service';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-24T12:00:00.000Z');

describe('OutlierLibraryService.listCreatorsToNiche', () => {
  it('reads hashtags from the stored caption, leaving out one that was cut', async () => {
    const stored = {
      externalId: 'p1',
      publishedAt: NOW,
      url: 'https://example.test/p1',
      views: 1_000,
    };
    const service = new OutlierLibraryService(
      {
        outlierCreator: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'c1',
              posts: [
                {
                  ...stored,
                  captionExcerpt: 'Walk time #dogs #pomer…',
                  hashtags: [],
                },
                {
                  ...stored,
                  captionExcerpt: 'Nap #sleepy',
                  hashtags: ['cats'],
                },
              ],
            },
          ]),
        },
      } as never,
      {} as never,
    );

    const [creator] = await service.listCreatorsToNiche(20, NOW);

    expect(creator?.id).toBe('c1');
    expect(creator?.posts.map((post) => post.hashtags)).toEqual([
      ['dogs'],
      ['cats'],
    ]);
  });
});
