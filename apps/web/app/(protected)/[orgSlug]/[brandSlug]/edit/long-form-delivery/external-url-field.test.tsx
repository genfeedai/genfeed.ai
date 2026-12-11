import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ExternalUrlField from './external-url-field';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('ExternalUrlField', () => {
  it('keeps the link being typed when the saved link is read again', () => {
    const onSave = vi.fn();
    const { rerender } = render(
      <ExternalUrlField
        id="url"
        isSaving={false}
        onSave={onSave}
        value="https://example.com/a"
      />,
    );
    const input = screen.getByRole('textbox');

    fireEvent.change(input, { target: { value: 'https://example.com/abc' } });
    rerender(
      <ExternalUrlField
        id="url"
        isSaving={false}
        onSave={onSave}
        value="https://example.com/a-saved"
      />,
    );

    expect(input).toHaveValue('https://example.com/abc');
  });

  it('shows the saved link of another item', () => {
    const onSave = vi.fn();
    const { rerender } = render(
      <ExternalUrlField
        id="first"
        isSaving={false}
        onSave={onSave}
        value="https://example.com/a"
      />,
    );

    rerender(
      <ExternalUrlField
        id="second"
        isSaving={false}
        onSave={onSave}
        value="https://example.com/b"
      />,
    );

    expect(screen.getByRole('textbox')).toHaveValue('https://example.com/b');
  });

  it('empties the field when the link is removed', () => {
    const onSave = vi.fn();
    render(
      <ExternalUrlField
        id="url"
        isSaving={false}
        onSave={onSave}
        value="https://example.com/a"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove link' }));

    expect(onSave).toHaveBeenCalledWith(null);
    expect(screen.getByRole('textbox')).toHaveValue('');
  });
});
