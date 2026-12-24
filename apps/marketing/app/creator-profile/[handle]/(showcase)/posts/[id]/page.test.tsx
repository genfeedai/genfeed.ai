import type { Post } from '@models/content/post.model';
import type { Brand } from '@models/organization/brand.model';
import { EnvironmentService } from '@services/core/environment.service';
import { render, screen, within } from '@testing-library/react';
import { metaLineText } from '@ui/typography/meta-line.testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCreatorPost = vi.hoisted(() => vi.fn());

vi.mock('./post-loader', () => ({ getCreatorPost }));
vi.mock('../../creator-loader', () => ({
  getPublicReferralCode: async () => null,
}));
vi.mock('./related-posts', () => ({ default: () => null }));
vi.mock('@web-components/creator/CreatorPostMedia', () => ({
  default: () => null,
}));
vi.mock('@web-components/creator/CreatorPostMetrics', () => ({
  default: () => null,
}));
vi.mock('@web-components/creator/CopyLinkButton', () => ({
  default: () => null,
}));
vi.mock('@web-components/creator/MakeYourOwnBanner', () => ({
  default: () => null,
}));
vi.mock('@web-components/profile/ProfileSubscribe', () => ({
  default: () => null,
}));

const { default: CreatorPostPage, generateMetadata } = await import('./page');

async function renderPost(post: Partial<Post>) {
  getCreatorPost.mockResolvedValue({
    brand: { id: 'brand-1', label: 'Shayla', slug: 'shayla' } as Brand,
    handle: 'shayla',
    post: { id: 'post-1', ...post } as Post,
  });
  render(
    await CreatorPostPage({
      params: Promise.resolve({ handle: 'shayla', id: 'post-1' }),
    }),
  );
}

describe('CreatorPostPage', () => {
  it('shares a native video post under its own URL with the video thumbnail', async () => {
    const publishedAt = '2026-11-18T12:00:00Z';
    getCreatorPost.mockResolvedValue({
      brand: { bannerUrl: 'https://cdn.test/banner.jpg' },
      handle: 'sam',
      post: {
        id: 'post-1',
        platform: 'genfeed',
        description: 'My video',
        publishedAt,
        ingredients: [
          {
            id: 'clip',
            category: 'VIDEO',
            ingredientUrl: 'https://cdn.test/clip.mp4',
            thumbnailUrl: 'https://cdn.test/clip.jpg',
          },
          {
            id: 'still',
            category: 'IMAGE',
            ingredientUrl: 'https://cdn.test/still.jpg',
          },
        ],
      },
    });
    const meta = await generateMetadata({
      params: Promise.resolve({ handle: 'sam', id: 'post-1' }),
    });
    expect(meta.alternates?.canonical).toMatch(/\/@sam\/posts\/post-1$/);
    expect(meta.openGraph).toMatchObject({
      url: meta.alternates?.canonical,
      publishedTime: publishedAt,
      images: [{ url: 'https://cdn.test/clip.jpg' }],
    });
    expect(meta.twitter?.images).toEqual(['https://cdn.test/clip.jpg']);
  });

  it('shares an image post under its permanent picture address, never a signed link', async () => {
    getCreatorPost.mockResolvedValue({
      brand: { bannerUrl: 'https://cdn.test/banner.jpg' },
      handle: 'sam',
      post: {
        id: 'post-1',
        description: 'My picture',
        ingredients: [
          {
            id: 'still',
            category: 'IMAGE',
            ingredientUrl:
              'https://cdn.test/public/media/org/still.png?Expires=1&Signature=old',
          },
        ],
      },
    });
    const meta = await generateMetadata({
      params: Promise.resolve({ handle: 'sam', id: 'post-1' }),
    });
    const image = `${EnvironmentService.apps.website}/@sam/posts/post-1/media/still/1280.webp`;

    expect(meta.openGraph).toMatchObject({ images: [{ url: image }] });
    expect(meta.twitter?.images).toEqual([image]);
  });

  it('keeps an unavailable post out of search and returns a 404', async () => {
    getCreatorPost.mockResolvedValue(null);
    const props = { params: Promise.resolve({ handle: 'sam', id: 'post-1' }) };
    expect((await generateMetadata(props)).robots).toEqual({
      index: false,
      follow: false,
    });
    await expect(CreatorPostPage(props)).rejects.toThrow(/404/);
  });

  beforeEach(() => {
    getCreatorPost.mockReset();
  });

  it('keeps the author’s paragraphs instead of one flattened block', async () => {
    await renderPost({
      description: '<p>First paragraph.</p>\n\n<p>Second paragraph.</p>',
      label: 'A title',
    });

    const body = screen.getByTestId('post-body');
    const paragraphs = within(body).getAllByText(/paragraph\./);
    expect(paragraphs.map((node) => node.textContent)).toEqual([
      'First paragraph.',
      'Second paragraph.',
    ]);
  });

  it('splits a plain-text post into paragraphs on blank lines', async () => {
    await renderPost({
      description: 'One.\n\nTwo.',
      label: 'A title',
    });

    const body = screen.getByTestId('post-body');
    expect(
      within(body)
        .getAllByText(/\.$/)
        .map((node) => node.textContent),
    ).toEqual(['One.', 'Two.']);
  });

  it('keeps the headings of a long post and lists them in an outline', async () => {
    await renderPost({
      description:
        '<p>Intro.</p><h2>The loop I wanted</h2><p>Body.</p><h2>Try it</h2><p>Go.</p>',
      label: 'A long post',
    });

    const body = screen.getByTestId('post-body');
    expect(
      within(body)
        .getAllByRole('heading', { level: 2 })
        // Each heading carries a "#" anchor link after its text.
        .map((heading) => heading.textContent?.replace(/#$/, '')),
    ).toEqual(['The loop I wanted', 'Try it']);

    within(body).getByText('On this page', { selector: 'summary' }).click();
    const mobile = within(body).getByRole('navigation', {
      name: 'Post sections',
    });
    expect(
      within(mobile)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['#the-loop-i-wanted', '#try-it']);
    expect(
      within(body).queryByRole('link', { name: /apply this guide/i }),
    ).toBeNull();

    const outline = screen.getByRole('navigation', { name: 'On this page' });
    expect(
      within(outline)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['The loop I wanted', 'Try it']);
  });

  it('links the breadcrumb back to the profile and the posts page', async () => {
    await renderPost({ description: 'Some text', label: 'A title' });

    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(
      within(breadcrumb)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/@shayla', '/@shayla/posts']);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'A title',
    );
  });

  it('labels the post with the network it went out on', async () => {
    await renderPost({
      description: 'Some text',
      label: 'A title',
      platform: 'devto',
      postUrl: 'https://dev.to/x/a-title',
    } as Partial<Post>);

    expect(screen.getByText(metaLineText('Post · DEV'))).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /view on dev/i }).getAttribute('href'),
    ).toBe('https://dev.to/x/a-title');
  });

  it('leaves out the article guide bar', async () => {
    await renderPost({ description: '<p>Some text</p>', label: 'A title' });

    expect(screen.queryByText(/apply this guide/i)).toBeNull();
    expect(screen.queryByText(/explore this article/i)).toBeNull();
  });

  it('does not repeat the title as a body when the post is only its title', async () => {
    await renderPost({ description: 'Just a title', label: undefined });

    expect(screen.queryByTestId('post-body')).toBeNull();
  });
});
