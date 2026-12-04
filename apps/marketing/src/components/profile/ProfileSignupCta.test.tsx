import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ProfileSignupCta, { getProfileSignupHref } from './ProfileSignupCta';

describe('ProfileSignupCta', () => {
  it('says it is the owner referral and carries the code', () => {
    render(<ProfileSignupCta handle="acme" referralCode="frend2345xyz" />);

    const link = screen.getByRole('link', {
      name: "Join Genfeed with @acme's referral",
    });
    const url = new URL(link.getAttribute('href') ?? '');

    expect(url.pathname).toBe('/sign-up');
    expect(url.searchParams.get('ref')).toBe('frend2345xyz');
  });

  it('lets the spot that holds it size the button', () => {
    render(<ProfileSignupCta className="w-full" handle="acme" />);

    const link = screen.getByRole('link', { name: 'Sign up to Genfeed' });

    expect(link).toHaveClass('w-full', 'overflow-hidden');
  });

  it('clips a long referral label inside the button', () => {
    render(
      <ProfileSignupCta
        handle="a-creator-with-a-very-long-handle"
        referralCode="frend2345xyz"
      />,
    );

    const link = screen.getByRole('link', {
      name: "Join Genfeed with @a-creator-with-a-very-long-handle's referral",
    });

    expect(link).toHaveClass('overflow-hidden');
    expect(link.querySelector('span')).toHaveClass('truncate');
  });

  it('still offers plain sign-up when the owner has no code', () => {
    render(<ProfileSignupCta handle="acme" referralCode={null} />);

    const link = screen.getByRole('link', { name: /sign up to genfeed/i });
    const url = new URL(link.getAttribute('href') ?? '');

    expect(url.pathname).toBe('/sign-up');
    expect(url.searchParams.has('ref')).toBe(false);
  });

  it('drops a malformed code instead of forwarding it', () => {
    const url = new URL(getProfileSignupHref('NOT A CODE!'));

    expect(url.searchParams.has('ref')).toBe(false);
  });
});
