import '@testing-library/jest-dom/vitest';
import { LinkCategory, ModalEnum } from '@genfeedai/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandLinks from './brand-links';

const mocks = vi.hoisted(() => ({
  brandDetail: {} as Record<string, unknown>,
  openModal: vi.fn(),
  selectLink: vi.fn(),
}));

vi.mock('@/hooks/pages/use-brand-detail/use-brand-detail', () => ({
  useBrandDetail: () => mocks.brandDetail,
}));

vi.mock('@genfeedai/helpers/ui/modal/modal.helper', () => ({
  openModal: mocks.openModal,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    label,
    leading,
    refresh,
    right,
  }: {
    children: ReactNode;
    label?: string;
    leading?: ReactNode;
    refresh?: ReactNode;
    right?: ReactNode;
  }) => (
    <main aria-label={label}>
      {leading}
      {refresh}
      {right}
      {children}
    </main>
  ),
}));

vi.mock('@/components/lazy/modal/LazyModal', () => ({
  LazyModalBrandLink: () => null,
}));

describe('BrandLinks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.brandDetail = {
      brand: { id: 'brand-1' },
      brandId: 'brand-1',
      handleRefreshBrand: vi.fn(),
      hasBrandId: true,
      isLoading: false,
      links: [
        {
          category: LinkCategory.WEBSITE,
          id: 'l-1',
          label: 'Website',
          url: 'https://shipshit.dev',
        },
        {
          category: LinkCategory.OTHER,
          id: 'l-2',
          label: 'Notes',
          url: 'https://shipshit.dev/notes',
        },
        {
          category: LinkCategory.INSTAGRAM,
          id: 'l-3',
          label: 'X account',
          url: 'https://x.com/ship',
        },
      ],
      selectedLink: null,
      selectLink: mocks.selectLink,
    };
  });

  it('lists website and other links, never connected accounts', () => {
    render(<BrandLinks />);

    expect(screen.getByText('Website')).toBeInTheDocument();
    expect(screen.getByText('shipshit.dev')).toBeInTheDocument();
    expect(screen.getByText('Notes')).toBeInTheDocument();
    expect(screen.queryByText('X account')).toBeNull();
  });

  it('opens the link dialog empty from Add link in the page header', () => {
    render(<BrandLinks />);

    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));

    expect(mocks.selectLink).toHaveBeenCalledWith(null);
    expect(mocks.openModal).toHaveBeenCalledWith(ModalEnum.BRAND_LINK);
  });

  it('refetches the brand from the Refresh button in the page header', () => {
    render(<BrandLinks />);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(mocks.brandDetail.handleRefreshBrand).toHaveBeenCalledTimes(1);
  });

  it('narrows the table by label or URL from the search field', async () => {
    render(<BrandLinks />);
    const search = screen.getByRole('textbox', { name: 'Search links' });

    fireEvent.change(search, { target: { value: 'notes' } });

    await waitFor(() => expect(screen.queryByText('Website')).toBeNull());
    expect(screen.getByText('Notes')).toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'nothing-here' } });

    expect(
      await screen.findByText('No links match your search.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('No website links yet.')).toBeNull();
  });

  it('shows the empty state with an Add link action when there are no links', () => {
    mocks.brandDetail = { ...mocks.brandDetail, links: [] };
    render(<BrandLinks />);

    expect(screen.getByText('No website links yet.')).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'Add link' }).length,
    ).toBeGreaterThan(1);
  });

  it('keeps the page title on an invalid brand', () => {
    mocks.brandDetail = { ...mocks.brandDetail, hasBrandId: false };
    render(<BrandLinks />);

    expect(screen.getByRole('alert')).toHaveTextContent('Invalid brand ID.');
    expect(screen.getByRole('main', { name: 'Links' })).toBeInTheDocument();
  });

  it('shows an error instead of the empty state when the brand failed to load', () => {
    mocks.brandDetail = { ...mocks.brandDetail, brand: null, links: [] };
    render(<BrandLinks />);

    expect(screen.getByRole('alert')).toHaveTextContent('Brand not found.');
    expect(screen.queryByText('No website links yet.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add link' })).toBeNull();
  });
});
