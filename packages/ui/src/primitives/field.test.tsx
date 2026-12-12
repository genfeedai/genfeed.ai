import { render, screen } from '@testing-library/react';
import Field from '@ui/primitives/field';
import { describe, expect, it } from 'vitest';

describe('Field', () => {
  it('announces its error and links help, description and error to the control', () => {
    render(
      <Field
        htmlFor="email"
        label="Email"
        helpText="We never share it."
        description="Used for sign-in."
        error="Enter a valid email."
      >
        <input />
      </Field>,
    );

    const control = screen.getByLabelText('Email');
    expect(control).toHaveAttribute(
      'aria-describedby',
      'email-help email-description email-error',
    );
    expect(control).toHaveAttribute('aria-invalid', 'true');

    const error = screen.getByRole('alert');
    expect(error).toHaveAttribute('id', 'email-error');
    expect(error).toHaveTextContent('Enter a valid email.');
    expect(error).toHaveClass('text-destructive');

    const help = screen.getByText('We never share it.');
    expect(help).toHaveAttribute('id', 'email-help');
    expect(help).not.toHaveAttribute('role');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
