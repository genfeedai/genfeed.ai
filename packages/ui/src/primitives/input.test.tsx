// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Input } from '@ui/primitives/input';
import { useState } from 'react';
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
    <Input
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
      <Input aria-label="Title" control={control} name="title" />
      <button type="submit">Save</button>
    </form>
  );
}

function StatefulInput() {
  const [name, setName] = useState('Ada');

  return (
    <>
      <Input
        aria-label="Name"
        onChange={(event) => setName(event.target.value)}
        value={name}
      />
      <output>{name}</output>
    </>
  );
}

describe('Input', () => {
  it('shows what a person types in a state-controlled input', async () => {
    const user = userEvent.setup();
    render(<StatefulInput />);

    await user.type(screen.getByRole('textbox', { name: 'Name' }), ' Lovelace');

    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue(
      'Ada Lovelace',
    );
    expect(screen.getByRole('status')).toHaveTextContent('Ada Lovelace');
  });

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

  it('keeps a checkbox input checkable', async () => {
    const user = userEvent.setup();
    render(<Input aria-label="Agree" type="checkbox" />);

    await user.click(screen.getByRole('checkbox', { name: 'Agree' }));

    expect(screen.getByRole('checkbox', { name: 'Agree' })).toBeChecked();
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

describe('Input size and variant', () => {
  it('keeps a numeric size as the native attribute', () => {
    render(<Input aria-label="Code" size={6} />);

    expect(screen.getByRole('textbox')).toHaveAttribute('size', '6');
  });

  it('keeps the 32px field by default', () => {
    render(<Input aria-label="Default" />);

    const input = screen.getByRole('textbox', { name: 'Default' });
    expect(input).toHaveClass(
      'h-8',
      'px-3',
      'text-base',
      'md:text-sm',
      'border',
      'rounded-md',
    );
    expect(input).not.toHaveAttribute('size');
    expect(input).not.toHaveAttribute('variant');
  });

  it('tightens type for sm and steps up to 40px for lg', () => {
    render(
      <>
        <Input aria-label="Small" size="sm" />
        <Input aria-label="Large" size="lg" />
      </>,
    );

    expect(screen.getByRole('textbox', { name: 'Small' })).toHaveClass(
      'h-8',
      'px-2',
      'text-base',
      'md:text-xs',
    );
    const large = screen.getByRole('textbox', { name: 'Large' });
    expect(large).toHaveClass('h-10', 'text-base', 'md:text-base');
    expect(large).not.toHaveClass('h-8', 'md:text-sm');
  });

  it('is a 44px tap target below md for the touch size', () => {
    render(<Input aria-label="Email" size="touch" />);

    const input = screen.getByRole('textbox', { name: 'Email' });
    expect(input).toHaveClass('h-11', 'md:h-8', 'text-base');
    expect(input).not.toHaveClass('h-8');
  });

  it('drops the border and fill for the bare variant', () => {
    render(<Input aria-label="Bare" variant="bare" />);

    const input = screen.getByRole('textbox', { name: 'Bare' });
    expect(input).toHaveClass(
      'border-0',
      'bg-transparent',
      'shadow-none',
      'rounded-none',
    );
    expect(input).not.toHaveClass('bg-tertiary', 'rounded-md');
  });
});
