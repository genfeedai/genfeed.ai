import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCreatorPost = vi.hoisted(() => vi.fn());
const publicGrant = vi.hoisted(() => vi.fn());

vi.mock('../../../post-loader', () => ({ getCreatorPost }));

vi.mock('@services/content/ingredients.service', () => ({
  IngredientsService: { publicGrant },
}));

import { GET } from './route';

const SIGNED_VIDEO_URL =
  'https://cdn.genfeed.ai/public/media/org/a.mp4?Expires=2&Signature=fresh';

function publicPost(category: string, url = SIGNED_VIDEO_URL) {
  return {
    brand: { id: 'brand-1', slug: 'shayla' },
    handle: 'shayla',
    post: {
      id: 'post-1',
      ingredients: [
        { category, id: 'vid-1', ingredientUrl: url, status: 'GENERATED' },
      ],
    },
  };
}

async function request(mediaId: string, query = ''): Promise<Response> {
  return await GET(new Request(`https://genfeed.ai/${query}`), {
    params: Promise.resolve({ handle: 'shayla', id: 'post-1', mediaId }),
  });
}

describe('post media video route', () => {
  beforeEach(() => {
    getCreatorPost.mockReset();
    publicGrant.mockReset();
  });

  it('redirects to the post video link read fresh, cached well inside its life', async () => {
    getCreatorPost.mockResolvedValue(publicPost('VIDEO'));

    const response = await request('vid-1');

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(SIGNED_VIDEO_URL);
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=60, s-maxage=300',
    );
  });

  describe('for a tile', () => {
    const SMALL_COPY_URL =
      'https://cdn.genfeed.ai/public/media/org/public-tile/a.mp4?Signature=s';

    it('redirects to the small copy, and the post page keeps the full one', async () => {
      getCreatorPost.mockResolvedValue(publicPost('VIDEO'));
      publicGrant.mockResolvedValue({ state: 'READY', url: SMALL_COPY_URL });

      const tile = await request('vid-1', '?size=tile');
      const full = await request('vid-1');

      expect(tile.headers.get('location')).toBe(SMALL_COPY_URL);
      expect(full.headers.get('location')).toBe(SIGNED_VIDEO_URL);
    });

    it.each([
      ['is not made yet', async () => ({ state: 'PENDING', url: null })],
      [
        'cannot be read',
        async () => {
          throw new Error('API down');
        },
      ],
      [
        'is on a foreign host',
        async () => ({ state: 'READY', url: 'https://evil.example.com/a.mp4' }),
      ],
    ])('plays the full video when the small copy %s', async (_case, answer) => {
      getCreatorPost.mockResolvedValue(publicPost('VIDEO'));
      publicGrant.mockImplementation(answer);

      const response = await request('vid-1', '?size=tile');

      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe(SIGNED_VIDEO_URL);
    });

    it('answers 404 without asking for a copy when the post is not public', async () => {
      getCreatorPost.mockResolvedValue(null);

      expect((await request('vid-1', '?size=tile')).status).toBe(404);
      expect(publicGrant).not.toHaveBeenCalled();
    });
  });

  it('answers 404 for a media id the public post does not list', async () => {
    getCreatorPost.mockResolvedValue(publicPost('VIDEO'));

    expect((await request('other')).status).toBe(404);
  });

  it('answers 404 for an image id and for a post that is not public', async () => {
    getCreatorPost.mockResolvedValue(publicPost('IMAGE'));
    expect((await request('vid-1')).status).toBe(404);

    getCreatorPost.mockResolvedValue(null);
    expect((await request('vid-1')).status).toBe(404);
  });

  it('never redirects to a host outside the media delivery', async () => {
    getCreatorPost.mockResolvedValue(
      publicPost('VIDEO', 'https://evil.example.com/a.mp4'),
    );

    expect((await request('vid-1')).status).toBe(404);
  });
});
