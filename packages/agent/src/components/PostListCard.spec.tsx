import { PostListCard } from '@genfeedai/agent/components/PostListCard';
import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.hoisted(() => vi.fn());

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../apps/web/tests/next-intl.stub'
  );

  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/moonrise/agent/t1',
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams('keep=1'),
}));

function buildCard(
  overrides: Partial<AgentUiActionOf<'post_list_card'>> = {},
): AgentUiActionOf<'post_list_card'> {
  return {
    description: 'Posts that did far better than usual.',
    emptyText: 'No post to show yet.',
    id: 'trends-tiktok-1766150000000',
    openings: [
      { creatorCount: 3, formula: 'How do you [task]?', multiple: 5.4 },
    ],
    posts: [
      {
        author: { handle: 'maya_builds' },
        id: 'out-1',
        impressions: 31_200,
        likes: 41,
        platform: 'twitter',
        source: 'outlier',
        title: 'How we dial in a new roast',
        views: 0,
      },
    ],
    primaryCta: {
      href: '/discovery/trends?source=trends',
      label: 'Open trends',
    },
    title: 'Trends on TikTok',
    topics: [{ label: 'Desk setups', platform: 'tiktok' }],
    type: 'post_list_card',
    ...overrides,
  };
}

describe('PostListCard', () => {
  beforeEach(() => {
    push.mockReset();
  });

  it('leads with the posts, then the topics and openings', () => {
    render(<PostListCard action={buildCard()} />);

    const row = within(screen.getByTestId('post-list-item'));
    expect(row.getByText('How we dial in a new roast')).toBeVisible();
    expect(screen.getByText('Desk setups')).toBeVisible();
    expect(
      screen.getByText(
        'How do you [task]? (3 creators, 5.4x their usual views)',
      ),
    ).toBeVisible();
  });

  it('never calls impressions views', () => {
    render(<PostListCard action={buildCard()} />);

    const row = within(screen.getByTestId('post-list-item'));
    expect(row.getByText('Impressions')).toBeVisible();
    expect(row.getByText('31.2k')).toBeVisible();
    expect(row.queryByText('Views')).toBeNull();
    expect(row.queryByText('0')).toBeNull();
  });

  it('opens all the topics over the conversation', () => {
    render(<PostListCard action={buildCard()} />);
    fireEvent.click(screen.getByRole('button', { name: 'See all' }));

    const { pathname, searchParams } = new URL(
      push.mock.calls[0]?.[0],
      'https://app.test',
    );
    expect(pathname).toBe('/acme/moonrise/agent/t1');
    expect(Object.fromEntries(searchParams)).toEqual({
      keep: '1',
      result: 'trends:tiktok',
    });
  });

  it.each(['source=outliers&niche=ai', 'source=trends&relevance=market'])(
    'keeps the scoped Trends link for %s',
    (query) => {
      const href = `/discovery/trends?${query}`;
      render(
        <PostListCard
          action={buildCard({ primaryCta: { href, label: 'Open trends' } })}
        />,
      );
      expect(screen.getByRole('link', { name: 'Open trends' })).toHaveAttribute(
        'href',
        `/acme/moonrise${href}`,
      );
    },
  );

  it('says what is missing when there is no post, and offers no topics for own posts', () => {
    render(
      <PostListCard
        action={buildCard({
          id: 'performance-1',
          openings: [],
          posts: [],
          topics: [],
        })}
      />,
    );

    expect(screen.getByText('No post to show yet.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'See all' })).toBeNull();
  });
});
