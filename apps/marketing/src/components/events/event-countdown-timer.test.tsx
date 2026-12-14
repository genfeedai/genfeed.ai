import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHRISTMAS_EVENT } from './event-countdown';
import { EventCountdownLink } from './event-countdown-link';
import { EventCountdownTimer } from './event-countdown-timer';

const labels = {
  daysLeft: 'Only {n} days left',
  lastCall: 'Last chance',
  late: 'Christmas is in',
  next: 'Christmas {year} is in',
  order: 'Order in time for Christmas Eve',
  units: { days: 'Days', hours: 'Hours', minutes: 'Min', seconds: 'Sec' },
};

const renderTimerAt = (iso: string) => {
  vi.setSystemTime(new Date(iso));
  return render(
    <EventCountdownTimer event={CHRISTMAS_EVENT} labels={labels} />,
  );
};

describe('EventCountdownTimer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('counts days to the cutoff and says how many are left', () => {
    renderTimerAt('2026-12-14T10:00:00Z');
    expect(screen.getByRole('timer')).toHaveAttribute(
      'data-countdown-phase',
      'closing',
    );
    expect(screen.getByText('Only 9 days left')).toBeInTheDocument();
    expect(
      screen.getByText('Order in time for Christmas Eve'),
    ).toBeInTheDocument();
  });

  it('turns to last call in the final 48 hours', () => {
    renderTimerAt('2026-12-22T19:00:00Z');
    expect(screen.getByText('Last chance')).toBeInTheDocument();
    expect(screen.getByText('16')).toBeInTheDocument();
  });

  it('counts to next year once Christmas is over', () => {
    renderTimerAt('2026-12-27T09:00:00Z');
    expect(screen.getByText('Christmas 2027 is in')).toBeInTheDocument();
    expect(screen.queryByText('Last chance')).not.toBeInTheDocument();
  });

  it('is hidden on the day', () => {
    const { container } = renderTimerAt('2026-12-25T12:00:00Z');
    expect(container).toBeEmptyDOMElement();
  });
});

describe('EventCountdownLink', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('links to the event in its last 30 days', () => {
    vi.setSystemTime(new Date('2026-12-14T10:00:00Z'));
    render(<EventCountdownLink />);
    expect(screen.getByRole('link')).toHaveAttribute('href', '/christmas');
    expect(screen.getByRole('timer')).toHaveTextContent('9d 01h 00m');
  });

  it('renders nothing once orders have closed', () => {
    vi.setSystemTime(new Date('2026-12-24T10:00:00Z'));
    const { container } = render(<EventCountdownLink />);
    expect(container).toBeEmptyDOMElement();
  });
});
