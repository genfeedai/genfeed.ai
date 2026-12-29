// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DiscoveryOrgBrandGate } from './discovery-org-brand-gate';

const mocks = vi.hoisted(() => ({
  brands: [] as Array<{
    id: string;
    label: string;
    logoUrl?: string;
    slug: string;
    totalCredentials?: number;
  }>,
  isReady: true,
  orgSlug: 'acme',
  pathname: '/acme/~/discovery/feed',
  query: '',
  replace: vi.fn(),
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brands: mocks.brands,
    isReady: mocks.isReady,
  }),
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context.helpers', () => ({
  getBrandEntityId: (brand: { id?: string } | null | undefined) =>
    brand?.id ?? '',
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgSlug: mocks.orgSlug }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    <span aria-label={alt} data-src={src} role="img" />
  ),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mocks.query),
  usePathname: () => mocks.pathname,
  useRouter: () => ({ replace: mocks.replace }),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    asChild,
    children,
  }: {
    asChild?: boolean;
    children?: ReactNode;
  }) => (asChild ? children : <button type="button">{children}</button>),
}));

describe('DiscoveryOrgBrandGate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.brands = [];
    mocks.isReady = true;
    mocks.orgSlug = 'acme';
    mocks.pathname = '/acme/~/discovery/feed';
    mocks.query = '';
  });

  it('renders children on brand-scoped discovery routes', () => {
    mocks.pathname = '/acme/moonrise/discovery/feed';

    render(
      <DiscoveryOrgBrandGate>
        <div>Brand discover content</div>
      </DiscoveryOrgBrandGate>,
    );

    expect(screen.getByText('Brand discover content')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('redirects to the only brand when one brand exists', () => {
    mocks.brands = [{ id: 'brand-1', label: 'Moonrise', slug: 'moonrise' }];

    render(
      <DiscoveryOrgBrandGate>
        <div>Should not render</div>
      </DiscoveryOrgBrandGate>,
    );

    expect(mocks.replace).toHaveBeenCalledWith('/acme/moonrise/discovery/feed');
  });

  it('keeps the market source through the single-brand redirect', () => {
    mocks.pathname = '/acme/~/discovery/trends';
    mocks.query = 'source=trends&relevance=market';
    mocks.brands = [{ id: 'brand-1', label: 'Moonrise', slug: 'moonrise' }];
    render(<DiscoveryOrgBrandGate>{null}</DiscoveryOrgBrandGate>);
    expect(mocks.replace).toHaveBeenCalledWith(
      '/acme/moonrise/discovery/trends?source=trends&relevance=market',
    );
  });

  it('keeps an outlier niche through brand selection', () => {
    mocks.pathname = '/acme/~/discovery/trends';
    mocks.query = 'source=outliers&niche=ai';
    mocks.brands = [
      { id: 'brand-1', label: 'Moonrise', slug: 'moonrise' },
      { id: 'brand-2', label: 'Paperclip', slug: 'paperclip' },
    ];
    render(<DiscoveryOrgBrandGate>{null}</DiscoveryOrgBrandGate>);
    expect(screen.getByRole('link', { name: /Moonrise/ })).toHaveAttribute(
      'href',
      '/acme/moonrise/discovery/trends?source=outliers&niche=ai',
    );
  });

  it('lists brands when more than one brand exists', () => {
    mocks.brands = [
      { id: 'brand-1', label: 'Moonrise', slug: 'moonrise' },
      { id: 'brand-2', label: 'Paperclip', slug: 'paperclip' },
    ];

    render(
      <DiscoveryOrgBrandGate>
        <div>Should not render</div>
      </DiscoveryOrgBrandGate>,
    );

    expect(
      screen.getByRole('heading', { name: 'Choose a brand for Discovery' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Moonrise/ })).toHaveAttribute(
      'href',
      '/acme/moonrise/discovery/feed',
    );
    expect(screen.getByRole('link', { name: /Paperclip/ })).toHaveAttribute(
      'href',
      '/acme/paperclip/discovery/feed',
    );
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('shows each brand with its avatar, initials when it has no logo, and its facts', () => {
    mocks.brands = [
      {
        id: 'brand-1',
        label: 'Moonrise',
        logoUrl: 'https://cdn.example.com/moonrise.png',
        slug: 'moonrise',
        totalCredentials: 2,
      },
      { id: 'brand-2', label: 'Paperclip', slug: 'paperclip' },
    ];

    render(
      <DiscoveryOrgBrandGate>
        <div>Should not render</div>
      </DiscoveryOrgBrandGate>,
    );

    const [moonrise, paperclip] = screen.getAllByTestId('discovery-brand-card');

    expect(moonrise).toHaveTextContent('@moonrise 2 platforms');
    expect(paperclip).toHaveTextContent('@paperclip');
    expect(paperclip).not.toHaveTextContent('platform');
    // No logo: the avatar frame shows the initials, never an empty box.
    expect(paperclip.querySelector('[data-shape]')).toHaveTextContent('P');
  });

  it('preserves nested discover paths when linking brands', () => {
    mocks.pathname = '/acme/~/discovery/ads/google';
    mocks.brands = [
      { id: 'brand-1', label: 'Moonrise', slug: 'moonrise' },
      { id: 'brand-2', label: 'Paperclip', slug: 'paperclip' },
    ];

    render(
      <DiscoveryOrgBrandGate>
        <div>Should not render</div>
      </DiscoveryOrgBrandGate>,
    );

    expect(screen.getByRole('link', { name: /Moonrise/ })).toHaveAttribute(
      'href',
      '/acme/moonrise/discovery/ads/google',
    );
  });

  it('shows an empty state when the org has no brands', () => {
    render(
      <DiscoveryOrgBrandGate>
        <div>Should not render</div>
      </DiscoveryOrgBrandGate>,
    );

    expect(
      screen.getByRole('heading', { name: 'Discovery needs a brand' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Brands' })).toHaveAttribute(
      'href',
      expect.stringContaining('settings=organization%2Fbrands'),
    );
  });
});
