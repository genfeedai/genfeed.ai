import { expectModelLogo } from '@app-tests/model-logo.helpers';
import type { BrandDetailDefaultModelsCardProps } from '@props/pages/brand-detail.props';
import { resourceDocument } from '@services/__mocks__/http.mock';
import { installFakeHttpRoutes } from '@services/__mocks__/http-routes.fake';
import { BrandsService } from '@services/social/brands.service';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandDetailDefaultModelsCard from '@/features/brands/components/sidebar/BrandDetailDefaultModelsCard';

const mocks = vi.hoisted(() => ({
  notifyError: vi.fn(),
  patch: vi.fn(),
  orgImageModel: 'org-image-model',
  retiredKeys: {} as Record<string, string>,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ organizationId: 'org-1' }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    patch: mocks.patch,
    patchSettings: vi.fn(),
  }),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.notifyError }),
  },
}));

vi.mock('@/features/models/hooks/useRetiredModels', () => ({
  useRetiredModels: () => ({
    getRetiredModel: (key: string | null | undefined) =>
      key && mocks.retiredKeys[key]
        ? { key, label: mocks.retiredKeys[key] }
        : null,
    isLoading: false,
  }),
}));

vi.mock('@/features/workflows/hooks/useWorkflowModelCatalog', () => ({
  useWorkflowModelCatalog: () => ({
    hasError: false,
    isLoading: false,
    models: [
      {
        category: 'image',
        cost: 4,
        createdAt: '2026-11-01',
        isActive: true,
        key: 'maker/small',
        label: 'Small One',
        lifecycle: 'RECOMMENDED',
        qualityTier: 'standard',
      },
      {
        category: 'image',
        cost: 12,
        createdAt: '2026-11-01',
        isActive: true,
        key: 'maker/large',
        label: 'Large One',
        lifecycle: 'RECOMMENDED',
        qualityTier: 'high',
      },
      { category: 'video', key: 'new-video', label: 'New Video' },
      { category: 'image-edit', key: 'new-edit', label: 'New Edit' },
      { category: 'voice', key: 'elevenlabs/eleven_v4', label: 'Speech' },
      { category: 'voice', key: 'heygen/avatar', label: 'Avatar' },
    ],
  }),
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: vi.fn(() => ({
    refresh: vi.fn(),
    settings: {
      defaultImageModel: mocks.orgImageModel,
      defaultMusicModel: 'org-music-model',
    },
  })),
}));

async function pickOption(row: string, option: string) {
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: row })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole('combobox', { name: row }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
}

