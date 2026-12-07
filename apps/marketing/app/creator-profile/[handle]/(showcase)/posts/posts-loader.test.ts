import { beforeEach, describe, expect, it, vi } from 'vitest';

const findPublicPostsPage = vi.fn();
const findPublicArticlesPage = vi.fn();

vi.mock('@services/external/public.service', () => ({
  PublicService: {
    getInstance: () => ({ findPublicArticlesPage, findPublicPostsPage }),
  },
}));

import { getCreatorContentItems } from './posts-loader';

const post = {
  createdAt: '2026-12-04T21:59:00Z',
  description: '<p>Building an app stopped being the hard part.</p>',
  id: 'post-1',
  label: 'Distribution is the job',
  platform: 'devto',
  publishedAt: '2026-12-05T09:35:00Z',
};
const article = {
  category: 'Guides',
  id: 'article-1',
  label: 'The Frontier Tax',
  publishedAt: '2026-11-12T10:00:00Z',
  readingTime: 8,
  slug: 'the-frontier-tax',
  summary: 'What the newest models cost.',
};

describe('getCreatorContentItems', () => {
  beforeEach(() => {
    findPublicPostsPage.mockReset();
    findPublicArticlesPage.mockReset();
  });

  it('lists posts and articles together, newest first, each with its own link', async () => {
    findPublicPostsPage.mockResolvedValue({ items: [post] });
    findPublicArticlesPage.mockResolvedValue({ items: [article] });

    const items = await getCreatorContentItems('brand-new', 'shayla');

    expect(
      items.map(({ href, kind, title }) => ({ href, kind, title })),
    ).toEqual([
      {
        href: '/@shayla/posts/post-1',
        kind: 'post',
        title: 'Distribution is the job',
      },
      {
        href: '/@shayla/articles/the-frontier-tax',
        kind: 'article',
        title: 'The Frontier Tax',
      },
    ]);
    expect(items[0]).toMatchObject({
      category: 'Post · DEV',
      summary: 'Building an app stopped being the hard part.',
    });
    expect(items[1]).toMatchObject({ category: 'Guides', minutes: 8 });
  });

  it('still lists the posts when the articles cannot be loaded', async () => {
    findPublicPostsPage.mockResolvedValue({ items: [post] });
    findPublicArticlesPage.mockRejectedValue(new Error('down'));

    const items = await getCreatorContentItems('brand-partial', 'shayla');

    expect(items.map((item) => item.id)).toEqual(['post-1']);
  });

  it('gives a post that is only its title no summary', async () => {
    findPublicPostsPage.mockResolvedValue({
      items: [{ ...post, description: 'Just a title', label: undefined }],
    });
    findPublicArticlesPage.mockResolvedValue({ items: [] });

    const [item] = await getCreatorContentItems('brand-title', 'shayla');

    expect(item?.title).toBe('Just a title');
    expect(item?.summary).toBeUndefined();
  });
});
