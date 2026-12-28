import { AgentCompletionSummaryCard } from '@genfeedai/agent/components/AgentCompletionSummaryCard';
import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/moonrise/agent/t1',
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams('keep=1'),
}));

function buildCard(id: string): AgentUiActionOf<'completion_summary_card'> {
  return {
    id,
    outcomeBullets: ['Cozy gaming', 'Desk setups'],
    primaryCta: {
      href: '/discovery/trends?source=trends',
      label: 'Open trends',
    },
    summaryText: 'Two trends are rising.',
    title: 'TikTok trends loaded',
    type: 'completion_summary_card',
  };
}

describe('AgentCompletionSummaryCard', () => {
  beforeEach(() => {
    push.mockReset();
  });

  it('lists the trends at once and opens all of them over the conversation', () => {
    render(
      <AgentCompletionSummaryCard
        action={buildCard('trends-tiktok-1766150000000')}
      />,
    );

    expect(screen.getByText('Desk setups')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Open trends' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'See all' }));

    expect(push).toHaveBeenCalledTimes(1);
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
    'keeps the scoped Trends link for %s alongside the topic modal',
    (query) => {
      const action = buildCard('trends-tiktok-1766150000000');
      const href = `/discovery/trends?${query}`;
      render(
        <AgentCompletionSummaryCard
          action={{ ...action, primaryCta: { href, label: 'Open trends' } }}
        />,
      );
      expect(screen.getByRole('link', { name: 'Open trends' })).toHaveAttribute(
        'href',
        `/acme/moonrise${href}`,
      );
      expect(screen.getByRole('button', { name: 'See all' })).toBeVisible();
    },
  );

  it('keeps any other summary to one line with its own action', () => {
    render(<AgentCompletionSummaryCard action={buildCard('summary-1')} />);

    expect(screen.queryByText('Desk setups')).toBeNull();
    expect(screen.queryByRole('button', { name: 'See all' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Open trends' })).toBeVisible();
  });
});
