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

    const NOVEMBER_2 = {
      now: new Date('2026-11-02T12:00:00Z'),
      toFake: ['Date'] as 'Date'[],
    };

    it('applies a custom range on Apply, not on the second day', () => {
      vi.useFakeTimers(NOVEMBER_2);
      const onChange = vi.fn();
      render(<DateRangePicker onChange={onChange} />);

      fireEvent.click(screen.getByRole('button'));
      fireEvent.click(screen.getByRole('button', { name: /October 5th/ }));

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
      expect(screen.getByText('Pick the last day')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /October 9th/ }));

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByText('5 days')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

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
      vi.useFakeTimers(NOVEMBER_2);
      const onChange = vi.fn();
      render(<DateRangePicker onChange={onChange} />);

      fireEvent.click(screen.getByRole('button'));
      fireEvent.click(screen.getByRole('button', { name: /October 20th/ }));
      fireEvent.click(screen.getByRole('button', { name: /October 12th/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

      const range = onChange.mock.calls[0][0];
      expect(range.startDate.toISOString()).toBe('2026-10-12T00:00:00.000Z');
      expect(range.endDate.toISOString()).toBe('2026-10-20T00:00:00.000Z');
    });

    it('discards a picked range on Cancel', () => {
      vi.useFakeTimers(NOVEMBER_2);
      const onChange = vi.fn();
      render(<DateRangePicker onChange={onChange} />);

      fireEvent.click(screen.getByRole('button'));
      fireEvent.click(screen.getByRole('button', { name: /October 5th/ }));
      fireEvent.click(screen.getByRole('button', { name: /October 9th/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByRole('button')).toHaveTextContent(
        'Oct 26 - Nov 1, 2026',
      );
    });

    it('marks every day of the picked range as selected, not only its ends', () => {
      vi.useFakeTimers(NOVEMBER_2);
      render(<DateRangePicker />);

      fireEvent.click(screen.getByRole('button'));
      fireEvent.click(screen.getByRole('button', { name: /October 5th/ }));
      fireEvent.click(screen.getByRole('button', { name: /October 9th/ }));

      const cell = (day: number) =>
        screen
          .getByRole('button', { name: new RegExp(`October ${day}`) })
          .closest('td');
      expect(cell(5)).toHaveAttribute('aria-selected', 'true');
      expect(cell(6)).toHaveAttribute('aria-selected', 'true');
      expect(cell(7)).toHaveAttribute('aria-selected', 'true');
      expect(cell(8)).toHaveAttribute('aria-selected', 'true');
      expect(cell(9)).toHaveAttribute('aria-selected', 'true');
      expect(cell(4)).not.toHaveAttribute('aria-selected');
      expect(cell(10)).not.toHaveAttribute('aria-selected');
      // The band must not use the popover's own surface colour.
      expect(cell(7)).toHaveClass('bg-accent');
      expect(cell(7)?.className).not.toContain('bg-muted');
    });

    it('draws only the first day while the second is still to be picked', () => {
      vi.useFakeTimers(NOVEMBER_2);
      render(<DateRangePicker />);

      fireEvent.click(screen.getByRole('button'));
      fireEvent.click(screen.getByRole('button', { name: /October 5th/ }));

      const selected = document.querySelectorAll('td[aria-selected="true"]');
      expect(selected).toHaveLength(1);
    });

    it('previews the range under the pointer while the second day is picked', () => {
      vi.useFakeTimers(NOVEMBER_2);
      render(<DateRangePicker />);

      fireEvent.click(screen.getByRole('button'));
      fireEvent.click(screen.getByRole('button', { name: /October 5th/ }));
      fireEvent.mouseEnter(screen.getByRole('button', { name: /October 8th/ }));

      const previewed = (day: number) =>
        screen
          .getByRole('button', { name: new RegExp(`October ${day}`) })
          .closest('td');
      expect(previewed(6)).toHaveClass('bg-accent/50');
      expect(previewed(8)).toHaveClass('bg-accent/50');
      expect(previewed(9)).not.toHaveClass('bg-accent/50');
    });
  });

  describe('named ranges', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('offers this month and last month', () => {
      vi.useFakeTimers({
        now: new Date('2026-11-18T12:00:00Z'),
        toFake: ['Date'],
      });
      const onChange = vi.fn();
      render(<DateRangePicker onChange={onChange} />);

      fireEvent.click(screen.getByRole('button'));
      fireEvent.click(screen.getByRole('button', { name: 'This month' }));
      expect(onChange.mock.calls[0][0].startDate.toISOString()).toBe(
        '2026-11-01T00:00:00.000Z',
      );
      expect(onChange.mock.calls[0][0].endDate.toISOString()).toBe(
        '2026-11-17T00:00:00.000Z',
      );

      fireEvent.click(screen.getByRole('button', { name: /Nov 1 - Nov 17/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Last month' }));
      expect(onChange.mock.calls[1][0].startDate.toISOString()).toBe(
        '2026-10-01T00:00:00.000Z',
      );
      expect(onChange.mock.calls[1][0].endDate.toISOString()).toBe(
        '2026-10-31T00:00:00.000Z',
      );
    });

    it('hides this month on the first of the month, when no day of it has passed', () => {
      vi.useFakeTimers({
        now: new Date('2026-12-01T12:00:00Z'),
        toFake: ['Date'],
      });
      render(<DateRangePicker />);

      fireEvent.click(screen.getByRole('button'));

      expect(screen.queryByRole('button', { name: 'This month' })).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Last month' }),
      ).toBeInTheDocument();
    });

    it('marks the preset whose range is shown', () => {
      vi.useFakeTimers({
        now: new Date('2026-11-18T12:00:00Z'),
        toFake: ['Date'],
      });
      render(<DateRangePicker />);

      fireEvent.click(screen.getByRole('button'));

      expect(screen.getByRole('button', { name: 'Last 7 days' })).toHaveClass(
        'bg-accent',
      );
      expect(
        screen.getByRole('button', { name: 'Last 7 days' }),
      ).toHaveAttribute('aria-pressed', 'true');
      expect(
        screen.getByRole('button', { name: 'Last 30 days' }),
      ).not.toHaveClass('bg-accent');
      expect(
        screen.getByRole('button', { name: 'Last 30 days' }),
      ).toHaveAttribute('aria-pressed', 'false');
    });
  });

  describe('accessibility, cross-year formatting, and navigation', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('attaches popover ARIA attributes directly onto the trigger button without capitalize', () => {
      render(<DateRangePicker />);

      const trigger = screen.getByRole('button');
      expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect(trigger).not.toHaveClass('capitalize');

      fireEvent.click(trigger);
      expect(trigger).toHaveAttribute('aria-expanded', 'true');
    });

    it('includes both years when a selected range spans across calendar years', () => {
      render(
        <DateRangePicker
          value={{
            endDate: new Date('2026-01-03T00:00:00.000Z'),
            startDate: new Date('2025-12-28T00:00:00.000Z'),
          }}
        />,
      );

      expect(screen.getByRole('button')).toHaveTextContent(
        'Dec 28, 2025 - Jan 3, 2026',
      );
    });

    it('previews the range on keyboard focus while the second day is being picked', () => {
      vi.useFakeTimers({
        now: new Date('2026-11-02T12:00:00Z'),
        toFake: ['Date'],
      });
      render(<DateRangePicker />);

      fireEvent.click(screen.getByRole('button'));
      fireEvent.click(screen.getByRole('button', { name: /October 5th/ }));
      fireEvent.focus(screen.getByRole('button', { name: /October 8th/ }));

      const previewed = (day: number) =>
        screen
          .getByRole('button', { name: new RegExp(`October ${day}`) })
          .closest('td');
      expect(previewed(6)).toHaveClass('bg-accent/50');
      expect(previewed(8)).toHaveClass('bg-accent/50');
    });

    it('opens on the selected historical month instead of snapping to the latest months', () => {
      vi.useFakeTimers({
        now: new Date('2026-11-02T12:00:00Z'),
        toFake: ['Date'],
      });
      render(
        <DateRangePicker
          value={{
            endDate: new Date('2026-08-10T00:00:00.000Z'),
            startDate: new Date('2026-08-05T00:00:00.000Z'),
          }}
        />,
      );

      fireEvent.click(screen.getByRole('button'));

      expect(
        screen.getByRole('button', { name: /August 5th, 2026/ }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /August 10th, 2026/ }),
      ).toBeInTheDocument();
    });

    it('does not open when isDisabled is true', () => {
      render(<DateRangePicker isDisabled />);

      const trigger = screen.getByRole('button');
      expect(trigger).toBeDisabled();
      fireEvent.click(trigger);
      expect(
        screen.queryByRole('group', { name: 'Quick date ranges' }),
      ).toBeNull();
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
});
