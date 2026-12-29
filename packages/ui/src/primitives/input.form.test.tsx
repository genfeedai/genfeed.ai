// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Input } from '@ui/primitives/input';
import { FormInput } from '@ui/primitives/input.form';
import { useForm } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';

// Class overrides only mean something with tailwind-merge; the shared setup
// replaces `cn` with a plain join.
vi.unmock('@genfeedai/helpers/formatting/cn/cn.util');

function RegisteredInputHarness() {
  const { register } = useForm<{ title: string }>({
    defaultValues: { title: '' },
  });

  return (
    <Input
      {...register('title')}
      isDisabled
      name="title"
      aria-label="Registered title"
      placeholder="Registered title"
    />
  );
}

function ControlledInputHarness() {
  const { control } = useForm<{ title: string }>({
    defaultValues: { title: '' },
  });

  return (
    <FormInput
      aria-label="Controlled title"
      control={control}
      isDisabled
      name="title"
      placeholder="Controlled title"
    />
  );
}

function EditableControlledInput({
  onSave,
}: {
  onSave: (title: string) => void;
}) {
  const { control, handleSubmit } = useForm<{ title: string }>({
    defaultValues: { title: 'Draft' },
  });

  return (
    <form onSubmit={handleSubmit((values) => onSave(values.title))}>
      <FormInput aria-label="Title" control={control} name="title" />
      <button type="submit">Save</button>
    </form>
  );
}

describe('FormInput', () => {
  it('submits the typed text from a controlled input', async () => {
    const user = userEvent.setup();
    const saved: string[] = [];
    render(<EditableControlledInput onSave={(title) => saved.push(title)} />);

    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Draft');
    await user.clear(screen.getByRole('textbox', { name: 'Title' }));
    await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Launch');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(saved).toEqual(['Launch']);
  });

  it('does not forward isDisabled to the DOM for registered inputs', () => {
    render(<RegisteredInputHarness />);

    const input = screen.getByRole('textbox', { name: 'Registered title' });

    expect(input).toBeDisabled();
    expect(input).not.toHaveAttribute('isDisabled');
    expect(input.className).toContain('bg-tertiary');
  });

  it('does not forward isDisabled to the DOM for controlled inputs', () => {
    render(<ControlledInputHarness />);

    const input = screen.getByRole('textbox', { name: 'Controlled title' });

    expect(input).toBeDisabled();
    expect(input).not.toHaveAttribute('isDisabled');
    expect(input.className).toContain('bg-tertiary');
  });
});