describe('BrandDetailDefaultModelsCard', () => {
  beforeEach(() => {
    mocks.retiredKeys = {};
    mocks.orgImageModel = 'org-image-model';
    mocks.patch.mockReset();
    mocks.notifyError.mockReset();
  });

  const brand = {
    defaultVideoModel: 'test-video-model',
  } as BrandDetailDefaultModelsCardProps['brand'];

  it('should render without crashing', () => {
    render(<BrandDetailDefaultModelsCard brand={brand} />);
    expect(screen.getByText('Default Models')).toBeInTheDocument();
    expect(screen.getByText('Video')).toBeInTheDocument();
  });

  it('saves a model for one task, and null to inherit again', async () => {
    mocks.patch.mockResolvedValue({});
    render(
      <BrandDetailDefaultModelsCard brand={{ ...brand, id: 'brand-1' }} />,
    );

    await pickOption('Image edits', 'New Edit');
    expect(mocks.patch).toHaveBeenLastCalledWith('brand-1', {
      defaultImageEditModel: 'new-edit',
    });

    await pickOption('Video', 'Inherit');
    expect(mocks.patch).toHaveBeenLastCalledWith('brand-1', {
      defaultVideoModel: null,
    });
  });

  it('shows the maker logo of a saved model in the control and the list', async () => {
    render(
      <BrandDetailDefaultModelsCard
        brand={{ ...brand, defaultVoiceModel: 'elevenlabs/eleven_v4' }}
      />,
    );

    const control = screen.getByRole('combobox', { name: 'Voice' });
    expectModelLogo(control, 'elevenlabs');
    fireEvent.click(control);
    expectModelLogo(
      await screen.findByRole('option', { name: 'Speech' }),
      'elevenlabs',
    );
  });

  it('clears retired image and video overrides on reload and keeps the other defaults', async () => {
    mocks.retiredKeys = { 'old-image': 'Old Image', 'old-video': 'Old Video' };
    const service = new BrandsService('test-token');
    const stored = {
      defaultImageModel: 'old-image',
      defaultVideoModel: 'old-video',
      defaultImageEditModel: 'new-edit',
    };
    const read = () =>
      resourceDocument({ ...stored }, { id: 'brand-1', type: 'brands' });
    installFakeHttpRoutes(service, {
      'GET slug?slug=test': read,
      'PATCH /brand-1': (body: unknown) => {
        Object.assign(stored, body);
        return read();
      },
    });
    mocks.patch.mockImplementation(service.patch.bind(service));
    const load = async () => (
      <BrandDetailDefaultModelsCard
        brand={await service.findOneBySlug('test')}
      />
    );
    const view = render(await load());
    expect(screen.getByText('Old Image was retired')).toBeInTheDocument();
    expect(screen.getByText('Old Video was retired')).toBeInTheDocument();

    await pickOption('Image', 'Inherit (org-image-model)');
    await pickOption('Video', 'Inherit');
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Video' })).toBeEnabled(),
    );
    view.unmount();
    render(await load());

    expect(stored).toEqual({
      defaultImageModel: null,
      defaultVideoModel: null,
      defaultImageEditModel: 'new-edit',
    });
    expect(screen.queryByText(/was retired/)).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Image' })).toHaveTextContent(
      'Inherit (org-image-model)',
    );
    expect(screen.getByRole('combobox', { name: 'Video' })).toHaveTextContent(
      'Inherit',
    );
    expect(screen.getAllByText('Set by Genfeed')).toHaveLength(3);
    expect(screen.getAllByText('Set by the organization')).toHaveLength(2);
  });

  it('shows the save error and keeps the retired override when the patch is refused', async () => {
    mocks.retiredKeys = { 'test-video-model': 'Old Video' };
    mocks.patch.mockRejectedValue(new Error('refused'));
    render(
      <BrandDetailDefaultModelsCard brand={{ ...brand, id: 'brand-1' }} />,
    );

    await pickOption('Video', 'Inherit');

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        'Could not save the model',
      ),
    );
    expect(screen.getByText('Old Video was retired')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Video' })).toBeEnabled();
  });

  it('saves a result instead of the model behind it', async () => {
    mocks.patch.mockResolvedValue({});
    render(
      <BrandDetailDefaultModelsCard brand={{ ...brand, id: 'brand-1' }} />,
    );

    await pickOption('Image', 'HD, now Large One');
    expect(mocks.patch).toHaveBeenLastCalledWith('brand-1', {
      defaultImageModel: 'choice:hd',
    });
  });

  it('names the result a brand inherits, never its stored key', () => {
    mocks.orgImageModel = 'choice:hd';
    render(<BrandDetailDefaultModelsCard brand={brand} />);

    expect(screen.getByRole('combobox', { name: 'Image' })).toHaveTextContent(
      'Inherit (HD, now Large One)',
    );
  });

  it('offers speech models only for voice', () => {
    render(<BrandDetailDefaultModelsCard brand={brand} />);

    fireEvent.click(screen.getByRole('combobox', { name: 'Voice' }));

    expect(screen.getByRole('option', { name: 'Speech' })).toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: 'Avatar' }),
    ).not.toBeInTheDocument();
  });

  it('lists the models as rows of a titled section, not inside a card', () => {
    const { container } = render(
      <BrandDetailDefaultModelsCard brand={brand} />,
    );
    expect(
      screen.getByRole('region', { name: 'Default Models' }),
    ).toBeInTheDocument();
    // The only surface is the section's own row group.
    const surfaces = container.querySelectorAll('.rounded-card');
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]).toHaveAttribute('data-settings-surface');
  });

  it('renders organization fallbacks when brand overrides are empty', () => {
    render(
      <BrandDetailDefaultModelsCard
        brand={{} as BrandDetailDefaultModelsCardProps['brand']}
      />,
    );

    expect(screen.getByText('Image')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Image' })).toHaveTextContent(
      'Inherit (org-image-model)',
    );
    expect(screen.getAllByText('Set by the organization')).toHaveLength(2);
    expect(screen.getAllByText('Set by Genfeed')).toHaveLength(4);
  });

  it('flags a retired brand override and saves the model picked instead', async () => {
    mocks.retiredKeys = { 'test-video-model': 'Old Video' };
    mocks.patch.mockResolvedValue({});
    const onRefreshBrand = vi.fn();
    render(
      <BrandDetailDefaultModelsCard
        brand={{ ...brand, id: 'brand-1' }}
        onRefreshBrand={onRefreshBrand}
      />,
    );

    expect(screen.getByText('Old Video was retired')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Pick new model' }));
    fireEvent.click(screen.getByRole('radio', { name: /New Video/ }));

    await waitFor(() =>
      expect(mocks.patch).toHaveBeenCalledWith('brand-1', {
        defaultVideoModel: 'new-video',
      }),
    );
    await waitFor(() => expect(onRefreshBrand).toHaveBeenCalled());
  });

  it('shows no retired flag when every default is active', () => {
    render(<BrandDetailDefaultModelsCard brand={brand} />);

    expect(
      screen.queryByRole('button', { name: 'Pick new model' }),
    ).not.toBeInTheDocument();
  });
});
