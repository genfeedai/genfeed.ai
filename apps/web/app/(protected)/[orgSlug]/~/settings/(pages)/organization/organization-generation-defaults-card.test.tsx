import '@testing-library/jest-dom/vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OrganizationGenerationDefaultsCard from './organization-generation-defaults-card';

const mocks = vi.hoisted(() => ({
  getOrganizationsService: vi.fn(),
  loggerError: vi.fn(),
  notificationsError: vi.fn(),
  notificationsSuccess: vi.fn(),
  organizationId: 'org-1',
  patchSettings: vi.fn(),
  refresh: vi.fn(),
  retiredKeys: {} as Record<string, string>,
  settings: {
    defaultCopywritingModel: 'gpt-4o',
    defaultImageEditModel: 'flux-edit',
    defaultImageModel: 'flux',
    defaultImageToVideoModel: 'kling',
    defaultModel: 'gpt-4o',
    defaultModelReview: 'claude-3-5',
    defaultModelUpdate: 'gpt-4o-mini',
    defaultMusicModel: 'suno',
    defaultRewritingModel: 'claude-3-5',
    defaultVideoModel: 'runway',
    defaultVoiceModel: 'elevenlabs/eleven_v4',
    enabledModelIds: ['text-1', 'text-2', 'text-3'],
  } as Record<string, unknown>,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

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
      { category: 'text', id: 'text-1', key: 'gpt-4o', label: 'GPT-4o' },
      { category: 'text', id: 'text-2', key: 'gpt-4o-mini', label: 'Mini' },
      { category: 'text', id: 'text-3', key: 'claude-3-5', label: 'Claude' },
      { category: 'text', id: 'text-4', key: 'disabled', label: 'Disabled' },
    ],
  }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    organizationId: mocks.organizationId,
  }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getOrganizationsService,
}));

vi.mock('@hooks/data/elements/use-elements/use-elements', () => ({
  useElements: () => ({
    imageEditModels: [
      { id: 'edit-1', key: 'flux-edit', label: 'Flux Edit' },
      { id: 'edit-2', key: 'seedream-edit', label: 'Seedream Edit' },
    ],
    imageModels: [
      { id: 'image-1', key: 'flux', label: 'Flux' },
      { id: 'image-2', key: 'seedream', label: 'Seedream' },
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
    ],
    musicModels: [
      { id: 'music-1', key: 'suno', label: 'Suno' },
      { id: 'music-2', key: 'udio', label: 'Udio' },
    ],
    videoModels: [
      { id: 'video-1', key: 'runway', label: 'Runway' },
      { id: 'video-2', key: 'kling', label: 'Kling' },
      {
        category: 'video',
        cost: 40,
        createdAt: '2026-11-01',
        isActive: true,
        key: 'maker/film',
        label: 'Film One',
        lifecycle: 'RECOMMENDED',
        qualityTier: 'high',
      },
    ],
    voiceModels: [
      { id: 'voice-1', key: 'elevenlabs/eleven_v4', label: 'ElevenLabs' },
      { id: 'voice-2', key: 'heygen/avatar', label: 'Avatar' },
    ],
  }),
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({
    refresh: mocks.refresh,
    settings: mocks.settings,
  }),
}));

vi.mock('@services/core/logger.service', () => ({
  logger: {
    error: mocks.loggerError,
  },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: mocks.notificationsError,
      success: mocks.notificationsSuccess,
    }),
  },
}));

vi.mock('@services/organization/organizations.service', () => ({
  OrganizationsService: {
    getInstance: () => ({
      patchSettings: mocks.patchSettings,
    }),
  },
}));

vi.mock('@ui/card/Card', () => ({
  default: ({
    children,
    className,
    label,
  }: {
    children: ReactNode;
    className?: string;
    label?: string;
  }) => (
    <section className={className}>
      {label ? <h2>{label}</h2> : null}
      {children}
    </section>
  ),
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    children,
    isDisabled,
    onClick,
    type = 'button',
  }: {
    children: ReactNode;
    isDisabled?: boolean;
    onClick?: () => void;
    type?: 'button' | 'submit';
  }) => (
    <button type={type} disabled={isDisabled} onClick={onClick}>
      {children}
    </button>
  ),
}));

