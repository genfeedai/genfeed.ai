import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ResolvingMetadata } from 'next';
import { describe, expect, it, vi } from 'vitest';
import BrandLinksPage, { generateMetadata } from './page';

vi.mock('./brand-links', () => ({
  default: function BrandLinksMock() {
    return 'Brand links surface';
  },
}));

describe('BrandLinksPage', () => {
  it('renders the page surface inside a suspense boundary', () => {
    render(<BrandLinksPage />);

    expect(screen.getByText('Brand links surface')).toBeInTheDocument();
  });

  it('titles the page Brand Links', async () => {
    const parent = Promise.resolve({
      openGraph: { images: [] },
    }) as unknown as ResolvingMetadata;

    const metadata = await generateMetadata({}, parent);

    expect(metadata.title).toContain('Brand Links');
  });
});
