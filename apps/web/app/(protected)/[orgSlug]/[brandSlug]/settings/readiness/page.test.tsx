import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ResolvingMetadata } from 'next';
import { describe, expect, it, vi } from 'vitest';
import BrandReadinessPage, { generateMetadata } from './page';

vi.mock('./brand-readiness', () => ({
  default: function BrandReadinessMock() {
    return 'Page surface';
  },
}));

describe('BrandReadinessPage', () => {
  it('renders the page surface inside a suspense boundary', () => {
    render(<BrandReadinessPage />);

    expect(screen.getByText('Page surface')).toBeInTheDocument();
  });

  it('titles the page Brand Readiness', async () => {
    const parent = Promise.resolve({
      openGraph: { images: [] },
    }) as unknown as ResolvingMetadata;

    const metadata = await generateMetadata({}, parent);

    expect(metadata.title).toContain('Brand Readiness');
  });
});
