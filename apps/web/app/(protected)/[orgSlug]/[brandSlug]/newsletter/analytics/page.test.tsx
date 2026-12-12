import { render, screen } from '@testing-library/react';
import type { ResolvingMetadata } from 'next';
import { describe, expect, it, vi } from 'vitest';
import Page, { generateMetadata } from './page';

vi.mock('@/features/newsletter/analytics/NewsletterReports', () => ({
  default: () => <div>Newsletter analytics screen</div>,
}));
vi.mock('@helpers/media/metadata/page-metadata.helper', () => ({
  createPageMetadata: (title: string) => () => ({ title }),
}));

describe('Newsletter analytics route', () => {
  it('mounts the analytics surface with newsletter page identity', async () => {
    render(<Page />);
    expect(screen.getByText('Newsletter analytics screen')).toBeDefined();
    const parent = Promise.resolve({
      openGraph: { images: [] },
    }) as unknown as ResolvingMetadata;
    expect(await generateMetadata({}, parent)).toEqual({
      title: 'Newsletter Analytics',
    });
  });
});

vi.mock('@/features/newsletter/NewsletterScope', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
