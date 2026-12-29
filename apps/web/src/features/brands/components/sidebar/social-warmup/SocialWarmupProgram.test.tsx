import {
  CredentialPlatform,
  SocialWarmupEnrollmentState,
  SocialWarmupSignalSource,
  SocialWarmupSignalStatus,
} from '@genfeedai/contracts';
import {
  LINKEDIN_SOCIAL_WARMUP_BLUEPRINT_ID,
  TIKTOK_SOCIAL_WARMUP_BLUEPRINT_ID,
  YOUTUBE_SOCIAL_WARMUP_BLUEPRINT_ID,
} from '@genfeedai/contracts/api-types/contracts/social-warmup-blueprint.contract';
import type {
  AccountHealthSummary,
  ISocialWarmupEnrollment,
} from '@genfeedai/contracts/interfaces';
import { resolveOAuthServicePath } from '@genfeedai/helpers/oauth/oauth-connect-platforms';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SocialWarmupProgram from './SocialWarmupProgram';

const completeItem = vi.fn();
const enroll = vi.fn();
const reopenItem = vi.fn();
const refresh = vi.fn();
const refreshAuthorizedSignals = vi.fn();
const resolveAuthToken = vi.fn(async (..._args: unknown[]) => 'token-123');
const servicesPlatform = vi.fn();

let hookState: {
  completeItem: typeof completeItem;
  data: ISocialWarmupEnrollment | null;
  enroll: typeof enroll;
  error: unknown;
  isLoading: boolean;
  refresh: typeof refresh;
  reopenItem: typeof reopenItem;
};

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

vi.mock(
  '@/features/brands/hooks/use-social-warmup-enrollment/use-social-warmup-enrollment',
  () => ({
    useSocialWarmupEnrollment: () => hookState,
  }),
);

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    getToken: vi.fn(async () => 'token-123'),
  }),
}));

vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: (...args: unknown[]) => resolveAuthToken(...args),
}));

vi.mock('@services/external/services.service', () => ({
  ServicesService: class {
    constructor(platform: string) {
      servicesPlatform(platform);
    }

    refreshAuthorizedSignals = refreshAuthorizedSignals;
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: vi.fn(),
      success: vi.fn(),
    }),
  },
}));

function createEnrollment(
  overrides: Partial<ISocialWarmupEnrollment> = {},
): ISocialWarmupEnrollment {
  return {
    blueprintId: TIKTOK_SOCIAL_WARMUP_BLUEPRINT_ID,
    blueprintVersion: 1,
    brandId: 'brand-1',
    completedItemIds: [],
    createdAt: '2026-08-08T10:00:00.000Z',
    credentialId: 'credential-1',
    currentPhaseId: 'gradual-first-uploads',
    enrolledByUserId: 'user-1',
    events: [],
    hasPartialScopes: false,
    id: 'enrollment-1',
    isCredentialConnected: true,
    isDeleted: false,
    organizationId: 'org-1',
    signals: [],
    startedAt: '2026-08-08T10:00:00.000Z',
    state: SocialWarmupEnrollmentState.IN_PROGRESS,
    updatedAt: '2026-08-08T10:00:00.000Z',
    ...overrides,
  };
}

const health: AccountHealthSummary = {
  assessedAt: '2026-08-14T12:00:00.000Z',
  credentialId: 'credential-1',
  label: 'Studio TikTok',
  platform: CredentialPlatform.TIKTOK,
  riskLevel: 'medium',
  score: 42,
  signals: {
    connectedDays: 6,
    profileSignals: 2,
    publishedPosts: 0,
    recentFailures: 0,
  },
  state: 'warming',
  thresholds: {
    maxRecentFailures: 0,
    minConnectedDays: 3,
    minProfileSignals: 2,
    minPublishedPosts: 3,
  },
};

const MANUAL_CHECK_TITLE = 'Use TikTok manually';
const FIRST_UPLOAD_CHECK_TITLE = 'Observe the first upload';

