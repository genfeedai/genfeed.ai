import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ResolvingMetadata } from 'next';
import { describe, expect, it, vi } from 'vitest';
import BrandRssSourcesPage, { generateMetadata } from './page';

vi.mock('./brand-rss-sources', () => ({
  default: function BrandRssSourcesMock() {
    return 'Page surface';
  },
}));

describe('BrandRssSourcesPage', () => {
  it('renders the page surface inside a suspense boundary', () => {
    render(<BrandRssSourcesPage />);

    expect(screen.getByText('Page surface')).toBeInTheDocument();
  });

  it('titles the page Brand RSS Sources', async () => {
    const parent = Promise.resolve({
      openGraph: { images: [] },
    }) as unknown as ResolvingMetadata;

    const metadata = await generateMetadata({}, parent);

    expect(metadata.title).toContain('Brand RSS Sources');
  });
});
