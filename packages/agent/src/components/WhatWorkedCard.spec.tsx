import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { metaLineText } from '@ui/typography/meta-line.testing';
import { describe, expect, it, vi } from 'vitest';
import { WhatWorkedCard } from './WhatWorkedCard';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../apps/web/tests/next-intl.stub'
  );

  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/test-org/test-brand${path}`,
    orgHref: (path: string) => `/test-org/~${path}`,
  }),
}));

// The shared thumbnail fetches a real grant; here it only shows the item.
vi.mock('@ui/layouts/lightbox/LightboxMedia', () => ({
  LightboxThumbnail: ({ item }: { item: IIngredient }) => (
    <span data-ingredient={item.id} />
  ),
}));

function card(
  overrides: Partial<AgentUiActionOf<'what_worked_card'>> = {},
): AgentUiActionOf<'what_worked_card'> {
  return {
    id: 'what-worked-1',
    items: [
      {
        averageWatchSeconds: 11,
        id: 'post-1',
        media: { ingredientId: 'ing-1', kind: 'video' },
        platform: 'instagram',
        postedAt: '2026-11-20T10:00:00.000Z',
        saves: 1200,
        source: 'own',
        title: 'Three-step skincare reel',
        url: 'https://www.instagram.com/reel/abc',
        views: 48200,
      },
      {
        author: { handle: '@creator' },
        id: 'out-7',
        likes: 61_000,
        multiple: 8.4,
        platform: 'tiktok',
        postedAt: '2026-11-28T10:00:00.000Z',
        source: 'outlier',
        title: 'Morning routine in 15 seconds',
        url: 'https://www.tiktok.com/@a/video/1',
        views: 910000,
      },
    ],
    periodDays: 30,
    title: 'What worked',
    type: 'what_worked_card',
    ...overrides,
  };
}

describe('WhatWorkedCard', () => {
  it('shows each post with its numbers and where it came from', () => {
    render(<WhatWorkedCard action={card()} />);

    expect(screen.getByText('What worked · last 30 days')).toBeTruthy();
    const rows = screen.getAllByTestId('what-worked-item');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('Three-step skincare reel')).toBeTruthy();
    expect(
      within(rows[0]).getByText(metaLineText('Instagram · Posted Nov 20')),
    ).toBeTruthy();
    expect(within(rows[0]).getByText('48.2k')).toBeTruthy();
    expect(within(rows[0]).getByText('11s')).toBeTruthy();
    expect(within(rows[0]).getByText('1.2k')).toBeTruthy();
    expect(within(rows[1]).getByText('8.4x')).toBeTruthy();
    expect(
      within(rows[0])
        .getByText('Open on Instagram')
        .closest('a')
        ?.getAttribute('href'),
    ).toBe('https://www.instagram.com/reel/abc');
  });

  it('lists the brand posts and the posts of others under separate headings', () => {
    render(<WhatWorkedCard action={card()} />);

    const own = screen.getByRole('region', { name: 'Your best posts' });
    const others = screen.getByRole('region', { name: /^Other creators/ });
    expect(within(own).getAllByTestId('what-worked-item')).toHaveLength(1);
    expect(within(own).getByText('Three-step skincare reel')).toBeTruthy();
    expect(within(others).getAllByTestId('what-worked-item')).toHaveLength(1);
    expect(
      within(others).getByText('Morning routine in 15 seconds'),
    ).toBeTruthy();
  });

  it('shows no heading for a side with no posts', () => {
    const [own] = card().items;
    render(<WhatWorkedCard action={card({ items: [own] })} />);

    expect(screen.getAllByRole('region')).toHaveLength(1);
    expect(screen.queryByText(/^Other creators/)).toBeNull();
  });

  it('names the creator and leaves out counts the platform did not report', () => {
    render(<WhatWorkedCard action={card()} />);

    const outlier = screen.getAllByTestId('what-worked-item')[1];
    expect(outlier.textContent).toContain('@creator');
    expect(outlier.textContent).not.toContain('@@creator');
    expect(within(outlier).getByText('61.0k')).toBeTruthy();
    expect(within(outlier).queryByText('Unavailable')).toBeNull();
    expect(within(outlier).queryByText('Saves')).toBeNull();
    expect(within(outlier).queryByText('Comments')).toBeNull();
  });

  it('asks for an analysis by id without picking the post as the reference', () => {
    const onUiAction = vi.fn();
    render(<WhatWorkedCard action={card()} onUiAction={onUiAction} />);

    const outlier = screen.getAllByTestId('what-worked-item')[1];
    fireEvent.click(within(outlier).getByRole('button', { name: 'Analyze' }));

    const [name, payload] = onUiAction.mock.calls[0];
    expect(name).toBe('send_prompt');
    expect(payload.prompt).toContain('out-7');
    expect(payload.prompt).not.toContain('Morning routine');
    expect(within(outlier).queryByText('Reference')).toBeNull();
  });

  it('names the platform in the title when the read was for one', () => {
    render(<WhatWorkedCard action={card({ platform: 'instagram' })} />);

    expect(
      screen.getByText('What worked · last 30 days on Instagram'),
    ).toBeTruthy();
  });

  it('sends a prompt naming the pick by id and marks it as the reference', () => {
    const onUiAction = vi.fn();
    render(<WhatWorkedCard action={card()} onUiAction={onUiAction} />);

    const rows = screen.getAllByTestId('what-worked-item');
    fireEvent.click(
      within(rows[1]).getByRole('button', { name: 'Use as reference' }),
    );

    expect(onUiAction).toHaveBeenCalledTimes(1);
    const [name, payload] = onUiAction.mock.calls[0];
    expect(name).toBe('send_prompt');
    expect(payload.prompt).toContain(
      'the outlier post out-7 from the outlier library',
    );
    expect(payload.prompt).not.toContain('Morning routine');
    expect(within(rows[1]).getByText('Reference')).toBeTruthy();
    // One reference at a time: the other row's button is now off.
    expect(
      (
        within(rows[0]).getByRole('button', {
          name: 'Use as reference',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('says there is nothing to learn from and offers to carry on without a reference', () => {
    const onUiAction = vi.fn();
    render(
      <WhatWorkedCard action={card({ items: [] })} onUiAction={onUiAction} />,
    );

    const empty = screen.getByTestId('what-worked-empty');
    expect(within(empty).getByText('Nothing to learn from yet')).toBeTruthy();
    fireEvent.click(
      within(empty).getByRole('button', {
        name: 'Continue without a reference',
      }),
    );

    expect(onUiAction).toHaveBeenCalledWith('send_prompt', {
      prompt: expect.stringContaining('without a reference'),
    });
    expect(screen.queryByTestId('what-worked-item')).toBeNull();
  });

  it.each([
    ['with posts', card()],
    ['with nothing to show', card({ items: [] })],
  ])('links to the Analytics page %s', (_state, action) => {
    render(<WhatWorkedCard action={action} />);

    expect(
      screen.getByRole('link', { name: 'Open analytics' }).getAttribute('href'),
    ).toBe('/test-org/~/analytics/overview');
  });
});
