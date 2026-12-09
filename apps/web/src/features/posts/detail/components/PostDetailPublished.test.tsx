import { render, screen } from '@testing-library/react';
import { Eye } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import PostDetailPublished from '@/features/posts/detail/components/PostDetailPublished';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) =>
    ({
      performance: 'Performance',
      publishedThread: 'Published thread',
      tiktokInboxDraftThread: 'TikTok Inbox draft',
    })[key] ?? key,
}));

describe('PostDetailPublished', () => {
  it('shows the performance numbers above the published post', () => {
    render(
      <PostDetailPublished
        post={<div>live post</div>}
        stats={[
          { accent: 'text-primary', icon: Eye, label: 'Views', value: '1.2K' },
        ]}
      />,
    );

    expect(
      screen.getByRole('region', { name: 'Performance' }),
    ).toHaveTextContent('1.2K');
    expect(
      screen.getByRole('region', { name: 'Published thread' }),
    ).toHaveTextContent('live post');
  });

  it('nests the comments in the same section as the post', () => {
    render(
      <PostDetailPublished
        comments={<div>its comments</div>}
        post={<div>live post</div>}
        stats={[]}
      />,
    );

    const section = screen.getByRole('region', { name: 'Published thread' });
    expect(section).toHaveTextContent('live post');
    expect(section).toHaveTextContent('its comments');
  });

  it('leaves out the performance section when there are no numbers', () => {
    render(<PostDetailPublished post={<div>live post</div>} stats={[]} />);

    expect(
      screen.queryByRole('region', { name: 'Performance' }),
    ).not.toBeInTheDocument();
  });

  it('labels an Inbox delivery as a draft', () => {
    render(
      <PostDetailPublished isTikTokInboxDelivered post="clip" stats={[]} />,
    );

    expect(
      screen.getByRole('region', { name: 'TikTok Inbox draft' }),
    ).toHaveTextContent('clip');
  });
});
