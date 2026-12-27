import { render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHRISTMAS_EVENT, type DatedEvent } from './event-countdown';
import { EventCountdownTimer } from './event-countdown-timer';

// A fixed cutoff, so moving the real order deadline does not change these cases.
const EVENT: DatedEvent = {
  ...CHRISTMAS_EVENT,
  cutoff: '2026-12-23T11:00:00Z',
};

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
  return render(<EventCountdownTimer event={EVENT} labels={labels} />);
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

  it('holds the space of the badge before the clock starts', () => {
    const page = document.createElement('div');
    page.innerHTML = renderToString(
      <EventCountdownTimer event={EVENT} labels={labels} />,
    );
    const reserved = within(page).getByText('Only -- days left');
    expect(reserved.closest('[aria-hidden="true"]')).toHaveClass('invisible');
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

  it.each([
    ['before the last two weeks', '2026-11-20T09:00:00Z'],
    ['after the order cutoff', '2026-12-24T09:00:00Z'],
    ['after Christmas', '2026-12-27T09:00:00Z'],
  ])('keeps the space of the badge %s', (_, iso) => {
    renderTimerAt(iso);
    const reserved = screen.getByText('Only -- days left');
    expect(reserved.closest('[aria-hidden="true"]')).toHaveClass('invisible');
  });

  it('is hidden on the day', () => {
    const { container } = renderTimerAt('2026-12-25T12:00:00Z');
    expect(container).toBeEmptyDOMElement();
  });
});
