import '@testing-library/jest-dom/vitest';
import { AssetCategory, AssetScope } from '@genfeedai/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandDetail from './brand-detail';

const mocks = vi.hoisted(() => ({
  brandDetail: {} as Record<string, unknown>,
  handleCopy: vi.fn(),
  handleGenerateBanner: vi.fn(),
  handleGenerateLogo: vi.fn(),
  handleOpenUploadModal: vi.fn(),
  handleRefreshBrand: vi.fn(),
  handleUpdateAccount: vi.fn(),
  handleUpdateHandle: vi.fn(),
  setGenerateModalType: vi.fn(),
}));

function createBrandDetailState(overrides: Record<string, unknown> = {}) {
  return {
    brand: {
      defaultImageModel: 'imagen-fast',
      description: 'Brand detail description',
      id: 'brand-1',
      isPublicAnalyticsEnabled: true,
      label: 'Brand One',
      primaryColor: '#e5322d',
      scope: 'public',
      slug: 'brand-handle',
    },
    brandId: 'brand-1',
    generateModalType: 'banner',
    handleCopy: mocks.handleCopy,
    handleGenerateBanner: mocks.handleGenerateBanner,
    handleGenerateLogo: mocks.handleGenerateLogo,
    handleOpenUploadModal: mocks.handleOpenUploadModal,
    handleRefreshBrand: mocks.handleRefreshBrand,
    handleUpdateAccount: mocks.handleUpdateAccount,
    handleUpdateHandle: mocks.handleUpdateHandle,
    hasBrandId: true,
    isGeneratingBanner: false,
    isGeneratingLogo: false,
    isLoading: false,
    isUpdating: false,
    setGenerateModalType: mocks.setGenerateModalType,
    ...overrides,
  };
}

vi.mock('@/hooks/pages/use-brand-detail/use-brand-detail', () => ({
  useBrandDetail: () => mocks.brandDetail,
}));

vi.mock('@hooks/data/elements/use-elements/use-elements', () => ({
  useElements: () => ({ imageModels: [{ cost: 9, key: 'imagen-fast' }] }),
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apps: { app: 'https://app.genfeed.test', website: 'https://genfeed.test' },
  },
}));

vi.mock('@ui/primitives/alert', () => ({
  Alert: ({ children }: { children: ReactNode }) => (
    <div role="alert">{children}</div>
  ),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/layout/container/Container', () => ({
  default: ({ children, label }: { children: ReactNode; label?: string }) => (
    <main aria-label={label}>{children}</main>
  ),
}));

vi.mock('@/features/brands/components/banner/BrandDetailBanner', () => ({
  default: ({
    onGenerateBanner,
    onUploadBanner,
  }: {
    onGenerateBanner: () => void;
    onUploadBanner: () => void;
  }) => (
    <section>
      <button onClick={onUploadBanner} type="button">
        Upload Banner
      </button>
      <button onClick={onGenerateBanner} type="button">
        Generate Banner
      </button>
    </section>
  ),
}));

vi.mock('@/features/brands/components/overview/BrandLogoField', () => ({
  default: ({
    onGenerate,
    onUpload,
  }: {
    onGenerate: () => void;
    onUpload: () => void;
  }) => (
    <section>
      <button onClick={onUpload} type="button">
        Upload Logo
      </button>
      <button onClick={onGenerate} type="button">
        Generate Logo
      </button>
    </section>
  ),
}));

vi.mock('@/components/lazy/modal/LazyModal', () => ({
  LazyModalBrandGenerate: ({
    onConfirm,
    type,
  }: {
    onConfirm: () => void;
    type: string;
  }) => (
    <button onClick={onConfirm} type="button">
      Generate modal {type}
    </button>
  ),
}));

