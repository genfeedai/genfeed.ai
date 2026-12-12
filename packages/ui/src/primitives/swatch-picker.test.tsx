// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SwatchPicker } from '@ui/primitives/swatch-picker';
import { TooltipProvider } from '@ui/primitives/tooltip';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';

type PickerProps = ComponentProps<typeof SwatchPicker>;

function renderPicker(props: Partial<PickerProps> = {}) {
  const onChange = vi.fn();
  render(
    <TooltipProvider>
      <SwatchPicker
        aria-label="Color"
        colors={['#FF0000', '#00ff00']}
        onChange={onChange}
        {...props}
      />
    </TooltipProvider>,
  );
  return { onChange };
}

describe('SwatchPicker', () => {
  it('names the group and each color', () => {
    renderPicker();

    expect(
      screen.getByRole('radiogroup', { name: 'Color' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByRole('radio', { name: '#FF0000' })).toHaveStyle({
      backgroundColor: '#FF0000',
    });
  });

  it('checks the current value whatever its case', () => {
    renderPicker({ value: '#ff0000' });

    expect(screen.getByRole('radio', { name: '#FF0000' })).toBeChecked();
    expect(screen.getByRole('radio', { name: '#00ff00' })).not.toBeChecked();
  });

  it('checks nothing for a color outside the list', () => {
    renderPicker({ value: '#123456' });

    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).not.toBeChecked();
    }
  });

  it('reports the pressed color', async () => {
    const { onChange } = renderPicker();

    await userEvent.click(screen.getByRole('radio', { name: '#00ff00' }));

    expect(onChange).toHaveBeenCalledWith('#00ff00');
  });

  it('uses the option label over its value', () => {
    renderPicker({ colors: [{ label: 'Set color red', value: '#FF0000' }] });

    expect(
      screen.getByRole('radio', { name: 'Set color red' }),
    ).toBeInTheDocument();
  });

  it('takes a size and a shape', () => {
    renderPicker({ shape: 'rounded', size: 'xl' });

    expect(screen.getByRole('radio', { name: '#FF0000' })).toHaveClass(
      'size-6',
      'rounded-sm',
    );
  });

  it('does not report a press while disabled', async () => {
    const { onChange } = renderPicker({ isDisabled: true });

    await userEvent.click(screen.getByRole('radio', { name: '#00ff00' }));

    expect(onChange).not.toHaveBeenCalled();
  });
});
