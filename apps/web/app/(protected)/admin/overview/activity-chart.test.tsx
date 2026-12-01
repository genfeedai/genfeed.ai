import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import ActivityChart from './activity-chart';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

describe('Platform activity chart', () => {
  it('says so when the period has no activity, instead of drawing an empty plot', () => {
    render(<ActivityChart data={[]} isLoading={false} />);

    expect(screen.getByText('No activity in this period')).toBeInTheDocument();
  });

  it('keeps the date range out of the card: the page owns it', () => {
    render(<ActivityChart data={[]} isLoading={false} />);

    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });
});
