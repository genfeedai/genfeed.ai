import { render, screen } from '@testing-library/react';
import type { ResolvingMetadata } from 'next';
import { describe, expect, it, vi } from 'vitest';
import Page, { generateMetadata } from './page';

vi.mock('@/features/newsletter/NewsletterWritePage', () => ({
  default: () => <div>Newsletter write screen</div>,
}));
vi.mock('@helpers/media/metadata/page-metadata.helper', () => ({
  createPageMetadata: (title: string) => () => ({ title }),
}));

describe('Newsletter write route', () => {
  it('mounts the write surface with newsletter page identity', async () => {
    render(<Page />);
    expect(screen.getByText('Newsletter write screen')).toBeDefined();
    const parent = Promise.resolve({
      openGraph: { images: [] },
    }) as unknown as ResolvingMetadata;
    expect(await generateMetadata({}, parent)).toEqual({
      title: 'Newsletter Write',
    });
  });
});

vi.mock('@/features/newsletter/NewsletterScope', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