vi.mock('@ui/primitives/select', () => ({
  Select: ({
    children,
    disabled,
    onValueChange,
    value,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onValueChange: (value: string) => void;
    value: string;
  }) => (
    <select
      disabled={disabled}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    >
      {children}
    </select>
  ),
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectGroup: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <option value={value}>{children}</option>
  ),
  SelectLabel: () => null,
  SelectSeparator: () => null,
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

const access = vi.hoisted(() => ({ canManage: true }));

vi.mock('@/features/settings/access/use-can-manage-organization', () => ({
  useCanManageOrganization: () => access.canManage,
}));

describe('OrganizationGenerationDefaultsCard', () => {
  beforeEach(() => {
    access.canManage = true;
    vi.clearAllMocks();
    mocks.retiredKeys = {};
    mocks.organizationId = 'org-1';
    mocks.settings = {
      defaultCopywritingModel: 'gpt-4o',
      defaultImageEditModel: 'flux-edit',
      defaultImageModel: 'flux',
      defaultImageToVideoModel: 'kling',
      defaultModel: 'gpt-4o',
      defaultModelReview: 'claude-3-5',
      defaultModelUpdate: 'gpt-4o-mini',
      defaultMusicModel: 'suno',
      defaultRewritingModel: 'claude-3-5',
      defaultVideoModel: 'runway',
      defaultVoiceModel: 'elevenlabs/eleven_v4',
      enabledModelIds: ['text-1', 'text-2', 'text-3'],
    };
    mocks.getOrganizationsService.mockResolvedValue({
      patchSettings: mocks.patchSettings,
    });
    mocks.patchSettings.mockResolvedValue({});
    mocks.refresh.mockResolvedValue(undefined);
  });

  it('renders existing text and media generation defaults', () => {
    render(<OrganizationGenerationDefaultsCard />);

    expect(screen.getByText('Generation Defaults')).toBeInTheDocument();
    expect(screen.getByText('Text Content')).toBeInTheDocument();
    expect(screen.getByText('Media')).toBeInTheDocument();

    const selects = screen.getAllByRole('combobox');
    expect(selects[0]).toHaveValue('gpt-4o');
    expect(selects[1]).toHaveValue('claude-3-5');
    expect(selects[2]).toHaveValue('gpt-4o');
    expect(selects[3]).toHaveValue('claude-3-5');
    expect(selects[4]).toHaveValue('gpt-4o-mini');
    expect(selects[5]).toHaveValue('flux');
    expect(selects[6]).toHaveValue('flux-edit');
    expect(selects[7]).toHaveValue('runway');
    expect(selects[8]).toHaveValue('kling');
    expect(selects[9]).toHaveValue('elevenlabs/eleven_v4');
    expect(selects[10]).toHaveValue('suno');
  });

  it('saves selected defaults and converts auto selections to null', async () => {
    render(<OrganizationGenerationDefaultsCard />);

    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'claude-3-5' } });
    fireEvent.change(selects[1], { target: { value: 'none' } });
    fireEvent.change(selects[2], { target: { value: 'none' } });
    fireEvent.change(selects[3], { target: { value: 'gpt-4o-mini' } });
    fireEvent.change(selects[4], { target: { value: 'claude-3-5' } });
    fireEvent.change(selects[5], { target: { value: 'seedream' } });
    fireEvent.change(selects[6], { target: { value: 'seedream-edit' } });
    fireEvent.change(selects[7], { target: { value: 'kling' } });
    fireEvent.change(selects[8], { target: { value: 'runway' } });
    fireEvent.change(selects[9], { target: { value: 'none' } });
    fireEvent.change(selects[10], { target: { value: 'udio' } });

    fireEvent.click(
      screen.getByRole('button', { name: 'Save Generation Defaults' }),
    );

    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalledWith('org-1', {
        defaultCopywritingModel: 'claude-3-5',
        defaultImageEditModel: 'seedream-edit',
        defaultImageModel: 'seedream',
        defaultImageToVideoModel: 'runway',
        defaultModel: null,
        defaultModelReview: 'gpt-4o-mini',
        defaultModelUpdate: 'claude-3-5',
        defaultMusicModel: 'udio',
        defaultRewritingModel: null,
        defaultVideoModel: 'kling',
        defaultVoiceModel: null,
      });
      expect(mocks.refresh).toHaveBeenCalled();
      expect(mocks.notificationsSuccess).toHaveBeenCalledWith(
        'Organization generation defaults saved',
      );
    });
  });

  it('saves a result for media, and exact models for what has none', async () => {
    render(<OrganizationGenerationDefaultsCard />);

    const selects = screen.getAllByRole('combobox');
    const image = within(selects[5]);
    expect(
      image.getByRole('option', { name: 'HD, now Large One' }),
    ).toHaveValue('choice:hd');
    // Image edits and music have no results, so they list models only.
    for (const select of [selects[6], selects[10]]) {
      for (const option of within(select).getAllByRole('option')) {
        expect(option.getAttribute('value')).not.toMatch(/^choice:/);
      }
    }

    fireEvent.change(selects[5], { target: { value: 'choice:hd' } });
    fireEvent.click(
      screen.getByRole('button', { name: 'Save Generation Defaults' }),
    );

    await waitFor(() =>
      expect(mocks.patchSettings).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({
          defaultImageEditModel: 'flux-edit',
          defaultImageModel: 'choice:hd',
        }),
      ),
    );
  });

  it('names the enabled text models instead of showing their record ids', () => {
    render(<OrganizationGenerationDefaultsCard />);

    const [writing] = screen.getAllByRole('combobox');
    expect(
      within(writing)
        .getAllByRole('option')
        .slice(1)
        .map((option) => option.textContent),
    ).toEqual(['Claude', 'GPT-4o', 'Mini']);
  });

  it('keeps a saved model that is no longer enabled selected', () => {
    mocks.settings = {
      ...mocks.settings,
      defaultCopywritingModel: 'vendor/gone',
    };

    render(<OrganizationGenerationDefaultsCard />);

    const [writing] = screen.getAllByRole('combobox');
    expect(writing).toHaveValue('vendor/gone');
  });

  it('reports missing organization context and save failures', async () => {
    mocks.organizationId = '';
    const { rerender } = render(<OrganizationGenerationDefaultsCard />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Save Generation Defaults' }),
    );
    expect(mocks.notificationsError).toHaveBeenCalledWith(
      'Organization context is unavailable',
    );

    mocks.organizationId = 'org-1';
    mocks.patchSettings.mockRejectedValueOnce(new Error('save failed'));
    rerender(<OrganizationGenerationDefaultsCard />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Save Generation Defaults' }),
    );

    await waitFor(() => {
      expect(mocks.loggerError).toHaveBeenCalledWith(
        'Failed to save organization generation defaults',
        expect.any(Error),
      );
      expect(mocks.notificationsError).toHaveBeenCalledWith(
        'Failed to save organization generation defaults',
      );
    });
  });

  it('falls back to auto when settings are empty', () => {
    mocks.settings = {};

    render(<OrganizationGenerationDefaultsCard />);

    for (const select of screen.getAllByRole('combobox')) {
      expect(select).toHaveValue('none');
    }
  });

  it('flags a saved default that was retired', () => {
    mocks.retiredKeys = { flux: 'Old Flux' };

    render(<OrganizationGenerationDefaultsCard />);

    expect(screen.getByText('Old Flux was retired')).toBeInTheDocument();
  });

  it('shows no retired flag when every default is active', () => {
    render(<OrganizationGenerationDefaultsCard />);

    expect(screen.queryByText(/was retired/)).not.toBeInTheDocument();
  });

  it('keeps every default readable but offers no change to a member who cannot save', () => {
    access.canManage = false;
    render(<OrganizationGenerationDefaultsCard />);

    const controls = screen.getAllByRole('combobox');
    expect(controls).toHaveLength(11);
    for (const control of controls) expect(control).toBeDisabled();
    expect(
      screen.queryByRole('button', { name: 'Save Generation Defaults' }),
    ).toBeNull();
    expect(
      screen.getByText('Only owners and admins can change these settings.'),
    ).toBeVisible();
  });
});
