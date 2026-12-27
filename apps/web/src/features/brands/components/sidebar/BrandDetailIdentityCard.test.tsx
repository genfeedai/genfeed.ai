// @vitest-environment jsdom

import type { HeyGenCatalogAvatar } from '@genfeedai/contracts/interfaces';
import type { Voice } from '@models/ingredients/voice.model';
import type { BrandDetailIdentityCardProps } from '@props/pages/brand-detail.props';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import BrandDetailIdentityCard from '@/features/brands/components/sidebar/BrandDetailIdentityCard';
import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockUseBrand = vi.fn();
const mockUseOrganization = vi.fn();
const mockUseAvatarImages = vi.fn();
const mockUseVoiceCatalog = vi.fn();
const mockUseHeyGenCatalog = vi.fn();
const mockPush = vi.fn();

const {
  loggerErrorMock,
  notifyErrorMock,
  notifySuccessMock,
  updateAgentConfigMock,
} = vi.hoisted(() => ({
  loggerErrorMock: vi.fn(),
  notifyErrorMock: vi.fn(),
  notifySuccessMock: vi.fn(),
  updateAgentConfigMock: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@genfeedai/hooks/navigation/use-settings-href', () => ({
  useSettingsModalHref: () => (pageId: string) =>
    `?settings=${encodeURIComponent(pageId)}`,
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => mockUseBrand(),
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => mockUseOrganization(),
}));

vi.mock('@/hooks/data/ingredients/use-avatar-images/use-avatar-images', () => ({
  useAvatarImages: () => mockUseAvatarImages(),
}));

vi.mock('@/features/library/voices/hooks/use-voice-catalog', () => ({
  useVoiceCatalog: () => mockUseVoiceCatalog(),
}));

vi.mock('@/hooks/data/integrations/use-heygen-catalog', () => ({
  useHeyGenCatalog: () => mockUseHeyGenCatalog(),
}));

vi.mock('@hooks/auth/use-authed-query/use-authed-query', () => ({
  useAuthedQuery: () => ({ data: [], isLoading: false, isError: false }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    updateAgentConfig: updateAgentConfigMock,
  }),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: notifyErrorMock,
      success: notifySuccessMock,
    }),
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: {
    error: loggerErrorMock,
  },
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/other-brand/settings/brands/brand-1',
  useParams: () => ({}),
  useRouter: () => ({
    push: mockPush,
  }),
}));

vi.mock('@ui/media-player/MediaPlayer', () => ({
  default: ({ src, label }: { src?: string | null; label: string }) => (
    <div>{`${label}:${src ?? 'no-preview'}`}</div>
  ),
}));

vi.mock('@ui/card/Card', () => ({
  default: ({ children, ...props }: { children: ReactNode }) => (
    <div {...props}>{children}</div>
  ),
}));

vi.mock('@ui/display/selected-avatar-preview/SelectedAvatarPreview', () => ({
  default: () => <div>Selected Avatar Preview</div>,
}));

// Radix Select needs pointer APIs jsdom lacks; this stub keeps the value
// contract (onValueChange fires with the picked item's value) without them.
vi.mock('@ui/primitives/select', async () => {
  const { createContext, useContext } = await import('react');
  const ValueChangeContext = createContext<(value: string) => void>(
    () => undefined,
  );

  return {
    Select: ({
      children,
      onValueChange,
    }: {
      children: ReactNode;
      onValueChange?: (value: string) => void;
    }) => (
      <ValueChangeContext.Provider value={onValueChange ?? (() => undefined)}>
        <div>{children}</div>
      </ValueChangeContext.Provider>
    ),
    SelectContent: ({ children }: { children: ReactNode }) => (
      <div>{children}</div>
    ),
    SelectItem: ({
      children,
      value,
      disabled,
    }: {
      children: ReactNode;
      value: string;
      disabled?: boolean;
    }) => {
      const onValueChange = useContext(ValueChangeContext);

      return (
        <button
          data-value={value}
          disabled={disabled}
          onClick={() => onValueChange(value)}
          type="button"
        >
          {children}
        </button>
      );
    },
    SelectTrigger: ({ children, ...props }: { children: ReactNode }) => (
      <button type="button" {...props}>
        {children}
      </button>
    ),
    SelectValue: ({ placeholder }: { placeholder?: string }) => (
      <span>{placeholder}</span>
    ),
  };
});

function createVoice(overrides: Partial<Voice> = {}): Voice {
  return {
    externalVoiceId: 'voice-ext-1',
    id: 'voice-1',
    metadataLabel: 'Rachel',
    provider: 'heygen',
    sampleAudioUrl: 'https://example.com/rachel.mp3',
    voiceSource: 'catalog',
    ...overrides,
  } as Voice;
}

