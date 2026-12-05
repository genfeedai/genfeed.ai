import type { Post } from '@models/content/post.model';
import type { Brand } from '@models/organization/brand.model';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCreatorPost = vi.hoisted(() => vi.fn());

vi.mock('./post-loader', () => ({ getCreatorPost }));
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
vi.mock('@web-components/profile/ProfileSubscribe', () => ({
  default: () => null,
}));

const { default: CreatorPostPage } = await import('./page');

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

  it('shows no breadcrumb above the post', async () => {
    await renderPost({ description: 'Some text', label: 'A title' });

    expect(
      screen.queryByRole('navigation', { name: /breadcrumb/i }),
    ).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'A title',
    );
  });

  it('does not repeat the title as a body when the post is only its title', async () => {
    await renderPost({ description: 'Just a title', label: undefined });

    expect(screen.queryByTestId('post-body')).toBeNull();
  });
});
