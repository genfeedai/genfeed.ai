import { getLaunchPrice } from '@genfeedai/pricing';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import HomePricing from './_pricing';

vi.mock('@genfeedai/pricing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/pricing')>();
  return { ...actual, getLaunchPrice: vi.fn(actual.getLaunchPrice) };
});

describe('HomePricing', () => {
  it('returns to the monthly price without launch terms when the promotion ends', () => {
    vi.mocked(getLaunchPrice).mockReturnValue(null);
    try {
      render(<HomePricing />);
      expect(screen.getByText('$49/mo')).toBeInTheDocument();
      expect(screen.queryByText(/\$39/)).not.toBeInTheDocument();
    } finally {
      vi.mocked(getLaunchPrice).mockRestore();
    }
  });

  it.each([
    ['de', '$39/Monat', '12 Monate zu $39, danach $49'],
    ['fr', '$39/mois', '12 mois à $39, puis $49'],
  ] as const)('shows the offer and term in %s', (locale, amount, term) => {
    render(<HomePricing locale={locale} />);
    expect(screen.getByText(amount)).toBeInTheDocument();
    expect(screen.getByText(term)).toBeInTheDocument();
  });

  it('lists the five offers and discloses the Pro launch term', () => {
    render(<HomePricing />);

    expect(
      screen.getByRole('heading', { level: 2, name: 'What it costs' }),
    ).toBeInTheDocument();
    for (const label of [
      'Pay As You Go',
      'Creator',
      'Pro',
      'Scale',
      'Done with you',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.getByText('$39/mo')).toBeInTheDocument();
    expect(screen.getByText('12 months at $39, then $49')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'View all plans' }),
    ).toHaveAttribute('href', '/pricing');
  });
});
