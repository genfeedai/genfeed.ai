import '@testing-library/jest-dom/vitest';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import NewsletterSubscribersPage from './NewsletterSubscribersPage';

vi.mock('next-intl', async () => ({
  useTranslations: (await import('@app-tests/next-intl.stub'))
    .translateFromCatalog,
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ selectedBrand: { slug: 'brand' } }),
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ brandId: 'brand-1' }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/brand${path}` }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/brand/newsletter/subscribers',
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/features/newsletter/hooks/use-newsletter-module', () => {
  const idle = { data: undefined, isError: false, isLoading: false };
  return {
    NEWSLETTER_QUERY_KEY: 'newsletter',
    useNewsletterService: () => async () => null,
    useNewsletterSubscriberStats: () => idle,
    useNewsletterSubscribers: () => idle,
    useNewsletterUsage: () => idle,
  };
});

describe('NewsletterSubscribersPage', () => {
  it('is titled after the Subscribers menu item, not the whole section', () => {
    render(<NewsletterSubscribersPage />, {
      wrapper: queryClientWrapper(createTestQueryClient()),
    });

    expect(
      screen.getByRole('heading', { level: 1, name: 'Subscribers' }),
    ).toBeInTheDocument();
  });
});
