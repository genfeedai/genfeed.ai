import type { Brand } from '@models/organization/brand.model';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getPublicBrandBySlug = vi.hoisted(() => vi.fn());
const getCreatorContentItems = vi.hoisted(() => vi.fn());
const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
);

vi.mock('next/navigation', () => ({ notFound }));
vi.mock('../creator-loader', () => ({ getPublicBrandBySlug }));
vi.mock('./posts-loader', () => ({ getCreatorContentItems }));
vi.mock('@web-components/profile/ProfileSubscribe', () => ({
  default: () => null,
}));

const { default: CreatorPostsPage } = await import('./page');

const brand = { id: 'brand-1', label: 'Vincent', slug: 'vincentshipsit' };

describe('CreatorPostsPage', () => {
  beforeEach(() => {
    getPublicBrandBySlug.mockReset();
    getCreatorContentItems.mockReset();
    notFound.mockClear();
  });

  it('lists the creator’s posts and articles under the handle', async () => {
    getPublicBrandBySlug.mockResolvedValue(brand as Brand);
    getCreatorContentItems.mockResolvedValue([
      {
        category: 'Post · DEV',
        href: '/@vincentshipsit/posts/post-1',
        id: 'post-1',
        kind: 'post',
        minutes: 4,
        publishedAt: '2026-12-05T09:35:00Z',
        title: 'Distribution is the job',
      },
    ]);

    render(
      await CreatorPostsPage({
        params: Promise.resolve({ handle: 'vincentshipsit' }),
      }),
    );

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Posts by Vincent',
    );
    expect(
      screen
        .getByRole('link', { name: /Distribution is the job/ })
        .getAttribute('href'),
    ).toBe('/@vincentshipsit/posts/post-1');
  });

  it('says so when nothing is published yet', async () => {
    getPublicBrandBySlug.mockResolvedValue(brand as Brand);
    getCreatorContentItems.mockResolvedValue([]);

    render(
      await CreatorPostsPage({
        params: Promise.resolve({ handle: 'vincentshipsit' }),
      }),
    );

    expect(screen.getByText('Nothing to show here')).toBeTruthy();
  });

  it('answers a 404 for a handle with no public profile', async () => {
    getPublicBrandBySlug.mockResolvedValue(null);

    await expect(
      CreatorPostsPage({ params: Promise.resolve({ handle: 'nobody' }) }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
    expect(notFound).toHaveBeenCalled();
  });
});
