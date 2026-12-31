import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import TermsPage from './terms-page';

vi.mock('@web-components/MarketingEntrance', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('@web-components/PageLayout', () => ({
  default: ({ children, title }: { children: ReactNode; title: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

describe('TermsPage opening section', () => {
  it('names the app and says who we, us and our refer to', () => {
    render(<TermsPage />);

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'About Genfeed and these terms',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/govern your use of Genfeed \(genfeed\.ai\)/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /“Genfeed”, “we”, “us” and “our” mean Decoders Labs Ltd, Malta/,
      ),
    ).toBeInTheDocument();
  });

  it('binds YouTube users to the YouTube Terms of Service', () => {
    render(<TermsPage />);

    expect(
      screen.getByText(/agree to be bound by the YouTube Terms of Service/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'YouTube Terms of Service' }),
    ).toHaveAttribute('href', 'https://www.youtube.com/t/terms');
  });

  it('gives Christmas films the refund window their page promises', () => {
    render(<TermsPage />);

    expect(
      screen.getByText(
        /Christmas films have a different window instead of the 14 days: write within 48 hours of delivery, or by 27 December if that is later/,
      ),
    ).toBeInTheDocument();
  });

  it('gives every other personal film the 14 days its page promises', () => {
    render(<TermsPage />);

    expect(
      screen.getByText(
        /Personal films are the exception: write to support@genfeed\.ai within 14 days of delivery/,
      ),
    ).toBeInTheDocument();
  });

  it('says plan usage resets at renewal and bought credits last 12 months', () => {
    render(<TermsPage />);

    expect(
      screen.getByText(
        /Usage included in a subscription resets at each renewal and does not carry over\..*Credits you buy separately are non-refundable but valid for 12 months/,
      ),
    ).toBeInTheDocument();
  });
});
