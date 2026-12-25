import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PostDetailPublished from '@/features/posts/detail/components/PostDetailPublished';
import '@testing-library/jest-dom/vitest';

vi.mock('./PublishedPostPerformance', () => ({
  default: ({ postId }: { postId: string }) => (
    <section aria-label="Performance">Measured {postId}</section>
  ),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

describe('PostDetailPublished', () => {
  it('shows the performance numbers above the published post', () => {
    render(<PostDetailPublished post={<div>live post</div>} postId="post-1" />);

    expect(
      screen.getByRole('region', { name: 'Performance' }),
    ).toHaveTextContent('Measured post-1');
    expect(
      screen.getByRole('region', { name: 'Published thread' }),
    ).toHaveTextContent('live post');
  });

  it('nests the comments in the same section as the post', () => {
    render(
      <PostDetailPublished
        comments={<div>its comments</div>}
        post={<div>live post</div>}
        postId="post-1"
      />,
    );

    const section = screen.getByRole('region', { name: 'Published thread' });
    expect(section).toHaveTextContent('live post');
    expect(section).toHaveTextContent('its comments');
  });

  it('keeps the reporting section available before metrics arrive', () => {
    render(<PostDetailPublished post={<div>live post</div>} postId="post-1" />);

    expect(
      screen.queryByRole('region', { name: 'Performance' }),
    ).toBeInTheDocument();
  });

  it('says when the network no longer had the post, and still shows its numbers', () => {
    render(
      <PostDetailPublished
        platform="instagram"
        post="clip"
        postId="post-1"
        removedAt="2026-12-24T12:00:00.000Z"
      />,
    );

    const notice = screen.getByRole('alert');
    expect(notice).toHaveTextContent('Deleted on Instagram');
    expect(notice).toHaveTextContent('December 24, 2026');
    expect(
      screen.getByRole('region', { name: 'Performance' }),
    ).toHaveTextContent('Measured post-1');
  });

  it('shows no notice for a post that is still on its network', () => {
    render(
      <PostDetailPublished
        platform="instagram"
        post="clip"
        postId="post-1"
        removedAt={null}
      />,
    );

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('labels a provider draft as a draft, not a published thread', () => {
    render(
      <PostDetailPublished
        isProviderDraftDelivered
        post="clip"
        postId="post-1"
      />,
    );

    expect(
      screen.getByRole('region', { name: 'Delivered draft' }),
    ).toHaveTextContent('clip');
  });
});