describe('BrandDetail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.brandDetail = createBrandDetailState();
    mocks.handleRefreshBrand.mockResolvedValue(undefined);
    mocks.handleUpdateAccount.mockResolvedValue(undefined);
    mocks.handleUpdateHandle.mockResolvedValue(undefined);
  });

  it('renders the invalid, loading and not-found states', () => {
    mocks.brandDetail = createBrandDetailState({ hasBrandId: false });
    const { rerender } = render(<BrandDetail />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Error! Invalid brand ID.',
    );

    mocks.brandDetail = createBrandDetailState({ isLoading: true });
    rerender(<BrandDetail />);
    expect(screen.getByTestId('brand-detail-loading')).toBeInTheDocument();

    mocks.brandDetail = createBrandDetailState({ brand: null });
    rerender(<BrandDetail />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Error! Account not found.',
    );
  });

  it('is one settings page with no tabs, accounts, links or articles', () => {
    render(<BrandDetail />);

    expect(screen.getByLabelText('Name')).toHaveValue('Brand One');
    expect(screen.getByLabelText('Handle')).toHaveValue('brand-handle');
    expect(screen.getByLabelText('Description')).toHaveValue(
      'Brand detail description',
    );
    expect(screen.getByLabelText('Primary color hex code')).toHaveValue(
      '#e5322d',
    );
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByText(/Articles/)).toBeNull();
    expect(screen.queryByText(/Connect account/i)).toBeNull();
  });

  it('opens the upload and generate flows for the logo and the banner', () => {
    render(<BrandDetail />);

    fireEvent.click(screen.getByRole('button', { name: 'Upload Banner' }));
    expect(mocks.handleOpenUploadModal).toHaveBeenCalledWith(
      AssetCategory.BANNER,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Upload Logo' }));
    expect(mocks.handleOpenUploadModal).toHaveBeenCalledWith(
      AssetCategory.LOGO,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Generate Banner' }));
    expect(mocks.handleGenerateBanner).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Generate Logo' }));
    expect(mocks.handleGenerateLogo).toHaveBeenCalled();
  });

  it('saves a text field when you leave it, and only when it changed', () => {
    render(<BrandDetail />);

    const name = screen.getByLabelText('Name');
    fireEvent.blur(name);
    expect(mocks.handleUpdateAccount).not.toHaveBeenCalled();

    fireEvent.change(name, { target: { value: 'Updated Brand' } });
    fireEvent.blur(name);
    expect(mocks.handleUpdateAccount).toHaveBeenCalledWith(
      'label',
      'Updated Brand',
    );

    fireEvent.change(screen.getByLabelText('Description'), {
      target: { value: 'Updated description' },
    });
    fireEvent.blur(screen.getByLabelText('Description'));
    expect(mocks.handleUpdateAccount).toHaveBeenCalledWith(
      'description',
      'Updated description',
    );

    fireEvent.change(screen.getByLabelText('Primary color hex code'), {
      target: { value: '#112233' },
    });
    fireEvent.blur(screen.getByLabelText('Primary color hex code'));
    expect(mocks.handleUpdateAccount).toHaveBeenCalledWith(
      'primaryColor',
      '#112233',
    );
  });

  it('changes the handle through the handle flow', () => {
    render(<BrandDetail />);

    fireEvent.change(screen.getByLabelText('Handle'), {
      target: { value: 'new-handle' },
    });
    fireEvent.blur(screen.getByLabelText('Handle'));

    expect(mocks.handleUpdateHandle).toHaveBeenCalledWith('new-handle');
  });

  it('switches the public profile and public analytics', () => {
    render(<BrandDetail />);

    fireEvent.click(screen.getByRole('switch', { name: 'Public Profile' }));
    expect(mocks.handleUpdateAccount).toHaveBeenCalledWith(
      'scope',
      AssetScope.BRAND,
    );

    fireEvent.click(screen.getByRole('switch', { name: 'Public analytics' }));
    expect(mocks.handleUpdateAccount).toHaveBeenCalledWith(
      'isPublicAnalyticsEnabled',
      false,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Copy public profile link' }),
    );
    expect(mocks.handleCopy).toHaveBeenCalledWith(
      'https://genfeed.test/@brand-handle',
    );
  });

  it('refreshes the brand after a generation is confirmed', () => {
    render(<BrandDetail />);

    fireEvent.click(screen.getByRole('button', { name: /Generate modal/ }));

    expect(mocks.setGenerateModalType).toHaveBeenCalledWith(null);
    expect(mocks.handleRefreshBrand).toHaveBeenCalled();
  });
});
