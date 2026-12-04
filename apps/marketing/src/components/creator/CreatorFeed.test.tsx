import type {
  CreatorFeedItem,
  CreatorFeedProps,
} from '@props/content/creator.props';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CreatorFeed from './CreatorFeed';

const brand = {
  id: 'brand-1',
  socials: [],
} as unknown as CreatorFeedProps['brand'];

const ITEMS: CreatorFeedItem[] = [
  {
    at: '2026-11-04T00:00:00.000Z',
    kind: 'post',
    post: {
      description: 'Shipping the wall today.',
      id: 'p1',
      platform: 'twitter',
    } as never,
  },
  {
    article: {
      id: 'a1',
      label: 'The Frontier Tax',
      readingTime: 8,
      slug: 'the-frontier-tax',
    } as never,
    at: '2026-11-03T00:00:00.000Z',
    kind: 'article',
  },
];

describe('CreatorFeed', () => {
  it('shows posts and articles as one list in the order it is given', () => {
    render(<CreatorFeed brand={brand} handle="acme" items={ITEMS} />);

    expect(
      screen.getAllByRole('link').map((link) => link.getAttribute('href')),
    ).toEqual(['/@acme/posts/p1', '/@acme/articles/the-frontier-tax']);
  });

  it('lays the wall out in the shared masonry, as a list of tiles', () => {
    render(<CreatorFeed brand={brand} handle="acme" items={ITEMS} />);

    const list = screen.getByRole('list');
    expect(list).toHaveAttribute('data-masonry-layout', 'ordered');
    expect(screen.getAllByRole('listitem')).toHaveLength(ITEMS.length);
    expect(list).toHaveStyle({
      gridTemplateColumns:
        'repeat(auto-fill, minmax(max(min(100%, 240px), calc((100% - 12px) / 2)), 1fr))',
    });
  });

  it('fits two columns of narrower tiles on a phone when asked', () => {
    render(
      <CreatorFeed
        brand={brand}
        handle="acme"
        items={ITEMS}
        minColumnWidth={150}
      />,
    );

    expect(screen.getByRole('list')).toHaveStyle({
      gridTemplateColumns:
        'repeat(auto-fill, minmax(max(min(100%, 150px), calc((100% - 12px) / 2)), 1fr))',
    });
  });

  it('shows an article as a 16:9 tile and keeps a post portrait', () => {
    render(<CreatorFeed brand={brand} handle="acme" items={ITEMS} />);

    expect(
      screen.getByRole('link', { name: 'Article: The Frontier Tax' }),
    ).toHaveClass('aspect-video');
    expect(
      screen.getByRole('link', { name: /Shipping the wall today/ }),
    ).toHaveClass('aspect-[4/5]');
  });

  it('marks an article tile with its kind, title and reading time', () => {
    render(<CreatorFeed brand={brand} handle="acme" items={ITEMS} />);

    const tile = screen.getByRole('link', {
      name: 'Article: The Frontier Tax',
    });
    expect(tile).toHaveTextContent('Article');
    expect(tile).toHaveTextContent('The Frontier Tax');
    expect(tile).toHaveTextContent('8 min read');
  });

  it('renders nothing for an empty list', () => {
    const { container } = render(
      <CreatorFeed brand={brand} handle="acme" items={[]} />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
