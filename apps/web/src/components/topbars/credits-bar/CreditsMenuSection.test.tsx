import type { UsageShare } from '@genfeedai/props/ui/feedback/usage-bar.props';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CreditsMenuSection from './CreditsMenuSection';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const OUT_MESSAGE = 'Top up to keep generating and running workflows.';
const LOW_MESSAGE = 'Top up so generations and automations do not get blocked.';

const planUsage: UsageShare = {
  direction: 'used',
  hasExtraUsage: false,
  percent: 27,
  resetAt: '2026-11-01T12:00:00.000Z',
  status: 'healthy',
};

function renderSection(usage: UsageShare, isLoading = false) {
  return render(
    <CreditsMenuSection
      billingHref="/test-org/~/settings/credits"
      isLoading={isLoading}
      usage={usage}
      visibleProviderSegments={[]}
    />,
  );
}

function expectSeverity(severity: string) {
  expect(screen.getByTestId('account-credits')).toHaveAttribute(
    'data-severity',
    severity,
  );
}

describe('CreditsMenuSection', () => {
  // The reset date drops its year only within the current year.
  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date('2026-10-20T12:00:00.000Z'),
      toFake: ['Date'],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the share of the plan used, its reset date and extra usage', () => {
    renderSection({ ...planUsage, hasExtraUsage: true });

    expectSeverity('healthy');
    expect(
      screen.getByRole('progressbar', { name: '27% used' }),
    ).toHaveAttribute('aria-valuenow', '27');
    expect(screen.getByText(/^Resets/)).toHaveTextContent(/Nov/);
    expect(screen.getByText('Extra usage available')).toBeInTheDocument();
    expect(screen.queryByText(LOW_MESSAGE)).not.toBeInTheDocument();
  });

  it('shows no reset date when nothing resets', () => {
    renderSection({
      ...planUsage,
      direction: 'left',
      percent: 64,
      resetAt: null,
    });

    expect(screen.getByText('64% left')).toBeInTheDocument();
    expect(screen.queryByText(/Resets/)).not.toBeInTheDocument();
  });

  it('warns when usage runs low', () => {
    renderSection({ ...planUsage, percent: 92, status: 'low' });

    expectSeverity('warning');
    expect(screen.getByText(LOW_MESSAGE)).toBeInTheDocument();
  });

  it('says how much of the limit is used and when it resets', () => {
    renderSection({
      ...planUsage,
      percent: 92,
      period: 'month',
      status: 'low',
    });

    expect(
      screen.getByText(
        "You've used 92% of your monthly limit. It resets Nov 1.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(LOW_MESSAGE)).not.toBeInTheDocument();
  });

  it('highlights used-up usage and keeps Buy credits reachable', () => {
    renderSection({ ...planUsage, percent: 100, status: 'empty' });

    expectSeverity('critical');
    expect(screen.getByText(OUT_MESSAGE)).toBeInTheDocument();
    expect(screen.getByTestId('account-credits-buy')).toHaveAttribute(
      'href',
      '/test-org/~/settings/credits',
    );
    expect(screen.getByText('Buy credits')).toBeInTheDocument();
  });

  it('stays neutral while loading instead of flashing used-up usage', () => {
    renderSection({ ...planUsage, percent: null, status: 'unknown' }, true);

    expectSeverity('loading');
    expect(screen.getByText('Loading usage…')).toBeInTheDocument();
    expect(screen.queryByText(OUT_MESSAGE)).not.toBeInTheDocument();
  });

  it('keeps unavailable usage neutral and hides the bar', () => {
    renderSection({ ...planUsage, percent: null, status: 'unknown' });

    expectSeverity('unavailable');
    expect(screen.getByText('Usage unavailable')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });
});
