import * as animatedCounter from '@genfeedai/hooks/ui/use-animated-counter/use-animated-counter';
import { render, screen } from '@testing-library/react';
import { Users } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import pages from '../../../../../../apps/web/messages/en/pages';
import MetricCard, { MetricSummary } from './MetricCard';

describe('MetricCard', () => {
  it('renders label and value with consistent type', () => {
    render(<MetricCard label="Active runs" value="3" />);

    expect(screen.getByText('Active runs')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('renders the value first and the label under it', () => {
    render(<MetricCard label="Not posted" value="13" />);

    const value = screen.getByText('13');
    const label = screen.getByText('Not posted');
    expect(
      value.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it.each([
    ['accent', 'text-accent-foreground'],
    ['destructive', 'text-destructive'],
    ['success', 'text-success'],
    ['default', 'text-foreground'],
  ] as const)('paints a legible %s tone on the value', (tone, className) => {
    render(<MetricCard label="Metric" tone={tone} value="2" />);

    expect(screen.getByText('2').closest('p')).toHaveClass(className);
    expect(screen.getByText('2').closest('p')).not.toHaveClass('text-accent');
  });

  it('paints a legible accent icon chip using accent-foreground', () => {
    const { container } = render(
      <MetricCard icon={Users} label="Engagement" tone="accent" value="4.2%" />,
    );
    const chip = container.querySelector('[aria-hidden="true"]');

    expect(chip).toHaveClass('bg-accent', 'text-accent-foreground');
    expect(chip).not.toHaveClass('text-accent');
  });

  it('renders the inset appearance as a recessed tile', () => {
    render(<MetricCard appearance="inset" label="Total tags" value="4" />);

    expect(screen.getByTestId('metric-card')).toHaveAttribute(
      'data-appearance',
      'inset',
    );
    expect(screen.getByText('Total tags')).toBeInTheDocument();
  });

  it('hides trend when the prop is omitted or non-finite', () => {
    const { container, rerender } = render(
      <MetricCard label="Pending posts" value="9" />,
    );

    expect(container.textContent).not.toMatch(/%/);

    rerender(<MetricCard label="Pending posts" trend={Number.NaN} value="9" />);
    expect(container.textContent).not.toMatch(/NaN|%/);

    rerender(
      <MetricCard
        label="Pending posts"
        trend={Number.POSITIVE_INFINITY}
        value="9"
      />,
    );
    expect(container.textContent).not.toMatch(/Infinity|%/);
  });

  it('shows trend when a finite number is provided and normalizes negative zero', () => {
    const { rerender } = render(
      <MetricCard label="Users" value="6" trend={-5} />,
    );
    expect(screen.getByText('-5%')).toBeInTheDocument();

    rerender(<MetricCard label="Users" value="6" trend={0} />);
    expect(screen.getByText('0%')).toBeInTheDocument();

    rerender(<MetricCard label="Users" value="6" trend={-0.01} />);
    expect(screen.getByText('0%')).toHaveClass('text-muted-foreground');
    expect(screen.queryByText('-0%')).not.toBeInTheDocument();

    rerender(<MetricCard label="Users" value="6" trend={12} />);
    expect(screen.getByText('+12%')).toBeInTheDocument();
  });

  it('renders optional icon without requiring a different component', () => {
    render(<MetricCard label="Orgs" value="6" icon={Users} />);
    expect(screen.getByText('Orgs')).toBeInTheDocument();
  });

  it('keeps the label on screen and skeletons only the value while loading', () => {
    const { container } = render(
      <MetricCard icon={Users} isLoading label="Models" value="10" />,
    );

    expect(screen.getByText('Models')).toBeVisible();
    expect(screen.queryByText('10')).not.toBeInTheDocument();
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
      1,
    );
    expect(screen.getByTestId('metric-card')).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('announces a loading tile once, not once per skeleton', () => {
    const { container } = render(
      <MetricCard isLoading label="Models" value="10" />,
    );

    expect(container.querySelectorAll('[aria-busy="true"]')).toHaveLength(1);
  });

  it('drops the busy state and shows the value once it arrives', () => {
    const { rerender } = render(
      <MetricCard isLoading label="Models" value="10" />,
    );
    rerender(<MetricCard label="Models" value="10" />);

    expect(screen.getByText('10')).toBeInTheDocument();
    expect(screen.getByTestId('metric-card')).not.toHaveAttribute('aria-busy');
  });

  it('starts the counter only after the real value arrives', () => {
    const counter = vi.spyOn(animatedCounter, 'useAnimatedCounter');
    const { rerender } = render(
      <MetricCard isLoading label="Models" value="0" />,
    );
    expect(counter).not.toHaveBeenCalled();
    rerender(<MetricCard label="Models" value="42" />);
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(counter).toHaveBeenCalledWith(expect.objectContaining({ end: 42 }));
    counter.mockRestore();
  });

  it('renders inline appearance without a framed tile and announces loading state', () => {
    const { rerender } = render(
      <MetricCard appearance="inline" label="accounts" value="4" />,
    );

    const card = screen.getByTestId('metric-card');
    expect(card).toHaveAttribute('data-appearance', 'inline');
    expect(card).not.toHaveAttribute('aria-busy');
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByText('accounts')).toHaveClass('text-muted-foreground');

    rerender(
      <MetricCard appearance="inline" isLoading label="accounts" value="4" />,
    );
    expect(screen.getByTestId('metric-card')).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });
});

describe('MetricSummary', () => {
  it('joins metrics with separators', () => {
    render(
      <MetricSummary
        items={[
          { label: 'accounts', value: '4' },
          { label: 'healthy', value: '2' },
        ]}
      />,
    );

    // Spacing between value/label/separator comes from flex gaps, so the
    // text content itself carries no spaces.
    expect(screen.getByTestId('metric-summary')).toHaveTextContent(
      /4\s*accounts\s*·\s*2\s*healthy/,
    );
  });

  it('renders nothing when there are no items', () => {
    const { container } = render(<MetricSummary items={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});

it('preserves canonical metric identity through zero, loading and inline rendering', () => {
  const { container, rerender } = render(
    <NextIntlClientProvider locale="en" messages={{ pages }}>
      <MetricCard
        label="Percent Engagement"
        value="0%"
        analyticsMetric="engagementRate"
      />
    </NextIntlClientProvider>,
  );
  expect(
    screen.getByRole('button', { name: 'About Engagement rate' }),
  ).toBeInTheDocument();
  rerender(
    <NextIntlClientProvider locale="en" messages={{ pages }}>
      <MetricCard
        label="Percent Engagement"
        value="0%"
        analyticsMetric="engagementRate"
        isLoading
      />
    </NextIntlClientProvider>,
  );
  expect(
    container.querySelector('[aria-label="About Engagement rate"]'),
  ).toBeInTheDocument();
  rerender(
    <NextIntlClientProvider locale="en" messages={{ pages }}>
      <MetricCard
        appearance="inline"
        label="Likes"
        value="0"
        analyticsMetric="likes"
      />
    </NextIntlClientProvider>,
  );
  expect(
    screen.getByRole('button', { name: 'About Likes' }),
  ).toBeInTheDocument();
});

it('does not require an intl provider for generic unannotated cards', () => {
  render(<MetricCard label="Runs" value="0" />);
  expect(screen.queryByRole('button')).toBeNull();
});

it('scales the value down for the xs size', () => {
  render(<MetricCard label="Runs" size="xs" value="3" />);
  expect(screen.getByText('3').closest('p')).toHaveClass('text-lg');
});

it('centres the value row and label when align is center', () => {
  render(<MetricCard align="center" label="Runs" value="3" />);
  expect(screen.getByText('Runs')).toHaveClass('text-center');
  expect(screen.getByText('3').closest('p')?.parentElement).toHaveClass(
    'justify-center',
  );
});
