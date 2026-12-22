// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FormCheckbox } from '@ui/primitives/checkbox.form';
import { useForm } from 'react-hook-form';
import { describe, expect, it } from 'vitest';

function CheckboxForm({ onSubmit }: { onSubmit: (value: boolean) => void }) {
  const { control, handleSubmit } = useForm<{ terms: boolean }>({
    defaultValues: { terms: false },
  });
  return (
    <form onSubmit={handleSubmit((values) => onSubmit(values.terms))}>
      <FormCheckbox aria-label="Accept terms" control={control} name="terms" />
      <button type="submit">Save</button>
    </form>
  );
}

describe('FormCheckbox', () => {
  it('writes the checked value to a react-hook-form field', async () => {
    const submitted: boolean[] = [];
    render(<CheckboxForm onSubmit={(value) => submitted.push(value)} />);

    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Accept terms' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(submitted).toEqual([true]);
  });
});
