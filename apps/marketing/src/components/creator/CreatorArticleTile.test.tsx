import type { CreatorArticleTileProps } from '@props/content/creator.props';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CreatorArticleTile from './CreatorArticleTile';
import { MEDIA_TILE_CLASS, PICTURE_CLASS } from './creator-tile.styles';

const article = {
  category: 'guides',
  coverImageUrl: undefined,
  id: 'a1',
  label: 'How the grid works',
  readingTime: 4,
  slug: 'how-the-grid-works',
} as unknown as CreatorArticleTileProps['article'];

describe('CreatorArticleTile', () => {
  it('links to the article under the handle, with its title and reading time', () => {
    render(<CreatorArticleTile article={article} handle="shayla" />);

    const link = screen.getByRole('link', {
      name: 'Article: How the grid works',
    });
    expect(link.getAttribute('href')).toBe(
      '/@shayla/articles/how-the-grid-works',
    );
    expect(link.textContent).toContain('4 min read');
  });

  it('uses the same frame as a post card', () => {
    render(<CreatorArticleTile article={article} handle="shayla" />);

    const link = screen.getByRole('link', { name: /Article:/ });
    expect(link.className).toContain(MEDIA_TILE_CLASS);
    expect(link.firstElementChild?.className).toBe(PICTURE_CLASS);
  });

  it('falls back to the id when the article has no slug', () => {
    render(
      <CreatorArticleTile
        article={{ ...article, slug: undefined }}
        handle="shayla"
      />,
    );

    expect(
      screen.getByRole('link', { name: /Article:/ }).getAttribute('href'),
    ).toBe('/@shayla/articles/a1');
  });

  it('shows whose article it is in a listing that mixes creators', () => {
    render(
      <CreatorArticleTile
        article={
          {
            ...article,
            brand: { slug: 'shayla' },
          } as unknown as CreatorArticleTileProps['article']
        }
        isBylineVisible
      />,
    );

    const link = screen.getByRole('link', { name: /Article:/ });
    expect(link.getAttribute('href')).toBe(
      '/@shayla/articles/how-the-grid-works',
    );
    expect(link.textContent).toContain('@shayla · 4 min read');
  });
});
