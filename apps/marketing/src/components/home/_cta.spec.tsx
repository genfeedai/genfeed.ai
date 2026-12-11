import { render, screen } from '@testing-library/react';
import HomeCTA from '@web-components/home/_cta';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apps: {
      app: 'https://app.genfeed.ai',
    },
  },
}));

describe('HomeCTA', () => {
  it('closes on the one sign-up action', () => {
    render(<HomeCTA />);

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: /start with one brief/i,
      }),
    ).toBeInTheDocument();
    expect(
      [...document.querySelectorAll('button, a')].map((link) =>
        link.textContent?.trim(),
      ),
    ).toEqual(['Start for $5', 'See pricing']);
    expect(screen.getByRole('link', { name: 'Start for $5' })).toHaveAttribute(
      'href',
      'https://app.genfeed.ai/sign-up',
    );
    expect(screen.getByTestId('home-price-line')).toHaveTextContent(
      'Pay $5, get $10 worth of credits.',
    );
    expect(screen.queryByText(/demo/i)).not.toBeInTheDocument();
  });
});
