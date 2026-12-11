import type { CreatorWallTileProps } from '@props/content/creator.props';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CreatorWallTile, { postNetworks } from './CreatorWallTile';

const brand = {
  id: 'b1',
  logoUrl: 'https://cdn.example.com/logo.png',
  socials: [
    {
      handle: 'shayla_updates',
      platform: 'twitter',
      url: 'https://x.com/shayla_updates',
    },
  ],
};

function renderTile(post: Record<string, unknown>) {
  return render(
    <CreatorWallTile
      brand={brand as CreatorWallTileProps['brand']}
      handle="shayla"
      post={
        {
          createdAt: '2026-11-09T10:00:00Z',
          id: 'post-1',
          ...post,
        } as CreatorWallTileProps['post']
      }
    />,
  );
}

const image = (id: string) => ({
  category: 'image',
  id,
  ingredientUrl: `https://cdn.example.com/${id}.png`,
  status: 'generated',
});

describe('CreatorWallTile', () => {
  it('shows a carousel as its first picture with the slide count', () => {
    const { container } = renderTile({
      description: 'Snow day in the city',
      ingredients: [image('a'), image('b'), image('c')],
      label: 'Winter carousel',
      platform: 'instagram',
    });

    const link = screen.getByRole('link', {
      name: 'Instagram: Winter carousel',
    });
    expect(link.getAttribute('href')).toBe('/@shayla/posts/post-1');
    const picture = container.querySelector('img');
    expect(picture?.getAttribute('src')).toBe(
      '/@shayla/posts/post-1/media/a/640.webp',
    );
    expect(picture?.getAttribute('srcset')).toContain(
      '/@shayla/posts/post-1/media/a/1280.webp 1280w',
    );
    expect(picture?.getAttribute('alt')).toBe('Winter carousel');
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('draws a post with no media as a text tile', () => {
    const { container } = renderTile({
      description: 'Hot take: walk to brief.',
      platform: 'twitter',
    });

    expect(
      container.querySelector('img[src^="https://cdn.example.com/a"]'),
    ).toBeNull();
    expect(screen.getByText('Hot take: walk to brief.')).toBeTruthy();
    // The handle sits at the bottom of a text tile, with the network stack on top.
    expect(screen.getByText('@shayla')).toBeTruthy();
    expect(screen.getByText('@shayla on X')).toBeTruthy();
  });

  it('points a video tile at the permanent video address, never a signed link', () => {
    const { container } = renderTile({
      ingredients: [
        {
          category: 'video',
          id: 'v',
          ingredientUrl: 'https://cdn.genfeed.ai/v.mp4?Expires=1&Signature=x',
          status: 'generated',
        },
      ],
      label: 'Clip',
      platform: 'instagram',
    });

    const video = container.querySelector('video');
    expect(video?.getAttribute('src')).toMatch(/\/media\/v\/video#t=0\.1$/);
    expect(video?.getAttribute('src')).not.toContain('Signature');
  });

  it('counts a mixed image and video carousel', () => {
    renderTile({
      ingredients: [
        image('a'),
        {
          category: 'video',
          id: 'v',
          ingredientUrl: 'https://cdn.example.com/v.mp4',
          status: 'generated',
        },
      ],
      label: 'Mixed',
      platform: 'instagram',
    });

    expect(screen.getByText('2')).toBeTruthy();
  });

  it('shows one picture per network at the top left of a grouped post', () => {
    renderTile({
      crossPosts: [
        { platform: 'linkedin', url: 'https://www.linkedin.com/posts/x' },
      ],
      description: 'Shipped today',
      platform: 'twitter',
      postUrl: 'https://x.com/shayla/status/1',
    });

    expect(screen.getByText('@shayla on X, LinkedIn')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'X, LinkedIn: Shipped today' }),
    ).toBeTruthy();
  });

  it('collapses past three networks into two pictures and a +N', () => {
    renderTile({
      crossPosts: [
        { platform: 'linkedin', url: 'https://www.linkedin.com/posts/x' },
        { platform: 'instagram', url: 'https://www.instagram.com/p/x' },
        { platform: 'threads', url: 'https://www.threads.net/@a/post/x' },
      ],
      description: 'Everywhere',
      platform: 'twitter',
      postUrl: 'https://x.com/shayla/status/1',
    });

    expect(screen.getByText('+2')).toBeTruthy();
  });
});

describe('postNetworks', () => {
  const post = (extra: Record<string, unknown>) =>
    ({ id: 'p', ...extra }) as unknown as CreatorWallTileProps['post'];

  it('lists the lead network first, then the others, once each', () => {
    expect(
      postNetworks(
        post({
          crossPosts: [
            { platform: 'LinkedIn', url: 'https://l/1' },
            { platform: 'twitter', url: 'https://x/dup' },
          ],
          platform: 'twitter',
          postUrl: 'https://x/1',
        }),
      ),
    ).toEqual([
      { platform: 'twitter', url: 'https://x/1' },
      { platform: 'linkedin', url: 'https://l/1' },
    ]);
  });

  it('names Genfeed only when it is the sole copy', () => {
    expect(
      postNetworks(
        post({
          crossPosts: [{ platform: 'instagram', url: 'https://i/1' }],
          platform: 'genfeed',
        }),
      ).map((n) => n.platform),
    ).toEqual(['instagram']);
    expect(
      postNetworks(post({ platform: 'genfeed' })).map((n) => n.platform),
    ).toEqual(['genfeed']);
  });
});
