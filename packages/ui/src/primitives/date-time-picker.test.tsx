import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DateTimePicker from './date-time-picker';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../apps/web/tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

describe('DateTimePicker', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('emits midnight slots (12:00 AM - 12:45 AM) in non-UTC timezones instead of returning null', () => {
    const onChange = vi.fn();
    render(
      <DateTimePicker
        minDate={new Date('2026-11-04T12:00:00Z')}
        onChange={onChange}
        timezone="America/New_York"
        value="2026-11-05T15:00:00.000Z"
      />,
    );

    const timeTrigger = screen.getByRole('combobox', { name: 'Time' });
    fireEvent.click(timeTrigger);
    fireEvent.click(screen.getByRole('option', { name: '12:15 AM' }));

    // 2026-11-05 00:15 EST (UTC-5) === 2026-11-05T05:15:00.000Z
    expect(onChange).toHaveBeenCalled();
    const emitted = onChange.mock.calls.at(-1)?.[0];
    expect(emitted).toBeInstanceOf(Date);
    expect(emitted.toISOString()).toBe('2026-11-05T05:15:00.000Z');
  });

  it('clamps an earlier time when switching the selected date back to minDate', () => {
    const onChange = vi.fn();
    render(
      <DateTimePicker
        minDate={new Date('2026-11-05T14:20:00.000Z')}
        onChange={onChange}
        timezone="UTC"
        value="2026-11-06T08:00:00.000Z"
      />,
    );

    const dateTrigger = screen.getByRole('button', { name: 'Date' });
    fireEvent.click(dateTrigger);
    fireEvent.click(screen.getByRole('button', { name: /November 5th, 2026/ }));

    // Must clamp 08:00 up to 14:30 (next 15-min slot >= 14:20), never emit past 08:00.
    const emitted = onChange.mock.calls.at(-1)?.[0];
    expect(emitted).toBeInstanceOf(Date);
    expect(emitted.toISOString()).toBe('2026-11-05T14:30:00.000Z');
    expect(screen.getByRole('combobox', { name: 'Time' })).toHaveTextContent(
      '2:30 PM',
    );
  });

  it('rolls minDate after 23:45 onto the next calendar day instead of exposing past slots today', () => {
    const onChange = vi.fn();
    render(
      <DateTimePicker
        minDate={new Date('2026-11-05T23:50:00.000Z')}
        onChange={onChange}
        timezone="UTC"
        value="2026-11-05T23:45:00.000Z"
      />,
    );

    // Today (Nov 5) has no remaining future 15-minute slots, so only the existing
    // value stays in the list while past slots like 12:00 AM are NOT exposed.
    fireEvent.click(screen.getByRole('combobox', { name: 'Time' }));
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent('11:45 PM');
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: 'Escape',
    });

    // Calendar disables Nov 5 and starts selectable days at Nov 6.
    fireEvent.click(screen.getByRole('button', { name: 'Date' }));
    expect(
      screen.getByRole('button', { name: /November 5th, 2026/ }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: /November 6th, 2026/ }),
    ).toBeEnabled();
  });

  it('preserves non-15-minute existing values in the time dropdown in chronological order', () => {
    const onChange = vi.fn();
    render(
      <DateTimePicker
        minDate={new Date('2026-11-04T00:00:00.000Z')}
        onChange={onChange}
        timezone="UTC"
        value="2026-11-05T14:07:00.000Z"
      />,
    );

    const timeTrigger = screen.getByRole('combobox', { name: 'Time' });
    expect(timeTrigger).toHaveTextContent('2:07 PM');

    fireEvent.click(timeTrigger);
    const labels = screen
      .getAllByRole('option')
      .map((option) => option.textContent);
    const index200 = labels.indexOf('2:00 PM');
    const index207 = labels.indexOf('2:07 PM');
    const index215 = labels.indexOf('2:15 PM');
    expect(index207).toBeGreaterThan(index200);
    expect(index215).toBeGreaterThan(index207);
  });

  it('omits nonexistent DST spring-forward gap times and advances past them when switching dates', () => {
    const onChange = vi.fn();
    // 2026-03-08 is US spring-forward in America/New_York: 02:00-02:59 does not exist.
    render(
      <DateTimePicker
        minDate={new Date('2026-03-01T00:00:00.000Z')}
        onChange={onChange}
        timezone="America/New_York"
        value="2026-03-09T06:15:00.000Z"
      />,
    );

    // 2026-03-09 06:15Z is 02:15 EDT.
    expect(screen.getByRole('combobox', { name: 'Time' })).toHaveTextContent(
      '2:15 AM',
    );

    // Switch date to spring-forward day March 8 -> 2:15 AM doesn't exist, must advance to a valid slot.
    fireEvent.click(screen.getByRole('button', { name: 'Date' }));
    fireEvent.click(screen.getByRole('button', { name: /March 8th, 2026/ }));

    const emitted = onChange.mock.calls.at(-1)?.[0];
    expect(emitted).toBeInstanceOf(Date);

    // Open time dropdown on March 8: 2:00 AM .. 2:45 AM must not appear.
    fireEvent.click(screen.getByRole('combobox', { name: 'Time' }));
    expect(screen.queryByRole('option', { name: '2:00 AM' })).toBeNull();
    expect(screen.queryByRole('option', { name: '2:15 AM' })).toBeNull();
    expect(screen.queryByRole('option', { name: '2:30 AM' })).toBeNull();
    expect(screen.queryByRole('option', { name: '2:45 AM' })).toBeNull();
    expect(screen.getByRole('option', { name: '3:00 AM' })).toBeInTheDocument();
  });

  it('respects explicit ISO offsets when rendering in UTC', () => {
    render(
      <DateTimePicker
        minDate={null}
        onChange={vi.fn()}
        timezone="UTC"
        value="2026-11-05T10:00:00+02:00"
      />,
    );

    expect(screen.getByRole('combobox', { name: 'Time' })).toHaveTextContent(
      '8:00 AM',
    );
  });

  it('re-emits the wall-clock time in the new timezone when the timezone prop changes', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <DateTimePicker
        minDate={null}
        onChange={onChange}
        timezone="UTC"
        value="2026-11-05T15:00:00.000Z"
      />,
    );

    expect(onChange).not.toHaveBeenCalled();

    rerender(
      <DateTimePicker
        minDate={null}
        onChange={onChange}
        timezone="America/New_York"
        value="2026-11-05T15:00:00.000Z"
      />,
    );

    // Kept 15:00 wall-clock and re-emitted in America/New_York (EST = UTC-5 => 20:00Z).
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].toISOString()).toBe(
      '2026-11-05T20:00:00.000Z',
    );
  });

  it('wires group semantics, helpText descriptions, required state, and popover ARIA directly onto controls', () => {
    render(
      <DateTimePicker
        helpText="Posts publish in your brand timezone."
        isRequired
        label="Publish time"
        minDate={null}
        onChange={vi.fn()}
        timezone="Europe/Malta"
      />,
    );

    const group = screen.getByRole('group', { name: /Publish time/ });
    expect(group).toHaveAccessibleDescription(
      'Posts publish in your brand timezone.',
    );

    const dateButton = within(group).getByRole('button', { name: 'Date' });
    expect(dateButton).toHaveAttribute('aria-haspopup', 'dialog');
    expect(dateButton).toHaveAttribute('aria-expanded', 'false');
    expect(dateButton).toHaveAttribute('aria-required', 'true');
    expect(dateButton).toHaveAccessibleDescription(
      'Posts publish in your brand timezone.',
    );

    const timeButton = within(group).getByRole('combobox', { name: 'Time' });
    expect(timeButton).toBeDisabled();
    expect(timeButton).toHaveAttribute('aria-required', 'true');
    expect(timeButton).toHaveAccessibleDescription(
      'Posts publish in your brand timezone.',
    );
  });
});
