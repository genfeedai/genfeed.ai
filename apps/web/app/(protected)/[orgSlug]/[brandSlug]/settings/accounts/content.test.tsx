import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandAccounts from './content';

const mocks = vi.hoisted(() => ({
  brandDetail: {} as Record<string, unknown>,
  handleRefreshBrand: vi.fn(),
}));

vi.mock('@/hooks/pages/use-brand-detail/use-brand-detail', () => ({
  useBrandDetail: () => mocks.brandDetail,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/primitives/alert', () => ({
  Alert: ({ children }: { children: ReactNode }) => (
    <div role="alert">{children}</div>
  ),
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    label,
    right,
  }: {
    children: ReactNode;
    label?: string;
    right?: ReactNode;
  }) => (
    <main aria-label={label}>
      <div data-testid="page-header-primary">{right}</div>
      {children}
    </main>
  ),
}));

vi.mock(
  '@/features/brands/components/sidebar/BrandDetailSocialMediaCard',
  () => ({
    default: ({
      connections,
      isConnectAccountModalOpen,
      variant,
    }: {
      connections: Array<{ credentialId: string }>;
      isConnectAccountModalOpen?: boolean;
      variant?: string;
    }) => (
      <section>
        Accounts {connections.length} {variant}
        {isConnectAccountModalOpen ? <span>Connect dialog open</span> : null}
      </section>
    ),
  }),
);

describe('BrandAccounts', () => {
  beforeEach(() => {
    mocks.brandDetail = {
      brand: { id: 'brand-1' },
      brandId: 'brand-1',
      connectedPlatformsCount: 2,
      handleRefreshBrand: mocks.handleRefreshBrand,
      hasBrandId: true,
      isLoading: false,
      socialConnections: [{ credentialId: 'c-1' }, { credentialId: 'c-2' }],
    };
  });

  it('lists the accounts as the page table', () => {
    render(<BrandAccounts />);

    expect(screen.getByRole('main', { name: 'Accounts' })).toBeInTheDocument();
    expect(screen.getByText('Accounts 2 page')).toBeInTheDocument();
  });

  it('opens the connect dialog from the main button in the page header', () => {
    render(<BrandAccounts />);
    expect(screen.queryByText('Connect dialog open')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Connect account' }));

    expect(screen.getByText('Connect dialog open')).toBeInTheDocument();
  });

  it('shows an error for an invalid brand', () => {
    mocks.brandDetail = { ...mocks.brandDetail, hasBrandId: false };
    render(<BrandAccounts />);

    expect(screen.getByRole('alert')).toHaveTextContent('Invalid brand ID.');
    expect(screen.getByRole('main', { name: 'Accounts' })).toBeInTheDocument();
  });

  it('offers no Connect account button while there is no brand to connect to', () => {
    mocks.brandDetail = { ...mocks.brandDetail, brand: null };
    render(<BrandAccounts />);

    expect(screen.getByRole('alert')).toHaveTextContent('Brand not found.');
    expect(
      screen.queryByRole('button', { name: 'Connect account' }),
    ).toBeNull();
  });
});
