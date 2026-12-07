import type { CreatorContentItem } from '@props/content/creator.props';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CreatorContentFeed from './CreatorContentFeed';

const items: CreatorContentItem[] = [
  {
    category: 'Post',
    href: '/@acme/posts/p1',
    id: 'p1',
    kind: 'post',
    minutes: 1,
    publishedAt: '2026-12-05T09:00:00Z',
    title: 'A post',
  },
  {
    category: 'Article',
    href: '/@acme/articles/a1',
    id: 'a1',
    kind: 'article',
    minutes: 4,
    publishedAt: '2026-12-01T09:00:00Z',
    title: 'An article',
  },
];

describe('CreatorContentFeed', () => {
  it('shows every post and article with a link to each', () => {
    render(<CreatorContentFeed items={items} />);

    expect(
      screen.getAllByRole('link').map((link) => link.getAttribute('href')),
    ).toEqual(['/@acme/posts/p1', '/@acme/articles/a1']);
  });

  it('narrows the list to one kind', () => {
    render(<CreatorContentFeed items={items} />);

    fireEvent.click(screen.getByRole('radio', { name: /articles/i }));

    expect(screen.queryByText('A post')).toBeNull();
    expect(screen.getByText('An article')).toBeTruthy();
  });

  it('offers no filter when there is only one kind', () => {
    render(<CreatorContentFeed items={items.slice(0, 1)} />);

    expect(screen.queryByRole('radiogroup')).toBeNull();
  });
});
