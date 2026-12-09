import { render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import CreatorTabs from './CreatorTabs';

// A reader who switches kind must stay where they are on the page: Next scrolls
// a changed page to its top unless the link says `scroll={false}`.
vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    scroll,
    ...props
  }: ComponentProps<'a'> & { scroll?: boolean }) => (
    <a data-scroll={String(scroll)} href={href} {...props}>
      {children}
    </a>
  ),
}));

// Posts and articles have pages of their own; only media is a view of the wall.
const COUNTS = { articles: 5, images: 4, posts: 1, videos: 2 };

describe('CreatorTabs', () => {
  it('offers All and each media kind the creator has published, as queries on the profile', () => {
    render(<CreatorTabs active={null} counts={COUNTS} handle="acme" />);

    const nav = screen.getByRole('navigation', { name: 'Profile sections' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['All', '/@acme'],
      ['Images4', '/@acme?type=images'],
      ['Videos2', '/@acme?type=videos'],
    ]);
  });

  it('marks the chosen kind as the current page', () => {
    render(<CreatorTabs active="images" counts={COUNTS} handle="acme" />);

    expect(screen.getByRole('link', { name: 'Images 4' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'All' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('keeps the page where it is when a kind is chosen', () => {
    render(<CreatorTabs active={null} counts={COUNTS} handle="acme" />);

    expect(
      screen
        .getAllByRole('link')
        .map((link) => link.getAttribute('data-scroll')),
    ).toEqual(['false', 'false', 'false']);
  });
});
