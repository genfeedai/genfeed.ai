import '@testing-library/jest-dom/vitest';
import { queryClientWrapper } from '@app-tests/query-client.harness';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OrganizationIdentityDefaultsCard from './organization-identity-defaults-card';

const mocks = vi.hoisted(() => ({
  avatars: [
    {
      id: 'avatar-1',
      ingredientUrl: 'https://example.test/avatar.png',
      metadataLabel: 'Founder Avatar',
    },
    {
      id: 'avatar-2',
      metadataLabel: 'Operator Avatar',
    },
  ],
  brandSlug: 'brand-one',
  getOrganizationsService: vi.fn(),
  hasNoAssignedBrand: false,
  isLoadingAvatars: false,
  isLoadingCatalog: false,
  loggerError: vi.fn(),
  notificationsError: vi.fn(),
  notificationsSuccess: vi.fn(),
  organizationId: 'org-1',
  patchSettings: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  settings: {
    defaultAvatarIngredientId: 'avatar-1',
    defaultVoiceId: 'voice-1',
  } as Record<string, unknown>,
  voices: [
    {
      externalVoiceId: 'external-1',
      id: 'voice-1',
      metadataLabel: 'Narrator',
      provider: 'elevenlabs',
    },
    {
      externalVoiceId: 'external-2',
      id: 'voice-2',
      metadataLabel: 'Host',
      provider: 'openai',
    },
  ],
}));

vi.mock('@genfeedai/hooks/navigation/use-settings-href', () => ({
  useSettingsHref: () => (path: string) => path.slice(path.indexOf('?')),
  useSettingsModalHref: () => (pageId: string) =>
    `?settings=${encodeURIComponent(pageId)}`,
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    organizationId: mocks.organizationId,
  }),
}));

vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({ useHasNoAssignedBrand: () => mocks.hasNoAssignedBrand }),
);

vi.mock('@helpers/voice/default-voice-ref.helper', () => ({
  buildDefaultVoiceRefFromVoice: (
    voice: { id?: string; provider?: string } | null,
  ) => (voice ? { id: voice.id, provider: voice.provider } : null),
  matchesDefaultVoice: (
    settings: { defaultVoiceId?: string },
    voice: { id: string },
  ) => settings.defaultVoiceId === voice.id,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getOrganizationsService,
}));

vi.mock('@/hooks/data/ingredients/use-avatar-images/use-avatar-images', () => ({
  useAvatarImages: () => ({
    avatars: mocks.avatars,
    isLoading: mocks.isLoadingAvatars,
  }),
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({
    refresh: mocks.refresh,
    settings: mocks.settings,
  }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: mocks.brandSlug,
    href: (path: string) => `/org/brand${path}`,
    orgHref: (path: string) => `/org${path}`,
  }),
}));

vi.mock('@/features/library/voices/hooks/use-voice-catalog', () => ({
  useVoiceCatalog: () => ({
    isLoading: mocks.isLoadingCatalog,
    voices: mocks.voices,
  }),
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    assetsEndpoint: 'https://cdn.genfeed.ai/assets',
  },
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
    'data-testid': testId,
  }: {
    children: ReactNode;
    className?: string;
    label?: string;
    'data-testid'?: string;
  }) => (
    <section className={className} data-testid={testId}>
      {label ? <h2>{label}</h2> : null}
      {children}
    </section>
  ),
}));

