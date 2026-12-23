import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCreatorPost = vi.hoisted(() => vi.fn());

vi.mock('../../../post-loader', () => ({ getCreatorPost }));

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

async function request(mediaId: string): Promise<Response> {
  return await GET(new Request('https://genfeed.ai/'), {
    params: Promise.resolve({ handle: 'shayla', id: 'post-1', mediaId }),
  });
}

describe('post media video route', () => {
  beforeEach(() => {
    getCreatorPost.mockReset();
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
