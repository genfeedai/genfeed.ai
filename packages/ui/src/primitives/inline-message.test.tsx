import { render, screen } from '@testing-library/react';
import { InlineMessage } from '@ui/primitives/inline-message';
import { describe, expect, it } from 'vitest';

describe('InlineMessage', () => {
  it('announces an error as an alert', () => {
    render(<InlineMessage tone="error">Could not save</InlineMessage>);

    const message = screen.getByRole('alert');
    expect(message).toHaveTextContent('Could not save');
    expect(message.tagName).toBe('P');
    expect(message).toHaveClass('text-destructive', 'text-sm');
  });

  it.each([
    ['default', 'text-foreground'],
    ['muted', 'text-muted-foreground'],
    ['success', 'text-success'],
    ['warning', 'text-warning'],
  ] as const)('announces a %s line as a status', (tone, toneClass) => {
    render(<InlineMessage tone={tone}>Saved</InlineMessage>);

    expect(screen.getByRole('status')).toHaveClass(toneClass);
  });

  it('lets the caller override the role or drop it', () => {
    const { rerender } = render(
      <InlineMessage tone="warning" role="alert">
        Quota almost used
      </InlineMessage>,
    );
    expect(screen.getByRole('alert')).toHaveClass('text-warning');

    rerender(
      <InlineMessage tone="muted" role="none">
        Optional
      </InlineMessage>,
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByText('Optional')).not.toHaveAttribute('role');
  });

  it('sizes the copy from size and keeps id and layout classes', () => {
    render(
      <InlineMessage id="email-error" size="xs" tone="error" className="mt-2">
        Required
      </InlineMessage>,
    );

    const message = screen.getByRole('alert');
    expect(message).toHaveAttribute('id', 'email-error');
    expect(message).toHaveClass('text-xs', 'mt-2');
    expect(message).not.toHaveClass('text-sm');
  });

  it('renders inline as a span', () => {
    render(
      <InlineMessage as="span" tone="success">
        Published
      </InlineMessage>,
    );

    expect(screen.getByRole('status').tagName).toBe('SPAN');
  });
});