vi.mock('@ui/display/selected-avatar-preview/SelectedAvatarPreview', () => ({
  default: ({
    imageAlt,
    imageUrl,
    title,
  }: {
    imageAlt: string;
    imageUrl: string;
    title: string;
  }) => (
    <figure>
      <div aria-label={imageAlt} data-image-url={imageUrl} role="img" />
      <figcaption>{title}</figcaption>
    </figure>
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
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <option value={value}>{children}</option>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

vi.mock('@utils/media/ingredient-type.util', () => ({
  getIngredientDisplayLabel: (ingredient?: { metadataLabel?: string } | null) =>
    ingredient?.metadataLabel ?? '',
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
  useRouter: () => ({
    push: mocks.push,
  }),
}));

const access = vi.hoisted(() => ({ canManage: true }));

vi.mock('@/features/settings/access/use-can-manage-organization', () => ({
  useCanManageOrganization: () => access.canManage,
}));

describe('OrganizationIdentityDefaultsCard', () => {
  beforeEach(() => {
    access.canManage = true;
    vi.clearAllMocks();
    mocks.avatars = [
      {
        id: 'avatar-1',
        ingredientUrl: 'https://example.test/avatar.png',
        metadataLabel: 'Founder Avatar',
      },
      {
        id: 'avatar-2',
        metadataLabel: 'Operator Avatar',
      },
    ];
    mocks.brandSlug = 'brand-one';
    mocks.hasNoAssignedBrand = false;
    mocks.isLoadingAvatars = false;
    mocks.isLoadingCatalog = false;
    mocks.organizationId = 'org-1';
    mocks.settings = {
      defaultAvatarIngredientId: 'avatar-1',
      defaultVoiceId: 'voice-1',
    };
    mocks.voices = [
      {
        externalVoiceId: 'external-1',
        id: 'voice-1',
        metadataLabel: 'Narrator',
        provider: 'elevenlabs',
      },
      {
        externalVoiceId: 'external-2',
        id: 'voice-2',
        metadataLabel: 'Host',
        provider: 'openai',
      },
    ];
    mocks.getOrganizationsService.mockResolvedValue({
      patchSettings: mocks.patchSettings,
    });
    mocks.patchSettings.mockResolvedValue({});
    mocks.refresh.mockResolvedValue(undefined);
  });

  it('renders current avatar and voice defaults with library navigation', () => {
    render(<OrganizationIdentityDefaultsCard />, {
      wrapper: queryClientWrapper(),
    });

    expect(
      screen.getByTestId('org-identity-defaults-card'),
    ).toBeInTheDocument();
    expect(screen.getByText('Organization Identity')).toBeInTheDocument();
    expect(screen.getAllByText('Founder Avatar').length).toBeGreaterThan(0);
    expect(
      screen.getByText(
        /Current avatar: Founder Avatar\. Current voice: Narrator/,
      ),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Browse Avatar Library' }),
    );
    expect(mocks.push).toHaveBeenCalledWith(
      '/org/brand/library/assets?type=avatar',
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Browse Voice Library' }),
    );
    expect(mocks.push).toHaveBeenCalledWith('/org/brand/library/voices');
  });

  it('tells a member without a brand to ask for one and requests no list', async () => {
    const fetchAvatarPage = vi.fn().mockRejectedValue(new Error('refused'));
    const fetchVoices = vi.fn().mockRejectedValue(new Error('refused'));
    mocks.hasNoAssignedBrand = true;
    mocks.getOrganizationsService.mockResolvedValue({
      fetchAvatarPage,
      fetchVoices,
    });
    render(<OrganizationIdentityDefaultsCard />, {
      wrapper: queryClientWrapper(),
    });

    expect(screen.getByText('Organization Identity')).toBeInTheDocument();
    expect(
      await screen.findByText('No brand is assigned to you'),
    ).toBeInTheDocument();
    // The small notice: the page-size one is taller than the card it replaces.
    expect(
      screen.getByTestId('org-identity-defaults-card').querySelector('svg'),
    ).toHaveClass('size-6');
    expect(screen.queryByText(/could not be loaded/)).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save Organization Identity' }),
    ).not.toBeInTheDocument();
    expect(fetchAvatarPage).not.toHaveBeenCalled();
    expect(fetchVoices).not.toHaveBeenCalled();
  });

  it('reads an unnamed default avatar as untitled, not as missing', () => {
    mocks.avatars = [{ id: 'avatar-1', metadataLabel: '' }];
    render(<OrganizationIdentityDefaultsCard />, {
      wrapper: queryClientWrapper(),
    });

    expect(
      screen.getByText(/Current avatar: Untitled asset\./),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: 'Untitled asset' }),
    ).toBeInTheDocument();
  });

  it('reads an unnamed default voice as untitled, not as its ID', () => {
    mocks.voices = [
      {
        externalVoiceId: 'external-1',
        id: 'voice-1',
        metadataLabel: '',
        provider: 'elevenlabs',
      },
    ];
    render(<OrganizationIdentityDefaultsCard />, {
      wrapper: queryClientWrapper(),
    });

    expect(
      screen.getByText(/Current voice: Untitled voice/),
    ).toBeInTheDocument();
  });

  it('offers a reconnect link when HeyGen rejects the saved credentials', async () => {
    const credentialsInvalid = {
      errors: [{ code: 'HEYGEN_CREDENTIALS_INVALID', status: '502' }],
    };
    mocks.getOrganizationsService.mockResolvedValue({
      fetchAvatarPage: vi.fn().mockRejectedValue(credentialsInvalid),
      fetchVoices: vi.fn().mockRejectedValue(credentialsInvalid),
      patchSettings: mocks.patchSettings,
    });
    render(<OrganizationIdentityDefaultsCard />, {
      wrapper: queryClientWrapper(),
    });

    const link = await screen.findByRole('link', { name: 'Reconnect HeyGen' });
    expect(link).toHaveAttribute(
      'href',
      '?settings=organization%2Fintegrations',
    );
  });

  it('falls back to the CDN placeholder when the avatar has no image', () => {
    render(<OrganizationIdentityDefaultsCard />, {
      wrapper: queryClientWrapper(),
    });

    expect(screen.getByRole('img', { name: 'Founder Avatar' })).toHaveAttribute(
      'data-image-url',
      'https://example.test/avatar.png',
    );

    // avatar-2 has no ingredientUrl. The fallback used to be the
    // site-relative '/placeholders/portrait.jpg', which the app does not
    // serve from `public/` — it 404s. It must resolve against the CDN.
    fireEvent.change(screen.getAllByRole('combobox')[0], {
      target: { value: 'avatar-2' },
    });

    expect(
      screen.getByRole('img', { name: 'Operator Avatar' }),
    ).toHaveAttribute(
      'data-image-url',
      'https://cdn.genfeed.ai/assets/placeholders/portrait.jpg',
    );
  });

  it('saves selected avatar and voice defaults', async () => {
    render(<OrganizationIdentityDefaultsCard />, {
      wrapper: queryClientWrapper(),
    });

    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'avatar-2' } });
    fireEvent.change(selects[1], { target: { value: 'voice-2' } });

    fireEvent.click(
      screen.getByRole('button', { name: 'Save Organization Identity' }),
    );

    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalledWith('org-1', {
        defaultAvatarIngredientId: 'avatar-2',
        defaultAvatarRef: null,
        defaultVoiceId: 'voice-2',
        defaultVoiceProvider: 'openai',
        defaultVoiceRef: { id: 'voice-2', provider: 'openai' },
      });
      expect(mocks.refresh).toHaveBeenCalled();
      expect(mocks.notificationsSuccess).toHaveBeenCalledWith(
        'Organization identity defaults saved',
      );
    });
  });

  it('clears defaults and routes organization-level users to brand selection', async () => {
    mocks.brandSlug = '';
    render(<OrganizationIdentityDefaultsCard />, {
      wrapper: queryClientWrapper(),
    });

    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'none' } });
    fireEvent.change(selects[1], { target: { value: 'none' } });
    fireEvent.click(
      screen.getByRole('button', { name: 'Save Organization Identity' }),
    );

    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalledWith('org-1', {
        defaultAvatarIngredientId: null,
        defaultAvatarRef: null,
        defaultVoiceId: null,
        defaultVoiceProvider: null,
        defaultVoiceRef: null,
      });
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Select a Brand to Browse Avatars' }),
    );
    expect(mocks.push).toHaveBeenCalledWith(
      expect.stringContaining('settings=organization%2Fbrands'),
    );
  });

  it('renders empty/loading states and reports save failures', async () => {
    mocks.avatars = [];
    mocks.isLoadingCatalog = true;
    mocks.settings = {};
    const { rerender } = render(<OrganizationIdentityDefaultsCard />, {
      wrapper: queryClientWrapper(),
    });

    expect(
      screen.getByText(/No avatar ingredients are available yet/),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('combobox')[1]).toBeDisabled();
    expect(
      screen.getByText(
        /Current avatar: No default\. Current voice: No organization default voice/,
      ),
    ).toBeInTheDocument();

    mocks.organizationId = '';
    rerender(<OrganizationIdentityDefaultsCard />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Save Organization Identity' }),
    );
    expect(mocks.notificationsError).toHaveBeenCalledWith(
      'Organization context is unavailable',
    );

    mocks.organizationId = 'org-1';
    mocks.patchSettings.mockRejectedValueOnce(new Error('save failed'));
    rerender(<OrganizationIdentityDefaultsCard />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Save Organization Identity' }),
    );

    await waitFor(() => {
      expect(mocks.loggerError).toHaveBeenCalledWith(
        'Failed to save organization identity defaults',
        expect.any(Error),
      );
      expect(mocks.notificationsError).toHaveBeenCalledWith(
        'Failed to save organization identity defaults',
      );
    });
  });

  it('keeps the defaults readable but offers no change to a member who cannot save', () => {
    access.canManage = false;
    render(<OrganizationIdentityDefaultsCard />, {
      wrapper: queryClientWrapper(),
    });

    const controls = screen.getAllByRole('combobox');
    expect(controls).toHaveLength(2);
    for (const control of controls) expect(control).toBeDisabled();
    expect(
      screen.queryByRole('button', { name: 'Save Organization Identity' }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Browse Avatar Library' }),
    ).toBeEnabled();
  });
});

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
