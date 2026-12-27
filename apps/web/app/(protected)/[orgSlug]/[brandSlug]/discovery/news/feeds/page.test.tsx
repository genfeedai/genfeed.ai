import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ResolvingMetadata } from 'next';
import { describe, expect, it, vi } from 'vitest';
import NewsFeedsPage, { generateMetadata } from './page';

vi.mock('./news-feeds', () => ({
  default: function NewsFeedsMock() {
    return 'Page surface';
  },
}));

describe('NewsFeedsPage', () => {
  it('renders the page surface inside a suspense boundary', () => {
    render(<NewsFeedsPage />);

    expect(screen.getByText('Page surface')).toBeInTheDocument();
  });

  it('titles the page RSS feeds', async () => {
    const parent = Promise.resolve({
      openGraph: { images: [] },
    }) as unknown as ResolvingMetadata;

    const metadata = await generateMetadata({}, parent);

    expect(metadata.title).toContain('RSS feeds');
  });
});
