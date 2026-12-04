import type { CreatorProfileLayoutProps } from '@props/content/creator.props';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CreatorProfileLayout from './CreatorProfileLayout';

vi.mock('./CreatorHeader', () => ({
  default: () => <header data-testid="header" />,
}));
vi.mock('./CreatorTabs', () => ({
  default: ({ filter }: { filter?: React.ReactNode }) => (
    <div>
      <nav aria-label="Profile sections" />
      {filter}
    </div>
  ),
}));

const brand = {
  bannerUrl: 'https://cdn.example.com/banner.jpg',
  id: 'brand-1',
  label: 'Acme',
} as CreatorProfileLayoutProps['brand'];

function renderLayout(overrides: Partial<CreatorProfileLayoutProps> = {}) {
  return render(
    <CreatorProfileLayout
      active={null}
      brand={brand}
      counts={{ articles: 0, images: 0, posts: 3, videos: 0 }}
      handle="acme"
      {...overrides}
    >
      <p>Posts</p>
    </CreatorProfileLayout>,
  );
}

describe('CreatorProfileLayout', () => {
  it('runs the banner behind the top, then the header, on the profile itself', () => {
    renderLayout();

    const banner = screen.getByRole('img', { name: 'Acme banner' });
    const header = screen.getByTestId('header');

    expect(banner.compareDocumentPosition(header)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(
      screen.queryByRole('navigation', { name: 'Profile sections' }),
    ).toBeNull();
  });

  it('opens with the header when the creator has no banner', () => {
    renderLayout({ brand: { ...brand, bannerUrl: null } });

    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByTestId('header')).toBeVisible();
  });

  it('adds the tabs under the header in a kind view', () => {
    renderLayout({ active: 'posts' });

    const header = screen.getByTestId('header');
    const tabs = screen.getByRole('navigation', { name: 'Profile sections' });

    expect(header.compareDocumentPosition(tabs)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('hands the filter to the tabs, not to the content below them', () => {
    renderLayout({
      active: 'posts',
      filter: <button type="button">Filters</button>,
    });

    const tabs = screen.getByRole('navigation', { name: 'Profile sections' });
    const filters = screen.getByRole('button', { name: 'Filters' });

    expect(tabs.parentElement).toContainElement(filters);
  });
});
