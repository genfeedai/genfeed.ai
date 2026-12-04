import type { IBrand } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { describe, expect, it, vi } from 'vitest';
import BrandDetailBanner from '@/features/brands/components/banner/BrandDetailBanner';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const brand = {
  bannerUrl: 'https://cdn.example.test/banner.jpg',
  label: 'Acme',
  slug: 'acme',
} as IBrand;

function renderBanner(
  overrides: Partial<{
    brand: IBrand;
    isGeneratingBanner: boolean;
    onGenerateBanner: () => void;
    onUploadBanner: () => void;
  }> = {},
) {
  return render(
    <BrandDetailBanner
      brand={overrides.brand ?? brand}
      isGeneratingBanner={overrides.isGeneratingBanner ?? false}
      onGenerateBanner={overrides.onGenerateBanner ?? vi.fn()}
      onUploadBanner={overrides.onUploadBanner ?? vi.fn()}
    />,
  );
}

describe('BrandDetailBanner', () => {
  it('should render without crashing', () => {
    renderBanner();

    const image = screen.getByAltText('Acme banner');
    expect(image).toBeInTheDocument();
    expect(image.getAttribute('src')).toContain('banner.jpg');
  });

  it('shows an empty banner frame, not a placeholder picture, when the brand has none', () => {
    renderBanner({ brand: { ...brand, bannerUrl: undefined } as IBrand });

    expect(screen.queryByAltText('Acme banner')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload banner' })).toBeVisible();
  });

  it('should handle user interactions correctly', () => {
    const onUploadBanner = vi.fn();
    const onGenerateBanner = vi.fn();
    renderBanner({ onGenerateBanner, onUploadBanner });

    fireEvent.click(screen.getByRole('button', { name: 'Upload banner' }));
    expect(onUploadBanner).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Generate banner' }));
    expect(onGenerateBanner).toHaveBeenCalledTimes(1);
  });

  it('falls back to the empty tile with its actions when the picture fails to load', () => {
    renderBanner();

    fireEvent.error(screen.getByAltText('Acme banner'));

    expect(screen.queryByAltText('Acme banner')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload banner' })).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Generate banner' }),
    ).toBeVisible();
  });

  it('tries a new banner url after the old one failed', () => {
    const { rerender } = renderBanner();
    fireEvent.error(screen.getByAltText('Acme banner'));

    rerender(
      <BrandDetailBanner
        brand={
          { ...brand, bannerUrl: 'https://cdn.example.test/new.jpg' } as IBrand
        }
        isGeneratingBanner={false}
        onGenerateBanner={vi.fn()}
        onUploadBanner={vi.fn()}
      />,
    );

    expect(screen.getByAltText('Acme banner').getAttribute('src')).toContain(
      'new.jpg',
    );
  });

  it('keeps the spinner on screen and blocks Upload while it generates', () => {
    const { rerender } = renderBanner();
    const overlayOf = () =>
      screen
        .getByRole('button', { name: 'Upload banner' })
        .closest('.inset-0') as HTMLElement;

    expect(overlayOf().className).toContain(hoverRevealClassName());

    rerender(
      <BrandDetailBanner
        brand={brand}
        isGeneratingBanner
        onGenerateBanner={vi.fn()}
        onUploadBanner={vi.fn()}
      />,
    );

    expect(overlayOf().className).not.toContain(hoverRevealClassName());
    expect(
      screen.getByRole('button', { name: 'Upload banner' }),
    ).toBeDisabled();
  });

  it('asks for a picture no wider than the settings column', () => {
    renderBanner();

    expect(screen.getByAltText('Acme banner').getAttribute('sizes')).toBe(
      '(max-width: 768px) 100vw, 768px',
    );
  });

  it('keeps the banner in the X header frame, 1500x500', () => {
    const { container } = renderBanner();
    const rootElement = container.firstChild as HTMLElement;
    expect(rootElement.getAttribute('data-ratio')).toBe('1500x500');
  });
});
