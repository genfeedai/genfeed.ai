import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// Plain fields render on every page, so none of them may load the form library.
vi.mock('react-hook-form', () => {
  throw new Error('react-hook-form was loaded');
});

describe('plain form primitives', () => {
  it('render without loading react-hook-form', async () => {
    const { Checkbox } = await import('./checkbox');
    const { Input } = await import('./input');
    const { InputGroupInput } = await import('./input-group');
    const { default: RangeField } = await import('./range-field');
    const { SelectField } = await import('./select');
    const { Textarea } = await import('./textarea');

    render(
      <>
        <Checkbox aria-label="agree" />
        <Input aria-label="title" />
        <InputGroupInput aria-label="link" />
        <RangeField label="Volume" name="volume" />
        <SelectField label="Kind" name="kind">
          <option value="a">A</option>
        </SelectField>
        <Textarea aria-label="notes" />
      </>,
    );

    expect(screen.getByRole('textbox', { name: 'notes' })).toBeInTheDocument();
  });
});
