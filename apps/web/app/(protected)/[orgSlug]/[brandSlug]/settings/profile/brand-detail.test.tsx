import '@testing-library/jest-dom/vitest';
import { AssetCategory, AssetScope } from '@genfeedai/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandDetail from './brand-detail';

const mocks = vi.hoisted(() => ({
  brandDetail: {} as Record<string, unknown>,
  failSaves: false,
  // What the page asked the brand to persist, copied, opened or refreshed.
  flows: [] as string[],
  persisted: {} as Record<string, unknown>,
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
    handleCopy: (url: string) => {
      mocks.flows.push(`copy ${url}`);
    },
    handleGenerateBanner: () => {
      mocks.flows.push('generate banner');
    },
    handleGenerateConfirm: () => {
      mocks.flows.push('generate confirmed');
    },
    handleGenerateLogo: () => {
      mocks.flows.push('generate logo');
    },
    handleOpenUploadModal: (category: AssetCategory) => {
      mocks.flows.push(`upload ${category}`);
    },
    handleRefreshBrand: async () => {
      mocks.flows.push('refresh');
    },
    handleUpdateAccount: async (field: string, value: unknown) => {
      if (mocks.failSaves) {
        throw new Error('save failed');
      }
      mocks.persisted[field] = value;
    },
    handleUpdateHandle: async (value: string) => {
      if (mocks.failSaves) {
        throw new Error('save failed');
      }
      mocks.persisted.slug = value;
    },
    hasBrandId: true,
    isGeneratingBanner: false,
    isGeneratingLogo: false,
    isLoading: false,
    isUpdating: false,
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
    mocks.failSaves = false;
    mocks.flows = [];
    mocks.persisted = {};
    mocks.brandDetail = createBrandDetailState();
  });

  it('renders the invalid, loading and not-found states', () => {
    mocks.brandDetail = createBrandDetailState({ hasBrandId: false });
    const { rerender } = render(<BrandDetail />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Error! Invalid brand ID.',
    );
    expect(screen.getByRole('main', { name: 'Profile' })).toBeInTheDocument();

    mocks.brandDetail = createBrandDetailState({ isLoading: true });
    rerender(<BrandDetail />);
    expect(screen.getByTestId('brand-detail-loading')).toBeInTheDocument();

    mocks.brandDetail = createBrandDetailState({ brand: null });
    rerender(<BrandDetail />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The profile could not be loaded.',
    );
  });

  it('keeps a loaded profile on screen when a background refresh failed', () => {
    // The brand query reports an error while it still holds the last data.
    mocks.brandDetail = createBrandDetailState({ isLoadError: true });
    render(<BrandDetail />);

    expect(screen.getByLabelText('Name')).toHaveValue('Brand One');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers a retry when the brand could not be loaded', () => {
    mocks.brandDetail = createBrandDetailState({ brand: null });
    render(<BrandDetail />);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(mocks.flows).toEqual(['refresh']);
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

  it('heads the page with the shared faded banner and logo', () => {
    render(<BrandDetail />);

    const header = screen.getByTestId('brand-profile-header');

    expect(header).toContainElement(
      screen.getByTestId('brand-profile-banner-fade'),
    );
    expect(screen.getByTestId('brand-profile-logo')).toContainElement(
      screen.getByRole('button', { name: 'Upload Logo' }),
    );
    expect(header).toContainElement(
      screen.getByRole('button', { name: 'Upload Banner' }),
    );
  });

  it('opens the upload and generate flows for the logo and the banner', () => {
    render(<BrandDetail />);

    fireEvent.click(screen.getByRole('button', { name: 'Upload Banner' }));
    fireEvent.click(screen.getByRole('button', { name: 'Upload Logo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Generate Banner' }));
    fireEvent.click(screen.getByRole('button', { name: 'Generate Logo' }));

    expect(mocks.flows).toEqual([
      `upload ${AssetCategory.BANNER}`,
      `upload ${AssetCategory.LOGO}`,
      'generate banner',
      'generate logo',
    ]);
  });

  it('saves a text field when you leave it, and only when it changed', () => {
    render(<BrandDetail />);

    const name = screen.getByLabelText('Name');
    fireEvent.blur(name);
    expect(mocks.persisted).toEqual({});

    fireEvent.change(name, { target: { value: 'Updated Brand' } });
    fireEvent.blur(name);
    fireEvent.change(screen.getByLabelText('Description'), {
      target: { value: 'Updated description' },
    });
    fireEvent.blur(screen.getByLabelText('Description'));
    fireEvent.change(screen.getByLabelText('Primary color hex code'), {
      target: { value: '#112233' },
    });
    fireEvent.blur(screen.getByLabelText('Primary color hex code'));

    expect(mocks.persisted).toEqual({
      description: 'Updated description',
      label: 'Updated Brand',
      primaryColor: '#112233',
    });
  });

  it('shows the saved name and handle again when a save fails', async () => {
    mocks.failSaves = true;
    render(<BrandDetail />);

    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Rejected Brand' },
    });
    fireEvent.blur(screen.getByLabelText('Name'));
    fireEvent.change(screen.getByLabelText('Handle'), {
      target: { value: 'rejected-handle' },
    });
    fireEvent.blur(screen.getByLabelText('Handle'));

    await waitFor(() => {
      expect(screen.getByLabelText('Name')).toHaveValue('Brand One');
    });
    expect(screen.getByLabelText('Handle')).toHaveValue('brand-handle');
  });

  it('never saves an empty name and shows the saved one again', async () => {
    render(<BrandDetail />);

    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: '  ' },
    });
    fireEvent.blur(screen.getByLabelText('Name'));

    await waitFor(() => {
      expect(screen.getByLabelText('Name')).toHaveValue('Brand One');
    });
    expect(mocks.persisted).toEqual({});
  });

  it('changes the handle through the handle flow', () => {
    render(<BrandDetail />);

    fireEvent.change(screen.getByLabelText('Handle'), {
      target: { value: 'new-handle' },
    });
    fireEvent.blur(screen.getByLabelText('Handle'));

    expect(mocks.persisted).toEqual({ slug: 'new-handle' });
  });

  it('switches the public profile and public analytics', () => {
    render(<BrandDetail />);

    fireEvent.click(screen.getByRole('switch', { name: 'Public Profile' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Public analytics' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Copy public profile link' }),
    );

    expect(mocks.persisted).toEqual({
      isPublicAnalyticsEnabled: false,
      scope: AssetScope.BRAND,
    });
    expect(mocks.flows).toEqual(['copy https://genfeed.test/@brand-handle']);
  });

  it('hands a confirmed generation to the hook', () => {
    render(<BrandDetail />);

    fireEvent.click(screen.getByRole('button', { name: /Generate modal/ }));

    expect(mocks.flows).toEqual(['generate confirmed']);
  });
});
