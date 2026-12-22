import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import PostCharacterUsage from '@/components/posts/character-usage/PostCharacterUsage';
import type { PostCharacterUsageItem } from '@/props/posts/post-character-usage.props';

const items: PostCharacterUsageItem[] = [
  {
    accountLabel: 'Nevo David',
    id: 'cred-li',
    platform: 'linkedin',
    limit: 3000,
    platformLabel: 'LinkedIn',
    used: 50,
  },
  {
    accountLabel: 'GitHub20k',
    id: 'cred-fb',
    platform: 'facebook',
    limit: 63_206,
    platformLabel: 'Facebook',
    used: 50,
  },
];

describe('PostCharacterUsage', () => {
  it('shows used and limit for every channel', () => {
    render(<PostCharacterUsage items={items} />);

    expect(screen.getByText('Nevo David (LinkedIn)')).toBeInTheDocument();
    expect(screen.getByText('50/3,000')).toBeInTheDocument();
    expect(screen.getByText('50/63,206')).toBeInTheDocument();
  });

  it('counts an X post past 280 without a limit or an error', () => {
    render(
      <PostCharacterUsage
        items={[
          {
            ...items[0],
            limit: 25_000,
            platform: 'twitter',
            used: 281,
          } as PostCharacterUsageItem,
        ]}
      />,
    );

    expect(screen.getByText('281').className).not.toContain('text-destructive');
  });

  it('renders nothing when no channel is selected', () => {
    const { container } = render(<PostCharacterUsage items={[]} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('marks an over-limit channel as an error', () => {
    render(
      <PostCharacterUsage
        items={[
          { ...items[0], limit: 3000, used: 3001 } as PostCharacterUsageItem,
        ]}
      />,
    );

    expect(screen.getByText('3,001/3,000').className).toContain(
      'text-destructive',
    );
  });
});
