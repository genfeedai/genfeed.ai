import { AgentCompletionSummaryCard } from '@genfeedai/agent/components/AgentCompletionSummaryCard';
import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/moonrise/agent/t1',
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function buildCard(
  overrides: Partial<AgentUiActionOf<'completion_summary_card'>> = {},
): AgentUiActionOf<'completion_summary_card'> {
  return {
    id: 'summary-1',
    outcomeBullets: ['Cozy gaming', 'Desk setups'],
    primaryCta: { href: '/discovery/news', label: 'Open news' },
    summaryText: 'Two stories.',
    title: 'News for Moonrise',
    type: 'completion_summary_card',
    ...overrides,
  };
}

describe('AgentCompletionSummaryCard', () => {
  it('keeps a plain summary to one line with its own action', () => {
    render(<AgentCompletionSummaryCard action={buildCard()} />);

    expect(screen.queryByText('Desk setups')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open news' })).toBeVisible();
  });

  it('lists what it found at once, each with its own link', () => {
    render(
      <AgentCompletionSummaryCard
        action={buildCard({
          items: [
            {
              details: ['Coffee Weekly'],
              href: 'https://news.example/1',
              id: '1',
              title: 'A roaster opens',
            },
            {
              href: '/publishing/approvals/r/2',
              id: '2',
              platform: 'twitter',
              title: 'We rewrote the menu',
            },
          ],
          outcomeBullets: undefined,
        })}
      />,
    );

    expect(
      screen.getByRole('link', { name: 'A roaster opens' }),
    ).toHaveAttribute('href', 'https://news.example/1');
    expect(screen.getByText('Coffee Weekly')).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'We rewrote the menu' }),
    ).toHaveAttribute('href', '/acme/moonrise/publishing/approvals/r/2');
  });

  it('shows an item without a link when its address is not a web address', () => {
    render(
      <AgentCompletionSummaryCard
        action={buildCard({
          items: [{ href: 'javascript:alert(1)', id: '1', title: 'Unsafe' }],
        })}
      />,
    );

    expect(screen.getByText('Unsafe')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Unsafe' })).toBeNull();
  });
});
