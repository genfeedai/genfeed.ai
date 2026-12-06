import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ResolvingMetadata } from 'next';
import { describe, expect, it, vi } from 'vitest';
import BrandSocialsPage, { generateMetadata } from './page';

vi.mock('./brand-socials', () => ({
  default: function BrandSocialsMock() {
    return 'Brand socials surface';
  },
}));

describe('BrandSocialsPage', () => {
  it('renders the page surface inside a suspense boundary', () => {
    render(<BrandSocialsPage />);

    expect(screen.getByText('Brand socials surface')).toBeInTheDocument();
  });

  it('titles the page Brand Socials', async () => {
    const parent = Promise.resolve({
      openGraph: { images: [] },
    }) as unknown as ResolvingMetadata;

    const metadata = await generateMetadata({}, parent);

    expect(metadata.title).toContain('Brand Socials');
  });
});