/** Picks the full blueprint in the view menu. */
function openFullBlueprint() {
  const trigger = screen.getByRole('button', { name: 'View: Today' });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  fireEvent.click(
    screen.getByRole('menuitemradio', { name: 'Full blueprint' }),
  );
}

describe('SocialWarmupProgram', () => {
  const onReconnect = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    completeItem.mockResolvedValue(createEnrollment());
    reopenItem.mockResolvedValue(createEnrollment());
    enroll.mockResolvedValue(createEnrollment());
    refresh.mockResolvedValue(undefined);
    refreshAuthorizedSignals.mockResolvedValue({});
    hookState = {
      completeItem,
      data: createEnrollment(),
      enroll,
      error: null,
      isLoading: false,
      refresh,
      reopenItem,
    };
  });

  it('renders readiness, score, day, progress, next action, and last refresh', () => {
    hookState.data = createEnrollment({
      completedItemIds: ['use-native-app-manually'],
      signals: [
        {
          brandId: 'brand-1',
          createdAt: '2026-08-14T11:00:00.000Z',
          enrollmentId: 'enrollment-1',
          evidence: {},
          id: 'signal-1',
          isDeleted: false,
          key: 'profile-completeness-signal',
          observedAt: '2026-08-14T11:00:00.000Z',
          organizationId: 'org-1',
          source: SocialWarmupSignalSource.PLATFORM,
          status: SocialWarmupSignalStatus.AVAILABLE,
          updatedAt: '2026-08-14T11:00:00.000Z',
        },
      ],
    });

    render(
      <SocialWarmupProgram
        connection={{
          credentialId: 'credential-1',
          handle: 'studio',
          name: 'Studio TikTok',
          platform: CredentialPlatform.TIKTOK,
        }}
        health={health}
      />,
    );

    // The programme title is the section's accessible name, not visible text.
    expect(
      screen.getByRole('region', { name: 'Warm-up program' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Warming')).toBeInTheDocument();
    expect(screen.getByText('Score 42')).toBeInTheDocument();
    // Day and phase label share one element, separated by a middot.
    expect(screen.getByText(/Day 7/)).toBeInTheDocument();
    expect(screen.getByText(/Gradual first uploads/)).toBeInTheDocument();
    expect(screen.getByText(/of .* checks/)).toBeInTheDocument();
    expect(screen.getByText('Next')).toBeInTheDocument();
    expect(screen.getByText(/last refresh/i)).toBeInTheDocument();
  });

  describe('without a plan', () => {
    const connection = {
      credentialId: 'credential-1',
      platform: CredentialPlatform.TIKTOK,
    };

    beforeEach(() => {
      hookState.data = null;
    });

    it('shows the health and starts nothing until the person clicks', async () => {
      render(<SocialWarmupProgram connection={connection} health={health} />);

      expect(screen.getByText('Warming')).toBeInTheDocument();
      expect(screen.getByText('Score 42')).toBeInTheDocument();
      expect(enroll).not.toHaveBeenCalled();

      fireEvent.click(
        screen.getByRole('button', { name: 'Start warm-up plan' }),
      );
      await waitFor(() => {
        expect(enroll).toHaveBeenCalledExactlyOnceWith('credential-1');
      });
    });

    it('offers another try when the start fails', async () => {
      enroll.mockRejectedValueOnce(new Error('offline'));
      render(<SocialWarmupProgram connection={connection} health={health} />);

      fireEvent.click(
        screen.getByRole('button', { name: 'Start warm-up plan' }),
      );
      expect(
        await screen.findByText(
          'The warm-up program could not start. Try again.',
        ),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await waitFor(() => {
        expect(enroll).toHaveBeenCalledTimes(2);
      });
      expect(
        await screen.findByRole('button', { name: 'Start warm-up plan' }),
      ).toBeEnabled();
    });

    it('loads the plan again, without starting one, when loading failed', () => {
      hookState.error = new Error('offline');
      render(<SocialWarmupProgram connection={connection} health={health} />);

      expect(
        screen.getByText('The warm-up program could not be loaded. Try again.'),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

      expect(refresh).toHaveBeenCalledOnce();
      expect(enroll).not.toHaveBeenCalled();
    });
  });

  it('checks in and reopens user-confirmed items from their switch', async () => {
    const connection = {
      credentialId: 'credential-1',
      platform: CredentialPlatform.TIKTOK,
    };
    const { unmount } = render(
      <SocialWarmupProgram connection={connection} health={health} />,
    );
    openFullBlueprint();

    fireEvent.click(screen.getByRole('switch', { name: MANUAL_CHECK_TITLE }));
    await waitFor(() => {
      expect(completeItem).toHaveBeenCalled();
    });
    unmount();

    hookState.data = createEnrollment({
      completedItemIds: ['use-native-app-manually'],
    });
    render(<SocialWarmupProgram connection={connection} health={health} />);
    openFullBlueprint();

    const confirmed = screen.getByRole('switch', { name: MANUAL_CHECK_TITLE });
    expect(confirmed).toBeChecked();
    fireEvent.click(confirmed);
    await waitFor(() => {
      expect(reopenItem).toHaveBeenCalled();
    });
  });

  it('refreshes TikTok authorized signals and shows stale/error states', async () => {
    hookState.data = createEnrollment({
      signals: [
        {
          brandId: 'brand-1',
          createdAt: '2026-08-10T11:00:00.000Z',
          enrollmentId: 'enrollment-1',
          evidence: {},
          id: 'signal-stale',
          isDeleted: false,
          key: 'first-upload-platform-signal',
          observedAt: '2026-08-10T11:00:00.000Z',
          organizationId: 'org-1',
          source: SocialWarmupSignalSource.PLATFORM,
          status: SocialWarmupSignalStatus.STALE,
          updatedAt: '2026-08-10T11:00:00.000Z',
        },
      ],
    });

    render(
      <SocialWarmupProgram
        connection={{
          credentialId: 'credential-1',
          platform: CredentialPlatform.TIKTOK,
        }}
        health={health}
      />,
    );

    openFullBlueprint();
    fireEvent.click(
      within(
        screen.getByRole('article', { name: FIRST_UPLOAD_CHECK_TITLE }),
      ).getByRole('button'),
    );
    expect(
      screen.getByText(/authorized tiktok evidence is stale/i),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Refresh signals' })[0],
    );
    await waitFor(() => {
      expect(refreshAuthorizedSignals).toHaveBeenCalledWith('credential-1');
      expect(refresh).toHaveBeenCalled();
    });
  });

  it('shows the counts TikTok returned inside the opened check', () => {
    hookState.data = createEnrollment({
      signals: [
        {
          brandId: 'brand-1',
          createdAt: '2026-08-14T11:00:00.000Z',
          enrollmentId: 'enrollment-1',
          evidence: { value: { followerCount: 1234, videoCount: 7 } },
          id: 'signal-statistics',
          isDeleted: false,
          key: 'profile-statistics-snapshot',
          observedAt: '2026-08-14T11:00:00.000Z',
          organizationId: 'org-1',
          source: SocialWarmupSignalSource.PLATFORM,
          status: SocialWarmupSignalStatus.AVAILABLE,
          updatedAt: '2026-08-14T11:00:00.000Z',
        },
      ],
    });

    render(
      <SocialWarmupProgram
        connection={{
          credentialId: 'credential-1',
          platform: CredentialPlatform.TIKTOK,
        }}
        health={health}
      />,
    );
    openFullBlueprint();

    const check = within(
      screen.getByRole('article', { name: 'Snapshot profile statistics' }),
    );
    fireEvent.click(check.getByRole('button'));

    expect(check.getByText('Followers').nextElementSibling).toHaveTextContent(
      '1,234',
    );
    expect(check.getByText('Videos').nextElementSibling).toHaveTextContent('7');
  });

  it('offers one Reconnect when the connection limits what Genfeed can detect', () => {
    hookState.data = createEnrollment({
      signals: [
        {
          brandId: 'brand-1',
          createdAt: '2026-08-10T11:00:00.000Z',
          enrollmentId: 'enrollment-1',
          evidence: {},
          id: 'signal-limited',
          isDeleted: false,
          key: 'first-upload-platform-signal',
          observedAt: '2026-08-10T11:00:00.000Z',
          organizationId: 'org-1',
          source: SocialWarmupSignalSource.PLATFORM,
          status: SocialWarmupSignalStatus.PERMISSION_LIMITED,
          updatedAt: '2026-08-10T11:00:00.000Z',
        },
      ],
    });

    render(
      <SocialWarmupProgram
        connection={{
          credentialId: 'credential-1',
          platform: CredentialPlatform.TIKTOK,
        }}
        health={health}
        onReconnect={onReconnect}
      />,
    );
    openFullBlueprint();

    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    expect(onReconnect).toHaveBeenCalledWith(CredentialPlatform.TIKTOK);
  });

  it('refreshes YouTube authorized signals from the shared enrollment UI', async () => {
    hookState.data = createEnrollment({
      blueprintId: YOUTUBE_SOCIAL_WARMUP_BLUEPRINT_ID,
      currentPhaseId: 'first-shorts',
    });

    render(
      <SocialWarmupProgram
        connection={{
          credentialId: 'credential-1',
          platform: CredentialPlatform.YOUTUBE,
        }}
        health={{
          ...health,
          platform: CredentialPlatform.YOUTUBE,
        }}
      />,
    );

    openFullBlueprint();
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Refresh signals' })[0],
    );
    await waitFor(() => {
      expect(servicesPlatform).toHaveBeenCalledWith(
        resolveOAuthServicePath(CredentialPlatform.YOUTUBE),
      );
      expect(refreshAuthorizedSignals).toHaveBeenCalledWith('credential-1');
    });
  });

  it('refreshes LinkedIn authorized signals from the shared enrollment UI', async () => {
    hookState.data = createEnrollment({
      blueprintId: LINKEDIN_SOCIAL_WARMUP_BLUEPRINT_ID,
      currentPhaseId: 'thoughtful-participation',
    });

    render(
      <SocialWarmupProgram
        connection={{
          credentialId: 'credential-1',
          platform: CredentialPlatform.LINKEDIN,
        }}
        health={{
          ...health,
          platform: CredentialPlatform.LINKEDIN,
        }}
      />,
    );

    openFullBlueprint();
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Refresh signals' })[0],
    );
    await waitFor(() => {
      expect(refreshAuthorizedSignals).toHaveBeenCalledWith('credential-1');
    });
  });

  it('lists unmet checks as a notice and never offers a publishing override', () => {
    render(
      <SocialWarmupProgram
        connection={{
          credentialId: 'credential-1',
          handle: 'studio',
          name: 'Studio TikTok',
          platform: CredentialPlatform.TIKTOK,
        }}
        health={health}
        onReconnect={onReconnect}
      />,
    );

    expect(screen.getByText('Unresolved checks')).toBeInTheDocument();
    expect(screen.queryByText('Publishing is on hold')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /override/i }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /show /i })[0]);
    expect(
      screen.getByRole('button', { name: 'View: Full blueprint' }),
    ).toBeInTheDocument();
  });

  it('shows graduation copy that does not guarantee reach or safety', () => {
    render(
      <SocialWarmupProgram
        connection={{
          credentialId: 'credential-1',
          platform: CredentialPlatform.TIKTOK,
        }}
        health={health}
      />,
    );

    openFullBlueprint();
    expect(screen.getByText(/does not guarantee reach/i)).toBeInTheDocument();
    expect(
      screen.getByText(/does not guarantee reach/i).textContent,
    ).not.toMatch(/guarantee of (reach|safety)/i);
  });
});
