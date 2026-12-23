import { beforeEach, describe, expect, it, vi } from 'vitest';

const findPublicProfileBySlug = vi.hoisted(() => vi.fn());
const getPublicPost = vi.hoisted(() => vi.fn());

vi.mock('@services/external/public.service', () => ({
  PublicService: {
    getInstance: () => ({ findPublicProfileBySlug, getPublicPost }),
  },
}));

import { getCreatorPost } from './post-loader';

describe('getCreatorPost', () => {
  beforeEach(() => {
    findPublicProfileBySlug
      .mockReset()
      .mockResolvedValue({ id: 'brand-1', slug: 'shayla' });
    getPublicPost
      .mockReset()
      .mockResolvedValue({ brand: { id: 'brand-1' }, id: 'post-1' });
  });

  it('answers the post with the brand that owns it', async () => {
    expect(await getCreatorPost('shayla', 'post-1')).toMatchObject({
      brand: { id: 'brand-1' },
      handle: 'shayla',
      post: { id: 'post-1' },
    });
  });

  it('asks for the post without waiting for the brand', async () => {
    findPublicProfileBySlug.mockReturnValue(new Promise(() => undefined));

    void getCreatorPost('shayla', 'post-1');

    await vi.waitFor(() => expect(getPublicPost).toHaveBeenCalled());
  });

  it('reads as missing under the handle of another creator', async () => {
    getPublicPost.mockResolvedValue({ brand: { id: 'brand-2' }, id: 'post-1' });

    expect(await getCreatorPost('shayla', 'post-1')).toBeNull();
  });

  it('reads as missing when the post names no brand, or either is not public', async () => {
    getPublicPost.mockResolvedValue({ id: 'post-1' });
    expect(await getCreatorPost('shayla', 'post-1')).toBeNull();

    getPublicPost.mockResolvedValue(null);
    expect(await getCreatorPost('shayla', 'post-1')).toBeNull();

    findPublicProfileBySlug.mockResolvedValue(null);
    getPublicPost.mockResolvedValue({ brand: { id: 'brand-1' }, id: 'post-1' });
    expect(await getCreatorPost('shayla', 'post-1')).toBeNull();
  });
});
