import type { IBrand } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import BrandProfileHeader from '@/features/brands/components/overview/BrandProfileHeader';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const brand = {
  bannerUrl: 'https://cdn.example.test/banner.jpg',
  label: 'Acme',
  logoUrl: 'https://cdn.example.test/logo.png',
  slug: 'acme',
} as IBrand;

function renderHeader() {
  return render(
    <BrandProfileHeader
      brand={brand}
      isGeneratingBanner={false}
      onGenerateBanner={vi.fn()}
      onGenerateLogo={vi.fn()}
      onUploadBanner={vi.fn()}
      onUploadLogo={vi.fn()}
    />,
  );
}

describe('BrandProfileHeader', () => {
  it('fades only the lower half of the banner, so its corner actions stay clear', () => {
    renderHeader();

    const fade = screen.getByTestId('brand-profile-banner-fade');

    expect(fade).toHaveClass('bottom-0', 'h-1/2');
    expect(fade).not.toHaveClass('inset-0');
    expect(fade).toHaveAttribute('aria-hidden', 'true');
  });

  it('overlaps the banner less on a phone and paints the logo above the fade', () => {
    renderHeader();

    const logoSlot = screen
      .getByRole('button', { name: 'Upload profile picture' })
      .closest('.-mt-8');

    expect(logoSlot).not.toBeNull();
    expect(logoSlot).toHaveClass('sm:-mt-16', 'relative', 'z-10');
  });
});
