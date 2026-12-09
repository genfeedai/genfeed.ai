import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CreatorFooter from './CreatorFooter';

describe('CreatorFooter', () => {
  it('links Made with Genfeed to the landing page with the owner referral code', () => {
    render(<CreatorFooter referralCode="frend2345xyz" />);

    expect(
      screen.getByRole('link', { name: 'Made with Genfeed' }),
    ).toHaveAttribute('href', '/?ref=frend2345xyz');
  });

  it('links Made with Genfeed to the plain landing page when the owner has no code', () => {
    render(<CreatorFooter />);

    expect(
      screen.getByRole('link', { name: 'Made with Genfeed' }),
    ).toHaveAttribute('href', '/');
  });

  it('has no Join Genfeed button and no link to sign-up', () => {
    render(<CreatorFooter referralCode="frend2345xyz" />);

    expect(
      screen.queryByRole('link', { name: 'Join Genfeed' }),
    ).not.toBeInTheDocument();
    expect(
      screen
        .getAllByRole('link')
        .some((link) => link.getAttribute('href')?.includes('sign-up')),
    ).toBe(false);
  });

  it('keeps one line of links so the page is not a crawl dead end', () => {
    render(<CreatorFooter />);

    const hrefs = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));

    expect(hrefs).toEqual([
      '/',
      '/pricing',
      'https://docs.genfeed.ai',
      '/terms',
      '/privacy',
    ]);
  });
});
