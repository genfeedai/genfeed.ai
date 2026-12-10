import {
  HOME_PROOF_BRANDS,
  HOME_PROOF_POSTS_PER_BRAND,
  loadHomeProof,
  newestProofPosts,
} from '@data/home-proof.data';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const service = vi.hoisted(() => ({
  findPublicArticlesPage: vi.fn(),
  findPublicPostsPage: vi.fn(),
  findPublicProfileBySlug: vi.fn(),
}));

vi.mock('@services/external/public.service', () => ({
  PublicService: { getInstance: () => service },
}));

const SHAYLA = HOME_PROOF_BRANDS[0];
const KORO = HOME_PROOF_BRANDS[1];

function page(items: unknown[]) {
  return { items, totalPages: 1 };
}

beforeEach(() => {
  service.findPublicArticlesPage.mockReset().mockResolvedValue(page([]));
  service.findPublicPostsPage.mockReset().mockResolvedValue(page([]));
  service.findPublicProfileBySlug
    .mockReset()
    .mockImplementation(async (slug: string) => ({
      id: `brand-${slug}`,
      slug,
    }));
});

describe('loadHomeProof', () => {
  it('reads each of our brands the way the public profile does', async () => {
    await loadHomeProof();

    expect(service.findPublicProfileBySlug).toHaveBeenCalledTimes(
      HOME_PROOF_BRANDS.length,
    );
    expect(service.findPublicPostsPage).toHaveBeenCalledWith(
      expect.objectContaining({
        brand: SHAYLA.id,
        limit: HOME_PROOF_POSTS_PER_BRAND,
      }),
    );
  });

  it('never reads a brand that is not on our list', async () => {
    await loadHomeProof();

    const asked = service.findPublicPostsPage.mock.calls.map(
      ([query]) => query.brand,
    );
    expect(asked.sort()).toEqual(HOME_PROOF_BRANDS.map((b) => b.id).sort());
  });

  it('leaves a brand out when it fails, and keeps the others', async () => {
    service.findPublicPostsPage.mockImplementation(
      async ({ brand }: { brand: string }) => {
        if (brand === KORO.id) {
          throw new Error('down');
        }
        return page([{ id: `post-${brand}` }]);
      },
    );

    const { brands } = await loadHomeProof();

    expect(brands.map((entry) => entry.handle).sort()).toEqual(
      HOME_PROOF_BRANDS.filter((b) => b.id !== KORO.id)
        .map((b) => b.slug)
        .sort(),
    );
  });

  it('returns empty lists when the API is down', async () => {
    service.findPublicProfileBySlug.mockRejectedValue(new Error('down'));
    service.findPublicArticlesPage.mockRejectedValue(new Error('down'));

    await expect(loadHomeProof()).resolves.toMatchObject({
      articles: [],
      brands: [],
    });
  });

  it('keeps no more posts per brand than the section shows', async () => {
    service.findPublicPostsPage.mockResolvedValue(
      page(Array.from({ length: 9 }, (_, i) => ({ id: `p${i}` }))),
    );

    const { brands } = await loadHomeProof();

    for (const entry of brands) {
      expect(entry.posts).toHaveLength(HOME_PROOF_POSTS_PER_BRAND);
    }
  });
});

describe('newestProofPosts', () => {
  it('orders every brand’s posts together, newest first, with their brand', () => {
    const brand = { id: 'b' } as never;
    const sorted = newestProofPosts([
      {
        brand,
        handle: 'a',
        posts: [
          { createdAt: '2026-11-01T00:00:00Z', id: 'old' },
          { createdAt: '2026-11-03T00:00:00Z', id: 'newest' },
        ] as never,
      },
      {
        brand,
        handle: 'b',
        posts: [
          {
            createdAt: '2026-11-01T00:00:00Z',
            id: 'x',
            publishedAt: '2026-11-02T00:00:00Z',
          },
        ] as never,
      },
    ]);

    expect(sorted.map((entry) => entry.post.id)).toEqual([
      'newest',
      'x',
      'old',
    ]);
    expect(sorted[1].handle).toBe('b');
  });
});
