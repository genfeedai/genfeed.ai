import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import BrandLogoField from '@/features/brands/components/overview/BrandLogoField';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

describe('BrandLogoField', () => {
  it('calls upload and generate from the two actions', () => {
    const onUpload = vi.fn();
    const onGenerate = vi.fn();
    render(
      <BrandLogoField
        logoUrl="https://cdn.example.test/logo.png"
        name="Acme"
        onGenerate={onGenerate}
        onUpload={onUpload}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Upload profile picture' }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Generate profile picture' }),
    );

    expect(onUpload).toHaveBeenCalledTimes(1);
    expect(onGenerate).toHaveBeenCalledTimes(1);
  });

  it('blocks Upload while a logo generates', () => {
    render(
      <BrandLogoField
        isGenerating
        logoUrl="https://cdn.example.test/logo.png"
        name="Acme"
        onGenerate={vi.fn()}
        onUpload={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Upload profile picture' }),
    ).toBeDisabled();
  });

  it('keeps the actions in place when the first logo arrives', () => {
    const { rerender } = render(
      <BrandLogoField name="Acme" onGenerate={vi.fn()} onUpload={vi.fn()} />,
    );
    const upload = screen.getByRole('button', {
      name: 'Upload profile picture',
    });
    upload.focus();

    rerender(
      <BrandLogoField
        logoUrl="https://cdn.example.test/logo.png"
        name="Acme"
        onGenerate={vi.fn()}
        onUpload={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Upload profile picture' })).toBe(
      upload,
    );
  });
});
