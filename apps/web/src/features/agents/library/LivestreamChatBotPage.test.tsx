import { LivestreamSession } from '@models/automation/livestream-session.model';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LivestreamChatBotPage from '@/features/agents/library/LivestreamChatBotPage';
import {
  type LivestreamFormState,
  useLivestreamChatBotPage,
} from '@/features/agents/library/useLivestreamChatBotPage';
import '@testing-library/jest-dom/vitest';

vi.mock('@/features/agents/library/useLivestreamChatBotPage', () => ({
  useLivestreamChatBotPage: vi.fn(),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-1',
    isReady: true,
    isBrandScopeResolved: true,
    selectedBrand: {
      id: 'brand-1',
      credentials: [
        ...Array.from({ length: 21 }, (_, i) => ({
          id: `re-${i}`,
          platform: 'restream',
          brandId: 'brand-1',
          isConnected: true,
          externalName: `Restream ${i}`,
        })),
        {
          id: 'yt',
          platform: 'youtube',
          brandId: 'brand-1',
          isConnected: true,
          externalName: 'Studio Live',
        },
        {
          id: 'tw',
          platform: 'twitch',
          brandId: 'brand-1',
          isConnected: true,
          externalName: 'Gaming',
        },
        {
          id: 'private',
          platform: 'youtube',
          brandId: 'restricted',
          isConnected: true,
          externalName: 'Restricted',
        },
        {
          id: 'disconnected',
          platform: 'youtube',
          brandId: 'brand-1',
          isConnected: false,
          externalName: 'Disconnected',
        },
      ],
    },
    organizationId: 'org-1',
  }),
}));

vi.mock(
  '@/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect',
  () => ({
    usePlatformOAuthConnect: () => vi.fn(),
  }),
);

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const mockUseLivestreamChatBotPage = vi.mocked(useLivestreamChatBotPage);

const DEFAULT_FORM_STATE: LivestreamFormState = {
  contextTemplate: 'What is your take on {{topic}} right now?',
  description:
    'Posts scheduled link drops and context-aware questions into livestream chat.',
  hostPromptTemplate:
    'Hosts, what should the audience build with this tonight?',
  label: 'Livestream Chat Bot',
  linkLabel: 'Show Notes',
  linkUrl: 'https://genfeed.ai/show-notes',
  maxAutoPostsPerHour: 6,
  minimumMessageGapSeconds: 90,
  restreamCredentialId: '',
  scheduledCadenceMinutes: 10,
  transcriptEnabled: true,
  transcriptSource: 'restream_chat',
  twitchChannelId: '',
  twitchCredentialId: '',
  twitchSenderId: '',
  youtubeChannelId: '',
  youtubeCredentialId: '',
  youtubeLiveChatId: '',
};

function mockPage(
  overrides: Partial<ReturnType<typeof useLivestreamChatBotPage>> = {},
) {
  mockUseLivestreamChatBotPage.mockReturnValue({
    form: DEFAULT_FORM_STATE,
    handleApplyOverride: vi.fn(),
    handleIngestTranscript: vi.fn(),
    handleSave: vi.fn(),
    handleSendNow: vi.fn(),
    handleSessionAction: vi.fn(),
    isLoading: true,
    isSaving: false,
    manualTopic: '',
    promotionAngle: '',
    recentDeliveries: [],
    isUnbrandedBot: false,
    selectedPlatform: 'youtube',
    sendNowMessage: '',
    session: null,
    setForm: vi.fn(),
    setManualTopic: vi.fn(),
    setPromotionAngle: vi.fn(),
    setSendNowMessage: vi.fn(),
    setSelectedPlatform: vi.fn(),
    setTranscriptChunk: vi.fn(),
    transcriptChunk: '',
    ...overrides,
  } as unknown as ReturnType<typeof useLivestreamChatBotPage>);
}

describe('LivestreamChatBotPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps saved credentials editable under Advanced for a legacy brandless bot', async () => {
    mockPage({
      isLoading: false,
      isUnbrandedBot: true,
      form: {
        ...DEFAULT_FORM_STATE,
        youtubeCredentialId: 'legacy-youtube',
        twitchCredentialId: 'legacy-twitch',
        restreamCredentialId: 'legacy-restream',
      },
    });
    render(<LivestreamChatBotPage defaultPlatform="youtube" />);
    expect(
      screen.queryByRole('textbox', { name: 'YouTube credential ID' }),
    ).toBeNull();
    for (const toggle of screen.getAllByRole('button', { name: /Advanced/ }))
      fireEvent.click(toggle);
    for (const name of ['YouTube', 'Twitch', 'Restream']) {
      const input = await screen.findByRole('textbox', {
        name: `${name} credential ID`,
      });
      expect(input).toHaveValue(`legacy-${name.toLowerCase()}`);
      expect(input).toBeEnabled();
    }
  });

  it('offers only connected accounts of the current platform and allowed brand, including later Restream accounts', async () => {
    mockPage({
      isLoading: false,
      form: {
        ...DEFAULT_FORM_STATE,
        restreamCredentialId: 're-20',
        twitchCredentialId: 'tw',
        youtubeChannelId: 'external-channel',
        youtubeLiveChatId: 'external-chat',
        twitchSenderId: 'external-sender',
      },
    });
    render(<LivestreamChatBotPage defaultPlatform="youtube" />);
    expect(
      screen.getByRole('combobox', { name: 'Twitch account' }),
    ).toHaveTextContent('Gaming');
    expect(
      screen.getByRole('combobox', { name: 'Restream account' }),
    ).toHaveTextContent('Restream 20');
    for (const value of [
      'external-channel',
      'external-chat',
      'external-sender',
    ])
      expect(screen.getByDisplayValue(value)).toBeVisible();
    fireEvent.click(screen.getByRole('combobox', { name: 'YouTube account' }));
    expect(
      await screen.findByRole('option', { name: 'Studio Live' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('option', { name: /Restricted|Disconnected|Gaming/ }),
    ).toBeNull();
  });

  it('renders the page chrome while the bot is still loading', () => {
    mockPage({ isLoading: true, session: null });

    render(<LivestreamChatBotPage defaultPlatform="youtube" />);

    expect(screen.getByText('Livestream Chat Bot')).toBeInTheDocument();
    expect(screen.getByText('Runtime Controls')).toBeInTheDocument();
    expect(screen.getByText(/Session status:/)).toHaveTextContent(
      'Session status: -',
    );

    expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Resume' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeDisabled();
  });

  it('shows the loaded session status and enables session actions', () => {
    mockPage({
      isLoading: false,
      session: new LivestreamSession({
        context: {},
        deliveryHistory: [],
        id: 'session-1',
        platformStates: [],
        status: 'active',
      }),
    });

    render(<LivestreamChatBotPage defaultPlatform="youtube" />);

    expect(screen.getByText(/Session status:/)).toHaveTextContent(
      'Session status: active',
    );
    expect(screen.getByRole('button', { name: 'Start' })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: 'Stop' })).not.toBeDisabled();
  });
});
