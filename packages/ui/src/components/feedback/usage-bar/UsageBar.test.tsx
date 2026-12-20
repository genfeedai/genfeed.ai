import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import UsageBar from './UsageBar';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('UsageBar', () => {
  it('shows the share used and the reset date of a plan', () => {
    render(
      <UsageBar
        direction="used"
        percent={27}
        resetAt="2027-01-12T00:00:00.000Z"
        status="healthy"
      />,
    );

    expect(screen.getByText('27% used')).toBeInTheDocument();
    expect(screen.getByText(/^Resets/)).toHaveTextContent('Resets Jan 12');
    expect(screen.getByRole('progressbar', { name: '27% used' })).toBeVisible();
    expect(screen.queryByText('Extra usage available')).not.toBeInTheDocument();
  });

  it('shows what is left, with no reset date, when nothing resets', () => {
    render(<UsageBar direction="left" percent={62} status="healthy" />);

    expect(screen.getByText('62% left')).toBeInTheDocument();
    expect(screen.queryByText(/Resets/)).not.toBeInTheDocument();
  });

  it('says extra usage is available without an amount', () => {
    render(
      <UsageBar
        direction="used"
        hasExtraUsage
        percent={100}
        status="healthy"
      />,
    );

    expect(screen.getByText('Extra usage available')).toBeInTheDocument();
  });

  it('draws no bar when there is no limit to compare with', () => {
    render(<UsageBar direction="left" percent={null} status="healthy" />);

    expect(screen.getByText('Usage available')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('warns in words when usage runs low and no share is known', () => {
    render(<UsageBar direction="left" percent={null} status="low" />);

    expect(screen.getByText('Usage running low')).toBeInTheDocument();
    expect(screen.queryByText('Usage available')).not.toBeInTheDocument();
  });
});
