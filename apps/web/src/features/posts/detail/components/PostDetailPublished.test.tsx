import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PostDetailPublished from '@/features/posts/detail/components/PostDetailPublished';
import '@testing-library/jest-dom/vitest';

vi.mock('./PublishedPostPerformance', () => ({
  default: ({ postId }: { postId: string }) => (
    <section aria-label="Performance">Measured {postId}</section>
  ),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) =>
    ({
      performance: 'Performance',
      publishedThread: 'Published thread',
      deliveredDraftThread: 'Delivered draft',
    })[key] ?? key,
}));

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