describe('BrandDetailIdentityCard.tsx', () => {
  const props: BrandDetailIdentityCardProps = {
    brand: {
      agentConfig: {},
      id: 'brand-1',
      label: 'Test Brand',
      slug: 'owner-brand',
      organization: { slug: 'acme' },
      scope: 'BRAND',
      // Partial fixture: this card consumes identity fields and the owner slug.
    } as unknown as BrandDetailIdentityCardProps['brand'],
    brandId: 'brand-1',
    onRefreshBrand: vi.fn().mockResolvedValue(undefined),
  };

  const refreshBrands = vi.fn().mockResolvedValue(undefined);

  function mockDefaults(): void {
    mockUseBrand.mockReturnValue({
      organizationId: 'org-1',
      refreshBrands,
    });
    mockUseOrganization.mockReturnValue({ settings: {} });
    mockUseAvatarImages.mockReturnValue({ avatars: [], isLoading: false });
    mockUseVoiceCatalog.mockReturnValue({ isLoading: false, voices: [] });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseHeyGenCatalog.mockReturnValue({
      avatars: [],
      voices: [],
      error: null,
      isLoading: false,
    });
    updateAgentConfigMock.mockResolvedValue(undefined);
  });

  it('offers a reconnect link when HeyGen rejects the saved credentials', () => {
    mockDefaults();
    mockUseHeyGenCatalog.mockReturnValue({
      avatars: [],
      voices: [],
      error:
        'HeyGen rejected the saved credentials. Reconnect HeyGen in Integrations.',
      isLoading: false,
      isReconnectRequired: true,
    });
    render(<BrandDetailIdentityCard {...props} />);
    expect(screen.getByRole('status')).toHaveTextContent('Reconnect HeyGen');
    expect(
      screen.getByRole('link', { name: 'Reconnect HeyGen' }),
    ).toHaveAttribute('href', '?settings=organization%2Fintegrations');
  });

  it('names an unnamed avatar in the picker and in the summary', () => {
    mockDefaults();
    mockUseAvatarImages.mockReturnValue({
      avatars: [{ id: 'avatar-1' }],
      isLoading: false,
    });
    render(
      <BrandDetailIdentityCard
        {...props}
        brand={{
          ...props.brand,
          agentConfig: { defaultAvatarIngredientId: 'avatar-1' },
        }}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Untitled asset' }),
    ).toHaveAttribute('data-value', 'avatar-1');
    expect(screen.getByTestId('brand-identity-card')).toHaveTextContent(
      /avatar[^.]*: Untitled asset/i,
    );
  });

  it('names an unnamed voice in the picker and in its preview', () => {
    mockDefaults();
    mockUseVoiceCatalog.mockReturnValue({
      isLoading: false,
      voices: [
        createVoice({
          id: 'voice-1',
          metadataLabel: undefined,
          sampleAudioUrl: 'https://example.com/voice.mp3',
        }),
      ],
    });
    render(
      <BrandDetailIdentityCard
        {...props}
        brand={{ ...props.brand, agentConfig: { defaultVoiceId: 'voice-1' } }}
      />,
    );
    expect(
      screen.getByRole('button', { name: /^Untitled voice/ }),
    ).toHaveAttribute('data-value', 'voice-1');
    expect(
      screen.getByTestId('brand-default-voice-preview-label'),
    ).toHaveTextContent('Untitled voice (heygen)');
  });

  it('shows no reconnect link for a plain catalogue outage', () => {
    mockDefaults();
    mockUseHeyGenCatalog.mockReturnValue({
      avatars: [],
      voices: [],
      error: 'HeyGen voices could not be loaded.',
      isLoading: false,
      isReconnectRequired: false,
    });
    render(<BrandDetailIdentityCard {...props} />);
    expect(
      screen.queryByRole('link', { name: 'Reconnect HeyGen' }),
    ).not.toBeInTheDocument();
  });

  it('browses resources in the edited brand rather than the current URL brand', () => {
    mockDefaults();
    render(<BrandDetailIdentityCard {...props} />);
    fireEvent.click(
      screen.getByRole('button', { name: /Browse Avatar Library/i }),
    );
    expect(mockPush).toHaveBeenLastCalledWith(
      '/acme/owner-brand/library/assets?type=avatar',
    );
    fireEvent.click(
      screen.getByRole('button', { name: /Browse Voice Library/i }),
    );
    expect(mockPush).toHaveBeenLastCalledWith(
      '/acme/owner-brand/library/voices',
    );
  });

  it('renders a preview for the selected brand voice', async () => {
    mockUseBrand.mockReturnValue({
      organizationId: 'org-1',
      refreshBrands: vi.fn().mockResolvedValue(undefined),
    });
    mockUseOrganization.mockReturnValue({
      settings: {
        defaultVoiceId: null,
        defaultVoiceRef: null,
      },
    });
    mockUseAvatarImages.mockReturnValue({
      avatars: [],
      isLoading: false,
    });
    mockUseVoiceCatalog.mockReturnValue({
      isLoading: false,
      voices: [
        createVoice({
          id: 'voice-brand',
          metadataLabel: 'Elizabeth',
          sampleAudioUrl: 'https://example.com/elizabeth.mp3',
        }),
      ],
    });

    render(
      <BrandDetailIdentityCard
        {...props}
        brand={{
          ...props.brand,
          agentConfig: {
            defaultVoiceId: 'voice-brand',
          },
        }}
      />,
    );

    expect(
      await screen.findByTestId('brand-default-voice-preview'),
    ).toBeInTheDocument();
    expect(screen.getByText('Selected voice preview')).toBeInTheDocument();
    expect(
      screen.getByTestId('brand-default-voice-preview-label'),
    ).toHaveTextContent('Elizabeth (heygen)');
    expect(
      screen.getByText('Elizabeth:https://example.com/elizabeth.mp3'),
    ).toBeInTheDocument();
  });

  it('renders organization fallback preview when no brand voice is selected', async () => {
    const fallbackVoice = createVoice({
      externalVoiceId: 'voice-org-ext',
      id: 'voice-org',
      metadataLabel: 'Fallback Voice',
      provider: 'elevenlabs',
      sampleAudioUrl: 'https://example.com/fallback.mp3',
    });

    mockUseBrand.mockReturnValue({
      organizationId: 'org-1',
      refreshBrands: vi.fn().mockResolvedValue(undefined),
    });
    mockUseOrganization.mockReturnValue({
      settings: {
        defaultVoiceId: 'voice-org',
        defaultVoiceRef: {
          externalVoiceId: 'voice-org-ext',
          provider: 'elevenlabs',
          source: 'catalog',
        },
      },
    });
    mockUseAvatarImages.mockReturnValue({
      avatars: [],
      isLoading: false,
    });
    mockUseVoiceCatalog.mockReturnValue({
      isLoading: false,
      voices: [fallbackVoice],
    });

    render(<BrandDetailIdentityCard {...props} />);

    expect(
      await screen.findByTestId('brand-default-voice-preview'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Organization fallback preview'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('brand-default-voice-preview-label'),
    ).toHaveTextContent('Fallback Voice (elevenlabs)');
    expect(
      screen.getByText('Fallback Voice:https://example.com/fallback.mp3'),
    ).toBeInTheDocument();
  });

  it('saves the selected avatar and voice defaults', async () => {
    mockDefaults();
    mockUseAvatarImages.mockReturnValue({
      avatars: [
        { id: 'avatar-1', ingredientUrl: 'https://example.com/a.png' },
        { id: 'avatar-2', ingredientUrl: 'https://example.com/b.png' },
      ],
      isLoading: false,
    });
    mockUseVoiceCatalog.mockReturnValue({
      isLoading: false,
      voices: [createVoice({ id: 'voice-1' })],
    });

    render(<BrandDetailIdentityCard {...props} />);

    fireEvent.click(screen.getByRole('button', { name: 'Rachel (heygen)' }));
    fireEvent.click(screen.getByTestId('save-brand-identity'));

    await waitFor(() =>
      expect(updateAgentConfigMock).toHaveBeenCalledWith(
        'brand-1',
        expect.objectContaining({
          defaultAvatarIngredientId: null,
          defaultVoiceId: 'voice-1',
        }),
      ),
    );

    expect(refreshBrands).toHaveBeenCalledOnce();
    expect(props.onRefreshBrand).toHaveBeenCalledOnce();
    expect(notifySuccessMock).toHaveBeenCalledWith(
      'Brand identity defaults saved',
    );
  });

  it('saves the personal native look with its connection and disables unavailable looks', async () => {
    mockDefaults();
    const ready: HeyGenCatalogAvatar = {
      avatarId: 'look-1',
      name: 'Founder',
      gender: null,
      preview: 'https://example.com/look.png',
      index: 0,
      avatarRef: {
        version: 1,
        source: 'heygen-look',
        provider: 'heygen',
        lookId: 'look-1',
        groupId: 'group-1',
        ownership: 'private',
        label: 'Founder',
        preview: 'https://example.com/look.png',
        avatarType: 'photo',
        supportedEngines: ['avatar_iv'],
        readiness: {
          lookStatus: 'completed',
          groupStatus: 'completed',
          consentStatus: 'approved',
          usable: true,
          reason: null,
        },
        connection: {
          provider: 'heygen',
          kind: 'byok',
          organizationId: 'org-1',
          credentialVersionId: 'version-1',
        },
      },
    };
    mockUseHeyGenCatalog.mockReturnValue({
      avatars: [
        ready,
        {
          ...ready,
          avatarId: 'look-2',
          name: 'Processing',
          gender: null,
          avatarRef: {
            ...ready.avatarRef,
            lookId: 'look-2',
            readiness: {
              ...ready.avatarRef.readiness,
              usable: false,
              reason: 'Processing',
            },
          },
        },
      ],
      voices: [],
      error: null,
      isLoading: false,
    });
    render(<BrandDetailIdentityCard {...props} />);
    expect(
      screen.getByRole('button', {
        name: 'Processing Personal HeyGen Processing',
      }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole('button', { name: 'Founder Personal HeyGen' }),
    );
    fireEvent.click(screen.getByTestId('save-brand-identity'));
    await waitFor(() =>
      expect(updateAgentConfigMock).toHaveBeenCalledWith(
        'brand-1',
        expect.objectContaining({
          defaultAvatarRef: ready.avatarRef,
          defaultAvatarIngredientId: null,
        }),
      ),
    );
  });

  it('removes only the chosen presenter scene without saving different defaults', async () => {
    mockDefaults();
    render(
      <BrandDetailIdentityCard
        {...props}
        brand={
          {
            ...props.brand,
            agentConfig: {
              defaultAvatarIngredientId: 'avatar-1',
              avatarScenes: [
                { presenter: 'avatar-1', ingredientId: 'portrait-1' },
                { presenter: 'avatar-2', ingredientId: 'portrait-2' },
              ],
            },
          } as BrandDetailIdentityCardProps['brand']
        }
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove scene' }));
    await waitFor(() =>
      expect(updateAgentConfigMock).toHaveBeenCalledWith('brand-1', {
        avatarSceneChange: {
          action: 'remove',
          ingredientId: 'portrait-1',
          presenter: 'avatar-1',
        },
      }),
    );
  });
  it('clears the avatar default back to the organization fallback', async () => {
    mockDefaults();
    mockUseAvatarImages.mockReturnValue({
      avatars: [{ id: 'avatar-1', ingredientUrl: 'https://example.com/a.png' }],
      isLoading: false,
    });

    render(
      <BrandDetailIdentityCard
        {...props}
        brand={
          {
            ...props.brand,
            agentConfig: { defaultAvatarIngredientId: 'avatar-1' },
          } as BrandDetailIdentityCardProps['brand']
        }
      />,
    );

    expect(screen.getByText('Selected Avatar Preview')).toBeInTheDocument();

    const avatarSelect = screen.getByTestId('brand-default-avatar-trigger')
      .parentElement as HTMLElement;
    fireEvent.click(
      within(avatarSelect).getByRole('button', {
        name: 'Use organization fallback',
      }),
    );
    fireEvent.click(screen.getByTestId('save-brand-identity'));

    await waitFor(() =>
      expect(updateAgentConfigMock).toHaveBeenCalledWith(
        'brand-1',
        expect.objectContaining({
          defaultAvatarIngredientId: null,
          defaultVoiceId: null,
        }),
      ),
    );
  });

  it('reports an error when saving identity defaults fails', async () => {
    mockDefaults();
    updateAgentConfigMock.mockRejectedValueOnce(new Error('save failed'));

    render(<BrandDetailIdentityCard {...props} />);

    fireEvent.click(screen.getByTestId('save-brand-identity'));

    await waitFor(() =>
      expect(notifyErrorMock).toHaveBeenCalledWith(
        'Failed to save brand identity defaults',
      ),
    );
    expect(loggerErrorMock).toHaveBeenCalled();
    expect(notifySuccessMock).not.toHaveBeenCalled();
  });

  it('announces the organization fallback and summarizes saved defaults', () => {
    mockDefaults();
    mockUseOrganization.mockReturnValue({
      settings: {
        defaultAvatarIngredientId: 'avatar-org',
        defaultVoiceId: 'voice-org',
      },
    });

    render(<BrandDetailIdentityCard {...props} />);

    expect(
      screen.getByText(
        'This brand is currently using organization identity defaults.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Saved avatar default/)).toBeInTheDocument();
    expect(screen.getByText(/Organization voice default/)).toBeInTheDocument();
  });

  it('falls back to neutral summaries when nothing is configured', () => {
    mockDefaults();

    render(<BrandDetailIdentityCard {...props} />);

    expect(
      screen.getByText(/No brand-specific default avatar/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/No brand-specific default voice/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        'This brand is currently using organization identity defaults.',
      ),
    ).not.toBeInTheDocument();
  });

  it('routes to the avatar and voice libraries', () => {
    mockDefaults();

    render(<BrandDetailIdentityCard {...props} />);

    fireEvent.click(screen.getByTestId('brand-browse-avatar-library'));
    fireEvent.click(
      screen.getByRole('button', { name: 'Browse Voice Library' }),
    );

    expect(mockPush).toHaveBeenCalledTimes(2);
  });
});

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
