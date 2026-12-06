import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import Datepicker from './datepicker';

describe('Datepicker', () => {
  it('renders the placeholder instead of throwing when given an invalid date value', () => {
    render(<Datepicker aria-label="Launch date" value="not-a-valid-date" />);

    const trigger = screen.getByRole('button', { name: 'Launch date' });
    expect(trigger).toHaveTextContent('Select date');
    expect(trigger).not.toHaveClass('capitalize');
  });

  it('associates label, helpText, required state, and Radix popover ARIA directly with the button', () => {
    render(
      <Datepicker
        helpText="Choose when the campaign goes live."
        isRequired
        label="Start date"
      />,
    );

    const trigger = screen.getByRole('button', { name: /Start date/ });
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('aria-required', 'true');
    expect(trigger).toHaveAccessibleDescription(
      'Choose when the campaign goes live.',
    );

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveClass('z-[10002]');
  });

  it('opens on minDate month when no date is selected and selects a date cleanly', () => {
    const onChange = vi.fn();
    render(
      <Datepicker
        aria-label="Event date"
        minDate={new Date(2028, 4, 15)}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Event date' }));
    expect(
      screen.getByRole('button', { name: /May 14th, 2028/ }),
    ).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /May 20th, 2028/ }));

    expect(onChange).toHaveBeenCalledTimes(1);
    const selected: Date = onChange.mock.calls[0][0];
    expect(selected.getFullYear()).toBe(2028);
    expect(selected.getMonth()).toBe(4);
    expect(selected.getDate()).toBe(20);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays closed and non-interactive when isDisabled is true', () => {
    render(<Datepicker aria-label="Locked date" isDisabled />);

    const trigger = screen.getByRole('button', { name: 'Locked date' });
    expect(trigger).toBeDisabled();
    fireEvent.click(trigger);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
