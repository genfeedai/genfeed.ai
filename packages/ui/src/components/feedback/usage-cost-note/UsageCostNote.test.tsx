import { render, screen } from '@testing-library/react';
import UsageCostNote from '@ui/feedback/usage-cost-note/UsageCostNote';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('UsageCostNote', () => {
  it('stays silent for an ordinary job', () => {
    const { container } = render(<UsageCostNote credits={5} remaining={100} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('gives a large job as a share, never as credits', () => {
    render(<UsageCostNote credits={84} remaining={200} />);
    expect(
      screen.getByText('Uses about 42% of your remaining usage'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/84|credit/i)).not.toBeInTheDocument();
  });

  it('says when there is not enough left', () => {
    render(<UsageCostNote credits={84} remaining={10} />);
    expect(screen.getByText('Not enough usage left')).toBeInTheDocument();
  });

  it('labels a guessed cost as an estimate', () => {
    const { rerender } = render(
      <UsageCostNote credits={84} isEstimate remaining={200} />,
    );
    expect(
      screen.getByText('Estimate: uses about 42% of your remaining usage'),
    ).toBeInTheDocument();

    rerender(<UsageCostNote credits={84} isEstimate remaining={10} />);
    expect(
      screen.getByText('Estimate: may use more than you have left'),
    ).toBeInTheDocument();
  });
});
