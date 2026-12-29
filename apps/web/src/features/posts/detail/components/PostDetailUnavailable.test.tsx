import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PostDetailUnavailable from './PostDetailUnavailable';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

describe('PostDetailUnavailable', () => {
  it('says the post is unavailable by default', () => {
    render(<PostDetailUnavailable kind="not-found" postsListHref="/posts" />);

    expect(
      screen.getByRole('heading', { name: "This post isn't available" }),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to posts' })).toHaveAttribute(
      'href',
      '/posts',
    );
  });

  it('takes its own wording when the page is not about a post', () => {
    render(
      <PostDetailUnavailable
        backLabel="Back to issues"
        description="It may have been deleted."
        kind="not-found"
        postsListHref="/posts"
        title="Content not found"
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'Content not found' }),
    ).toBeVisible();
    expect(screen.getByText('It may have been deleted.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to issues' })).toBeVisible();
  });
});
