import { fireEvent, render, screen } from '@testing-library/react';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import DateRangePicker from './date-range-picker';
import { TopbarSlotContext } from './topbar-slot.context';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../apps/web/tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

describe('DateRangePicker', () => {
  it('keeps quick ranges inside the calendar popover', () => {
    const onChange = vi.fn();
    render(<DateRangePicker onChange={onChange} />);

    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(
      screen.queryByRole('group', { name: 'Quick date ranges' }),
    ).toBeNull();

    fireEvent.click(screen.getByRole('button'));

    expect(
      screen.getByRole('group', { name: 'Quick date ranges' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));

    expect(onChange).toHaveBeenCalledTimes(1);
    const range = onChange.mock.calls[0][0];
    expect(range.endDate.getTime() - range.startDate.getTime()).toBe(
      29 * 24 * 60 * 60 * 1000,
    );
    expect(
      screen.queryByRole('group', { name: 'Quick date ranges' }),
    ).toBeNull();
  });

  it('ends a quick range today when the report shows the partial day', () => {
    const onChange = vi.fn();
    render(<DateRangePicker includeToday onChange={onChange} />);

    fireEvent.click(screen.getByRole('button'));
    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));

    const today = new Date();
    expect(onChange.mock.calls[0][0].endDate.toISOString()).toBe(
      new Date(
        Date.UTC(
          today.getUTCFullYear(),
          today.getUTCMonth(),
          today.getUTCDate(),
        ),
      ).toISOString(),
    );
  });

  describe('custom range', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('stays open after the first day and applies the range on the second', () => {
      vi.useFakeTimers({
        now: new Date('2026-11-02T12:00:00Z'),
        toFake: ['Date'],
      });
      const onChange = vi.fn();
      render(<DateRangePicker onChange={onChange} />);

      fireEvent.click(screen.getByRole('button'));
      fireEvent.click(screen.getByRole('button', { name: /October 5th/ }));

      expect(onChange).not.toHaveBeenCalled();
      expect(
        screen.getByRole('group', { name: 'Quick date ranges' }),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /October 9th/ }));

      expect(onChange).toHaveBeenCalledTimes(1);
      const range = onChange.mock.calls[0][0];
      expect(range.startDate.toISOString()).toBe('2026-10-05T00:00:00.000Z');
      expect(range.endDate.toISOString()).toBe('2026-10-09T00:00:00.000Z');
      expect(
        screen.queryByRole('group', { name: 'Quick date ranges' }),
      ).toBeNull();
      expect(screen.getByRole('button')).toHaveTextContent(
        'Oct 5 - Oct 9, 2026',
      );
    });

    it('orders the range when the second day is earlier than the first', () => {
      vi.useFakeTimers({
        now: new Date('2026-11-02T12:00:00Z'),
        toFake: ['Date'],
      });
      const onChange = vi.fn();
      render(<DateRangePicker onChange={onChange} />);

      fireEvent.click(screen.getByRole('button'));
      fireEvent.click(screen.getByRole('button', { name: /October 20th/ }));
      fireEvent.click(screen.getByRole('button', { name: /October 12th/ }));

      const range = onChange.mock.calls[0][0];
      expect(range.startDate.toISOString()).toBe('2026-10-12T00:00:00.000Z');
      expect(range.endDate.toISOString()).toBe('2026-10-20T00:00:00.000Z');
    });
  });

  describe('quick ranges after a daylight-saving change', () => {
    const originalTimeZone = process.env.TZ;

    beforeAll(() => {
      process.env.TZ = 'America/New_York';
    });

    afterAll(() => {
      process.env.TZ = originalTimeZone;
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('covers seven UTC days when the week spans the change', () => {
      vi.useFakeTimers({
        now: new Date('2026-11-06T00:06:00Z'),
        toFake: ['Date'],
      });
      const onChange = vi.fn();
      render(<DateRangePicker onChange={onChange} />);

      expect(screen.getByRole('button')).toHaveTextContent(
        'Oct 30 - Nov 5, 2026',
      );

      fireEvent.click(screen.getByRole('button'));
      fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));

      const range = onChange.mock.calls[0][0];
      expect(range.startDate.toISOString()).toBe('2026-10-07T00:00:00.000Z');
      expect(range.endDate.toISOString()).toBe('2026-11-05T00:00:00.000Z');
    });
  });

  it('reads as the chosen range on a quiet button in the top bar', () => {
    render(
      <TopbarSlotContext.Provider value={{ element: null }}>
        <DateRangePicker onChange={vi.fn()} />
      </TopbarSlotContext.Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
    fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));

    expect(
      screen.getByRole('button', { name: 'Last 30 days' }),
    ).toBeInTheDocument();
  });
});
