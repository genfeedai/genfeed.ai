import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ResolvingMetadata } from 'next';
import { describe, expect, it, vi } from 'vitest';
import BrandPostingSetsPage, { generateMetadata } from './page';

vi.mock('./brand-posting-sets', () => ({
  default: function BrandPostingSetsMock() {
    return 'Page surface';
  },
}));

describe('BrandPostingSetsPage', () => {
  it('renders the page surface inside a suspense boundary', () => {
    render(<BrandPostingSetsPage />);

    expect(screen.getByText('Page surface')).toBeInTheDocument();
  });

  it('titles the page Brand Posting Sets', async () => {
    const parent = Promise.resolve({
      openGraph: { images: [] },
    }) as unknown as ResolvingMetadata;

    const metadata = await generateMetadata({}, parent);

    expect(metadata.title).toContain('Brand Posting Sets');
  });
});
