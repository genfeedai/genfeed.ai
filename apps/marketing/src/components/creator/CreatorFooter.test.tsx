import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CreatorFooter from './CreatorFooter';

describe('CreatorFooter', () => {
  it('links the Genfeed logo to the landing page with the owner referral code', () => {
    render(<CreatorFooter referralCode="frend2345xyz" />);

    expect(screen.getAllByRole('link')[0]?.getAttribute('href')).toBe(
      '/?ref=frend2345xyz',
    );
  });

  it('links the Genfeed logo to the plain landing page when the owner has no code', () => {
    render(<CreatorFooter />);

    expect(screen.getAllByRole('link')[0]?.getAttribute('href')).toBe('/');
  });

  it('offers Create your account, sign-up carrying the owner referral code', () => {
    render(<CreatorFooter referralCode="frend2345xyz" />);

    const signUp = screen.getByRole('link', { name: 'Create your account' });
    expect(signUp.getAttribute('href')).toContain('sign-up');
    expect(signUp.getAttribute('href')).toContain('frend2345xyz');
  });

  it('keeps every link the footer had, with the logo in line with them', () => {
    render(<CreatorFooter />);

    const hrefs = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));

    expect(hrefs.slice(0, 5)).toEqual([
      '/',
      '/pricing',
      'https://docs.genfeed.ai',
      '/terms',
      '/privacy',
    ]);
    // The logo and the four links share one row.
    const [logo, pricing] = screen.getAllByRole('link');
    expect(logo?.parentElement?.parentElement).toBe(pricing?.parentElement);
  });

  it('centres its content and shows the copyright line', () => {
    render(<CreatorFooter />);

    expect(screen.getByRole('navigation').className).toContain('items-center');
    expect(screen.getByRole('navigation').className).toContain('text-center');
    expect(
      screen.getByText(/GENFEED\.AI\. ALL RIGHTS RESERVED\./),
    ).toBeVisible();
  });
});
