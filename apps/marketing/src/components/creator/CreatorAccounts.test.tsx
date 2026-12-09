import type { CreatorAccountsProps } from '@props/content/creator.props';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CreatorAccounts, { accountRows } from './CreatorAccounts';

const brand = {
  id: 'b1',
  socials: [
    {
      handle: 'vincentshipsit',
      platform: 'instagram',
      url: 'https://www.instagram.com/vincentshipsit',
    },
    {
      handle: 'vincent',
      platform: 'tiktok',
      url: 'https://www.tiktok.com/@vincent',
    },
  ],
} as unknown as CreatorAccountsProps['brand'];

function stubPhone(userAgent: string) {
  const assign = vi.fn();
  vi.stubGlobal('location', { assign });
  vi.stubGlobal('navigator', { userAgent });
  return assign;
}

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)';
const DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';

describe('CreatorAccounts', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps a crawlable web link on every account', () => {
    render(<CreatorAccounts brand={brand} handle="vincentshipsit" />);

    expect(
      screen
        .getByRole('link', { name: 'Instagram: @vincentshipsit' })
        .getAttribute('href'),
    ).toContain('https://www.instagram.com/vincentshipsit');
  });

  it('opens the Instagram app on a phone', () => {
    const assign = stubPhone(IPHONE);
    render(<CreatorAccounts brand={brand} handle="vincentshipsit" />);

    fireEvent.click(
      screen.getByRole('link', { name: 'Instagram: @vincentshipsit' }),
    );

    expect(assign.mock.calls).toEqual([
      ['instagram://user?username=vincentshipsit'],
    ]);
  });

  it('leaves the link alone on a desktop browser', () => {
    const assign = stubPhone(DESKTOP);
    render(<CreatorAccounts brand={brand} handle="vincentshipsit" />);

    fireEvent.click(
      screen.getByRole('link', { name: 'Instagram: @vincentshipsit' }),
    );

    expect(assign.mock.calls).toEqual([]);
  });

  it('leaves a network without an app address to its web link on a phone', () => {
    const assign = stubPhone(IPHONE);
    render(<CreatorAccounts brand={brand} handle="vincentshipsit" />);

    fireEvent.click(screen.getByRole('link', { name: 'TikTok: @vincent' }));

    expect(assign.mock.calls).toEqual([]);
  });

  it('shows each account as one logo button with no name or handle on it', () => {
    render(<CreatorAccounts brand={brand} handle="vincentshipsit" />);

    const link = screen.getByRole('link', {
      name: 'Instagram: @vincentshipsit',
    });
    expect(link).toHaveTextContent('');
    expect(link.querySelector('svg')).not.toBeNull();
    expect(link.className).toContain('w-full');
    expect(link.className).toContain('h-14');
    expect(link.className).toContain('justify-center');
  });

  it('gives a black-brand network the page text colour, so it shows on a dark page', () => {
    const x = {
      id: 'b1',
      socials: [
        { handle: 'acme', platform: 'twitter', url: 'https://x.com/acme' },
      ],
    } as unknown as CreatorAccountsProps['brand'];
    render(<CreatorAccounts brand={x} handle="acme" />);

    expect(screen.getByRole('link', { name: 'X: @acme' }).className).toContain(
      'bg-foreground',
    );
  });

  it('renders nothing without accounts', () => {
    const none = {
      id: 'b1',
      socials: [],
    } as unknown as CreatorAccountsProps['brand'];
    const { container } = render(
      <CreatorAccounts brand={none} handle="acme" />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});

describe('accountRows', () => {
  it.each([
    [1, [1]],
    [2, [2]],
    [3, [3]],
    [4, [2, 2]],
    [5, [3, 2]],
    [6, [3, 3]],
    [7, [3, 2, 2]],
    [8, [3, 3, 2]],
    [10, [3, 3, 2, 2]],
  ])('sets %i accounts in rows of %j', (count, rows) => {
    expect(accountRows(count)).toEqual(rows);
  });

  it('gives every button of a row the same width, whatever the count', () => {
    const socials = Array.from({ length: 5 }, (_, index) => ({
      handle: `account${index}`,
      platform: 'instagram',
      url: `https://www.instagram.com/account${index}`,
    }));
    const five = {
      id: 'b1',
      socials,
    } as unknown as CreatorAccountsProps['brand'];
    render(<CreatorAccounts brand={five} handle="acme" />);

    // Five accounts are three and two: thirds on the first row, halves on the second.
    const spans = screen.getAllByRole('listitem').map((item) => item.className);
    expect(spans).toEqual([
      'col-span-2',
      'col-span-2',
      'col-span-2',
      'col-span-3',
      'col-span-3',
    ]);
  });
});
