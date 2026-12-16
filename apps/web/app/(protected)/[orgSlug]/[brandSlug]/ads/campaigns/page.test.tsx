import { render, screen } from '@testing-library/react';
import type { ResolvingMetadata } from 'next';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import Page, { generateMetadata } from './page';

vi.mock('@/features/ads/AdsCampaignsPage', () => ({
  default: () => <div>Ads campaigns screen</div>,
}));
vi.mock('@/features/ads/AdsScope', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@helpers/media/metadata/page-metadata.helper', () => ({
  createPageMetadata: (title: string) => () => ({ title }),
}));

describe('Ads campaigns route', () => {
  it('shows the campaigns screen under its own title', async () => {
    render(<Page />);
    expect(screen.getByText('Ads campaigns screen')).toBeDefined();
    const parent = Promise.resolve({
      openGraph: { images: [] },
    }) as unknown as ResolvingMetadata;
    expect(await generateMetadata({}, parent)).toEqual({
      title: 'Ads Campaigns',
    });
  });
});
