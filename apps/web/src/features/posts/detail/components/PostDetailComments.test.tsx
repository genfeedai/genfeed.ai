import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PostDetailComments from '@/features/posts/detail/components/PostDetailComments';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) =>
    ({
      firstComment: 'First comment',
      label: 'Comments',
      reply: 'Reply',
    })[key] ?? key,
}));

vi.mock('@ui/time/DateText', () => ({
  default: ({ value }: { value: string }) => <span>{value}</span>,
}));

const author = {
  handle: '@GenfeedAI',
  name: 'Genfeed.ai',
  platform: 'twitter',
};

describe('PostDetailComments', () => {
  it('renders nothing for a post without comments', () => {
    const { container } = render(
      <PostDetailComments author={author} comments={[]} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('lists every comment as a row of one list, with the count above it', () => {
    render(
      <PostDetailComments
        author={author}
        comments={[
          { id: 'a', kind: 'reply', text: 'Try it now: genfeed.ai' },
          {
            date: '2026-12-07T16:12:00.000Z',
            id: 'b',
            kind: 'reply',
            text: 'Second',
          },
        ]}
      />,
    );

    const section = screen.getByRole('region', { name: 'Comments' });
    expect(within(section).getAllByRole('listitem')).toHaveLength(2);
    expect(section).toHaveTextContent('Comments 2');
    expect(section).toHaveTextContent('Try it now: genfeed.ai');
    expect(section).toHaveTextContent('2026-12-07T16:12:00.000Z');
  });

  it('labels a first comment as such and a thread reply as a reply', () => {
    render(
      <PostDetailComments
        author={author}
        comments={[
          { id: 'a', kind: 'first-comment', text: '#genfeed' },
          { id: 'b', kind: 'reply', text: 'More' },
        ]}
      />,
    );

    const [first, reply] = screen.getAllByTestId('post-detail-comment');
    expect(first).toHaveTextContent('First comment');
    expect(reply).toHaveTextContent('Reply');
  });
});
