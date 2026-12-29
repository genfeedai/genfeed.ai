// @vitest-environment jsdom
import { logger } from '@services/core/logger.service';
import '@testing-library/jest-dom/vitest';
import { MemberRole } from '@genfeedai/contracts';
import { ONBOARDING_CAMPAIGN_IMAGE_SLOTS } from '@genfeedai/contracts/constants';
import type {
  IOnboardingCampaignImage,
  IOnboardingFirstDraftsResult,
  IOnboardingScanResult,
} from '@genfeedai/contracts/interfaces';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FirstDraftsInterviewProps } from '@/features/onboarding/props/first-drafts.props';
import { ONBOARDING_STORAGE_KEYS } from '@/lib/onboarding/onboarding-access.util';
import FirstDraftsOnboarding from './first-drafts-onboarding';

const mocks = vi.hoisted(() => ({
  renderInterview:
    vi.fn<(onComplete: FirstDraftsInterviewProps['onComplete']) => void>(),
  isCompleted: false,
  replace: vi.fn(),
  brandId: 'brand-1',
  selectedBrand: undefined as
    | {
        agentConfig?: { voice?: { tone?: string } };
        organization?: { accountType: string };
        description: string;
        label: string;
        logoUrl?: string;
        primaryColor: string;
        secondaryColor: string;
      }
    | undefined,
  isBrandScopeResolved: true,
  refreshBrands: vi.fn(),
  patchBrand: vi.fn(),
  completeOnboarding: vi.fn(),
  email: 'owner@gmail.com',
  handleStepComplete: vi.fn(),
  readDrafts: vi.fn(),
  withdrawFeedback: vi.fn(),
  generateDrafts: vi.fn(),
  retryDraftMedia: vi.fn(),
  redoDraft: vi.fn(),
  scanBrand: vi.fn(),
  rateFeedback: vi.fn(),
  listReadiness: vi.fn(),
  patchPost: vi.fn(),
  findPost: vi.fn(),
  ensureFromPost: vi.fn(),
  scheduleTarget: vi.fn(),
  publishTargetNow: vi.fn(),
  connectPlatform: vi.fn(),
  connectOptions: vi.fn(),
  search: new URLSearchParams(),
  steps: ['brand'] as string[],
  isNeverPaid: false,
  openCheckout: vi.fn(),
  captureEvent: vi.fn(),
}));

vi.mock('@/lib/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/analytics')>()),
  captureAnalyticsEvent: mocks.captureEvent,
}));
vi.mock('@contexts/onboarding/onboarding-context', () => ({
  useOnboarding: () => ({
    handleStepComplete: mocks.handleStepComplete,
    steps: mocks.steps,
  }),
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: mocks.brandId,
    isBrandScopeResolved: mocks.isBrandScopeResolved,
    organizationId: 'org-1',
    refreshBrands: mocks.refreshBrands,
    selectedBrand: mocks.selectedBrand,
  }),
}));
vi.mock(
  '@/hooks/data/subscription/use-start-checkout/use-start-checkout',
  () => ({ useStartCheckout: () => mocks.openCheckout }),
);
vi.mock('@genfeedai/pricing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/pricing')>();
  return {
    ...actual,
    getPlanByTier: (tier: Parameters<typeof actual.getPlanByTier>[0]) => ({
      ...actual.getPlanByTier(tier),
      stripePriceId: `price_${tier}`,
    }),
  };
});
vi.mock('@services/core/environment.service', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@services/core/environment.service')>();
  return {
    EnvironmentService: new Proxy(actual.EnvironmentService, {
      get: (target, key) =>
        key === 'plans'
          ? { payg: 'price_payg' }
          : key === 'apps'
            ? { app: 'https://app.genfeed.ai', website: 'https://genfeed.ai' }
            : Reflect.get(target, key),
    }),
  };
});
vi.mock(
  '@hooks/auth/use-oauth-connect-platforms/use-oauth-connect-platforms',
  () => ({
    useOAuthConnectPlatforms: () => [
      {
        category: 'social',
        isConnectAvailable: true,
        label: 'Instagram',
        platform: 'instagram',
      },
      {
        category: 'publishing',
        connectMethod: 'api_key',
        isConnectAvailable: true,
        label: 'Ghost',
        platform: 'ghost',
      },
    ],
  }),
);
vi.mock(
  '@/features/brands/components/integrations/ConnectAccountModal',
  () => ({
    default: ({
      onConnect,
      open,
      platformGroups,
    }: {
      onConnect: (item: { platform: string }) => void;
      open: boolean;
      platformGroups: Array<{
        platforms: Array<{ label: string; platform: string }>;
      }>;
    }) =>
      open ? (
        <div role="dialog">
          {platformGroups
            .flatMap((group) => group.platforms)
            .map((item) => (
              <button
                key={item.platform}
                onClick={() => onConnect(item)}
                type="button"
              >
                {item.label}
              </button>
            ))}
        </div>
      ) : null,
  }),
);
vi.mock('@contexts/user/user-context/user-context', () => ({
  useCurrentUser: () => ({
    currentUser: {
      email: mocks.email,
      id: 'user-1',
      isOnboardingCompleted: mocks.isCompleted,
    },
    isLoading: false,
  }),
  // Whoever signs up owns the workspace they set up.
  useOptionalUser: () => ({ memberRole: MemberRole.OWNER }),
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ getToken: vi.fn(), isSignedIn: true }),
}));
vi.mock('@hooks/auth/use-authed-query/use-authed-query', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useAuthedQuery: <TService, TData>({
      queryFn,
      service,
    }: {
      queryFn: (service: TService, signal: AbortSignal) => Promise<TData>;
      service: (token: string) => TService;
    }) => {
      const [data, setData] = useState<TData | undefined>(undefined);
      const [isError, setIsError] = useState(false);
      const refetch = () =>
        queryFn(service('token'), new AbortController().signal).then(
          (value) => {
            setIsError(false);
            setData(value);
          },
          () => setIsError(true),
        );
      useEffect(() => {
        void refetch();
      }, []);
      return { data, isError, isLoading: !data && !isError, refetch };
    },
  };
});
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('token'),
}));
vi.mock('@ui/primitives/date-time-picker', () => ({
  default: ({ timezone, value }: { timezone?: string; value: string }) => (
    <time data-testid="when" dateTime={value}>
      {/* The real picker works in UTC when it gets no time zone. */}
      {new Date(value).toLocaleString('en-US', { timeZone: timezone ?? 'UTC' })}
    </time>
  ),
}));
vi.mock(
  '@genfeedai/hooks/ui/use-viewer-time-zone/use-viewer-time-zone',
  () => ({ useViewerTimeZone: () => 'Asia/Tokyo' }),
);
vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: () => Promise.resolve('token'),
}));
vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));
vi.mock('@services/onboarding/onboarding.service', () => ({
  OnboardingService: {
    getInstance: () => ({
      readDrafts: mocks.readDrafts,
      generateDrafts: mocks.generateDrafts,
      retryDraftMedia: mocks.retryDraftMedia,
      redoDraft: mocks.redoDraft,
      scanBrand: mocks.scanBrand,
    }),
  },
}));
vi.mock('@services/ai/branded-generation-receipts.service', () => ({
  BrandedGenerationReceiptsService: {
    getInstance: () => ({
      rateFeedback: mocks.rateFeedback,
      withdrawFeedback: mocks.withdrawFeedback,
    }),
  },
}));
vi.mock('@services/organization/credentials.service', () => ({
  CredentialsService: {
    getInstance: () => ({ listBrandPublishingReadiness: mocks.listReadiness }),
  },
}));
vi.mock('@services/social/brands.service', () => ({
  BrandsService: { getInstance: () => ({ patch: mocks.patchBrand }) },
}));
vi.mock('@services/content/posts.service', () => ({
  PostsService: {
    getInstance: () => ({ findOne: mocks.findPost, patch: mocks.patchPost }),
  },
}));
vi.mock('@services/content/release-groups.service', () => ({
  ReleaseGroupsService: {
    getInstance: () => ({
      ensureFromPost: mocks.ensureFromPost,
      publishTargetNow: mocks.publishTargetNow,
      scheduleTarget: mocks.scheduleTarget,
    }),
  },
}));
vi.mock(
  '@/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect',
  () => ({
    usePlatformOAuthConnect: (options: unknown) => {
      mocks.connectOptions(options);
      return mocks.connectPlatform;
    },
  }),
);
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => mocks.search,
}));
vi.mock('./onboarding-interview-turn', () => ({
  default: ({ onComplete }: FirstDraftsInterviewProps) => {
    mocks.renderInterview(onComplete);
    return (
      <button
        type="button"
        onClick={() =>
          onComplete({
            description: 'Calendar software',
            audience: ['Founders'],
            tone: 'Friendly',
            goals: ['Find customers'],
            frequency: 'Weekly',
          })
        }
      >
        Complete interview
      </button>
    );
  },
}));
// The old rail is only a marker here, so a test can tell whether the page still
// renders it. The account menu is the real one.
vi.mock('./onboarding-rail', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./onboarding-rail')>()),
  default: () => <aside data-testid="onboarding-rail" />,
}));
vi.mock('@providers/access-state/access-state.provider', () => ({
  AccessStateProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@genfeedai/hooks/auth/use-auth-user/use-auth-user', () => ({
  useAuthUser: () => ({
    user: {
      fullName: 'Ada Owner',
      imageUrl: null,
      primaryEmailAddress: { emailAddress: mocks.email },
    },
  }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: '',
    orgHref: (href: string) => `/acme/~${href}`,
    orgSlug: 'acme',
  }),
}));
vi.mock('../../_expert/use-complete-onboarding.hook', () => ({
  readIsNeverPaid: () => Promise.resolve(mocks.isNeverPaid),
  useCompleteOnboarding: () => mocks.completeOnboarding,
}));
vi.mock('@hooks/ui/use-theme-logo/use-theme-logo', () => ({
  useThemeLogo: () => undefined,
}));
vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    // biome-ignore lint/performance/noImgElement: test double for next/image
    <img alt={alt} src={src} />
  ),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');
  const cache = new Map<string, ReturnType<typeof translateFromCatalog>>();
  return {
    useFormatter: () => ({ dateTime: (date: Date) => date.toISOString() }),
    useTranslations: (namespace: string) => {
      const translate = cache.get(namespace) ?? translateFromCatalog(namespace);
      cache.set(namespace, translate);
      return translate;
    },
  };
});

const SCANNED: IOnboardingScanResult = {
  status: 'scanned',
  summary: {
    name: 'Acme',
    suggestions: {
      audiences: ['Founders'],
      competitors: [],
      offers: ['A scheduling tool'],
    },
  },
};

function campaignImages(
  overrides: Partial<Record<string, IOnboardingCampaignImage['status']>> = {},
): IOnboardingCampaignImage[] {
  return ONBOARDING_CAMPAIGN_IMAGE_SLOTS.map((slot) => {
    const status = overrides[slot.id] ?? 'ready';
    return {
      aspectRatio: slot.aspectRatio,
      id: slot.id,
      ingredientId: status === 'ready' ? `ingredient-${slot.id}` : null,
      platform: slot.platform,
      status,
      url: status === 'ready' ? `https://cdn.example.com/${slot.id}.png` : null,
    };
  });
}

function drafts(
  status: IOnboardingFirstDraftsResult['status'] = 'ready',
): IOnboardingFirstDraftsResult {
  return {
    drafts: (['twitter', 'instagram', 'linkedin'] as const).map((platform) => ({
      isProvisional: false,
      platform,
      postId: `post-${platform}`,
      receiptId: `receipt-${platform}`,
      requestKey: `key-${platform}`,
      text: `${platform} draft text`,
    })),
    campaignImages: campaignImages(),
    imageIngredientId: 'ingredient-1',
    imageUrl: 'https://cdn.example.com/a.png',
    requestKey: 'key-twitter',
    status,
  };
}

/** The website field, opened from the first question unless it already is. */
async function findWebsiteField() {
  const found = await waitFor(
    () =>
      screen.queryByRole('textbox', { name: 'Website or social profile' }) ??
      screen.getByRole('button', { name: /^I have a website/ }),
  );
  if (found.tagName === 'BUTTON') fireEvent.click(found);
  return screen.findByRole('textbox', { name: 'Website or social profile' });
}

async function openAccount() {
  fireEvent.click(
    await screen.findByRole('button', { name: /^Use my Instagram or X/ }),
  );
}

async function startFromLink(link = 'acme.co', submit = 'Build my campaign') {
  const input = await findWebsiteField();
  fireEvent.change(input, { target: { value: link } });
  fireEvent.click(screen.getByRole('button', { name: submit }));
}

async function chooseNoWebsite() {
  fireEvent.click(
    await screen.findByRole('button', { name: /^I have no website/ }),
  );
}

async function goToChannels() {
  await screen.findByText('twitter draft text');
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByTestId('connect-row-instagram');
}

async function goToPublish() {
  await goToChannels();
  fireEvent.click(
    await screen.findByRole('button', { name: /^(Skip|Continue)$/ }),
  );
  await screen.findByRole('heading', { name: 'Your first posts are ready' });
}

/** The saved post behind each draft, as the API returns it. */
function savePosts(overrides: Record<string, Record<string, unknown>> = {}) {
  mocks.findPost.mockImplementation((id: string) =>
    Promise.resolve({
      description: `${id} text`,
      id,
      targetExecutionState: 'draft',
      ...overrides[id],
    }),
  );
}

const INSTAGRAM_READY = {
  canSchedule: true,
  credentialId: 'cred-1',
  providerKey: 'instagram',
};

function savedRun() {
  return {
    id: 'run-1',
    draftRewritesRemaining: {
      instagram: 2,
      linkedin: 2,
      twitter: 2,
    },
    mediaRetriesRemaining: 2,
    status: 'complete' as const,
    result: drafts(),
    verdicts: {},
  };
}

describe('FirstDraftsOnboarding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.brandId = 'brand-1';
    mocks.selectedBrand = undefined;
    mocks.isCompleted = false;
    mocks.isBrandScopeResolved = true;
    mocks.email = 'owner@gmail.com';
    mocks.steps = ['brand'];
    mocks.search = new URLSearchParams();
    mocks.isNeverPaid = false;
    mocks.openCheckout.mockResolvedValue(undefined);
    mocks.completeOnboarding.mockResolvedValue(undefined);
    mocks.handleStepComplete.mockResolvedValue(undefined);
    mocks.scanBrand.mockResolvedValue(SCANNED);
    mocks.generateDrafts.mockResolvedValue(drafts());
    mocks.readDrafts.mockResolvedValue(null);
    mocks.rateFeedback.mockResolvedValue({});
    mocks.withdrawFeedback.mockResolvedValue(undefined);
    mocks.listReadiness.mockResolvedValue([]);
    mocks.connectPlatform.mockResolvedValue(undefined);
    savePosts();
    mocks.patchPost.mockResolvedValue({});
    mocks.ensureFromPost.mockResolvedValue({ id: 'group-1' });
    mocks.publishTargetNow.mockResolvedValue({ targets: [] });
    mocks.scheduleTarget.mockResolvedValue({ targets: [] });
    mocks.refreshBrands.mockResolvedValue(undefined);
    mocks.patchBrand.mockResolvedValue({});
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('prefills a company URL but waits for confirmation before generating', async () => {
    mocks.email = 'owner@acme.co';
    render(<FirstDraftsOnboarding />);
    expect(
      await screen.findByText('We found https://acme.co. You can change it.'),
    ).toBeVisible();
    expect(await findWebsiteField()).toHaveValue('https://acme.co');
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
    expect(mocks.scanBrand).not.toHaveBeenCalled();
  });

  it('opens on one question under a finished post, then gives way to the conversation', async () => {
    render(<FirstDraftsOnboarding />);
    expect(
      await screen.findByRole('heading', {
        name: 'How should we get to know your brand?',
      }),
    ).toBeVisible();
    const example = screen.getByRole('figure', {
      name: 'A post made with Genfeed',
    });
    expect(example).toHaveTextContent('Your skin drinks first.');
    expect(
      within(example).getByRole('img', {
        name: 'A clear glass serum bottle on a peach background',
      }),
    ).toHaveAttribute('src', expect.stringMatching(/^https:\/\//));
    for (const name of [
      /^I have a website/,
      /^Use my Instagram or X.*Instagram asks you to sign in/,
      /^I have no website/,
    ])
      expect(screen.getByRole('button', { name })).toBeEnabled();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

    await startFromLink();
    expect(
      await screen.findByRole('main', { name: 'Onboarding conversation' }),
    ).toHaveTextContent('acme.co');
    expect(example).not.toBeInTheDocument();
  });

  it('goes back from an answer to the question', async () => {
    render(<FirstDraftsOnboarding />);
    await startFromLink('na');
    expect(await screen.findByRole('alert')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(
      screen.getByRole('button', { name: /^I have no website/ }),
    ).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Back' }),
    ).not.toBeInTheDocument();
  });

  it('submits a single-line brand link and shows the existing social preview cards in the conversation', async () => {
    render(<FirstDraftsOnboarding />);
    await startFromLink();
    expect(await screen.findByText('twitter draft text')).toBeInTheDocument();
    expect(screen.getAllByTestId('preview-account-header')).toHaveLength(3);
    expect(
      screen.getByRole('button', { name: 'Edit inline' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-composer')).toBeInTheDocument();
    expect(mocks.generateDrafts).toHaveBeenCalledTimes(1);
    expect(mocks.scanBrand).toHaveBeenCalledWith(
      'brand-1',
      'acme.co',
      expect.any(AbortSignal),
    );
  });

  describe('Instagram or X', () => {
    it.each(['acme', '@acme', 'https://x.com/acme'])(
      'reads the X profile of %s without a sign-in',
      async (typed) => {
        render(<FirstDraftsOnboarding />);
        await openAccount();
        fireEvent.change(
          screen.getByRole('textbox', { name: 'Your X handle' }),
          { target: { value: typed } },
        );
        fireEvent.click(
          screen.getByRole('button', { name: 'Build my campaign' }),
        );
        await screen.findByText('twitter draft text');
        expect(mocks.scanBrand).toHaveBeenCalledWith(
          'brand-1',
          'https://x.com/acme',
          expect.any(AbortSignal),
        );
        expect(mocks.connectPlatform).not.toHaveBeenCalled();
      },
    );

    it('says what an X handle looks like instead of reading a wrong one', async () => {
      render(<FirstDraftsOnboarding />);
      await openAccount();
      const field = screen.getByRole('textbox', { name: 'Your X handle' });
      fireEvent.change(field, { target: { value: 'my brand' } });
      fireEvent.keyDown(field, { key: 'Enter' });
      expect(screen.getByRole('alert')).toHaveTextContent('@yourbrand');
      expect(mocks.scanBrand).not.toHaveBeenCalled();
      fireEvent.change(field, { target: { value: 'mybrand' } });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('says Instagram needs a sign-in before the tap that starts it', async () => {
      render(<FirstDraftsOnboarding />);
      await openAccount();
      const option = screen.getByRole('button', {
        name: /^Sign in with Instagram.*only after you sign in/,
      });
      expect(mocks.connectPlatform).not.toHaveBeenCalled();
      fireEvent.click(option);
      await waitFor(() =>
        expect(mocks.connectPlatform).toHaveBeenCalledWith('instagram'),
      );
      expect(mocks.connectOptions).toHaveBeenCalledWith({
        brandId: 'brand-1',
        returnTo: '/onboarding/brand?entry=account',
      });
    });

    it('goes on with the questions once Instagram is connected', async () => {
      mocks.isNeverPaid = true;
      mocks.search = new URLSearchParams('entry=account');
      mocks.listReadiness.mockResolvedValue([INSTAGRAM_READY]);
      render(<FirstDraftsOnboarding />);
      expect(
        await screen.findByText(/^Instagram is connected\./),
      ).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Answer Questions' }));
      fireEvent.click(
        await screen.findByRole('button', { name: 'Complete interview' }),
      );
      expect(await screen.findByText('Start your trial')).toBeVisible();
      expect(screen.getByText('Use my Instagram or X')).toBeVisible();
    });

    it('leaves the questions open when the sign-in was refused', async () => {
      mocks.search = new URLSearchParams('entry=account');
      mocks.connectPlatform.mockRejectedValue(new Error('refused'));
      render(<FirstDraftsOnboarding />);
      fireEvent.click(
        await screen.findByRole('button', { name: /^Sign in with Instagram/ }),
      );
      expect(await screen.findByRole('alert')).toHaveTextContent(
        "We couldn't start the connection.",
      );
      fireEvent.click(screen.getByRole('button', { name: /^I can't sign in/ }));
      expect(
        await screen.findByRole('button', { name: 'Complete interview' }),
      ).toBeVisible();
    });
  });

  it('moves cleanly between drafts, channels, and entry without re-generating', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByRole('button', { name: 'Connect Instagram' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('twitter draft text')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(
      await screen.findByRole('textbox', { name: 'Website or social profile' }),
    ).toBeInTheDocument();
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
    expect(mocks.scanBrand).not.toHaveBeenCalled();
  });

  it('replays the saved run for a finished user without leaving onboarding', async () => {
    mocks.isCompleted = true;
    mocks.readDrafts.mockResolvedValue(savedRun());
    render(<FirstDraftsOnboarding />);
    expect(await screen.findByText('twitter draft text')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
    expect(mocks.scanBrand).not.toHaveBeenCalled();
  });

  it('never starts a generation or scan when a finished user replays without a saved run', async () => {
    mocks.isCompleted = true;
    render(<FirstDraftsOnboarding />);
    await startFromLink();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You already finished onboarding',
    );
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.readDrafts).toHaveBeenCalled();
    expect(mocks.scanBrand).not.toHaveBeenCalled();
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
  });

  it('renders the real app shell topbar without a wizard stepper before any run exists', async () => {
    mocks.isNeverPaid = true;
    render(<FirstDraftsOnboarding />);
    await screen.findByRole('button', { name: /^I have a website/ });
    expect(screen.getByTestId('onboarding-topbar')).toBeInTheDocument();
    expect(screen.getByText('Agent')).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-credits-pill')).toHaveTextContent(
      'No usage yet',
    );
    expect(
      screen.queryByRole('button', { name: 'Your first posts' }),
    ).not.toBeInTheDocument();
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
  });

  it('shows no app rail and no Apps button', async () => {
    render(<FirstDraftsOnboarding />);
    await screen.findByRole('button', { name: /^I have a website/ });
    const topbar = screen.getByTestId('onboarding-topbar');
    expect(screen.queryByTestId('onboarding-rail')).not.toBeInTheDocument();
    expect(
      within(topbar).queryByRole('button', { name: 'Apps' }),
    ).not.toBeInTheDocument();
    expect(
      within(topbar).getByRole('button', { name: 'Notifications' }),
    ).toBeInTheDocument();
  });

  it('opens the account menu with Sign out from the top bar at every width', async () => {
    const user = userEvent.setup();
    render(<FirstDraftsOnboarding />);
    await screen.findByRole('button', { name: /^I have a website/ });
    const trigger = within(screen.getByTestId('onboarding-topbar')).getByRole(
      'button',
      { name: 'Open account menu' },
    );
    // jsdom applies no Tailwind CSS, so a class that hides the menu on a wide
    // screen has to be looked for by name.
    expect(trigger.closest('[class*="md:hidden"]')).toBeNull();
    await user.click(trigger);
    expect(
      await screen.findByRole('menuitem', { name: 'Sign out' }),
    ).toHaveAttribute('href', '/logout');
  });

  it('asks for a real web address instead of scanning a typo', async () => {
    render(<FirstDraftsOnboarding />);
    await startFromLink('na');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /doesn.t look like a web address/i,
    );
    expect(mocks.scanBrand).not.toHaveBeenCalled();
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: 'acme.co' } });
    // The same field, so typing is not cut off when the message goes away.
    expect(screen.getByRole('textbox')).toBe(field);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('takes a description on the first question as the brand and goes on to the trial', async () => {
    mocks.isNeverPaid = true;
    const words = 'I sell handmade soy candles to busy parents';
    render(<FirstDraftsOnboarding />);
    await startFromLink(words, 'Continue');

    expect(await screen.findByText('Start your trial')).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getAllByText('Built from your answers')[0]).toBeVisible();
    expect(screen.queryByText(/^Read from/)).not.toBeInTheDocument();
    expect(mocks.scanBrand).not.toHaveBeenCalled();

    // Back from Checkout the posts are written from those words.
    cleanup();
    mocks.isNeverPaid = false;
    mocks.search = new URLSearchParams('checkout=success');
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    expect(mocks.generateDrafts).toHaveBeenCalledWith(
      'brand-1',
      { context: { offer: words } },
      expect.any(AbortSignal),
    );
  });

  it('drafts from a description at once for a member who already paid', async () => {
    render(<FirstDraftsOnboarding />);
    await startFromLink('A calendar app for dentists');
    await screen.findByText('twitter draft text');
    expect(mocks.scanBrand).not.toHaveBeenCalled();
    expect(mocks.generateDrafts).toHaveBeenCalledWith(
      'brand-1',
      { context: { offer: 'A calendar app for dentists' } },
      expect.any(AbortSignal),
    );
  });

  it('stops a description the API would refuse before anyone pays for it', async () => {
    mocks.isNeverPaid = true;
    render(<FirstDraftsOnboarding />);
    const field = await findWebsiteField();
    fireEvent.change(field, { target: { value: 'soy candles '.repeat(20) } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(screen.getByText('240/200')).toBeVisible();
    expect(screen.queryByText('Start your trial')).not.toBeInTheDocument();
  });

  it('holds the answer after a failed scan to the length the API accepts', async () => {
    mocks.isNeverPaid = true;
    mocks.scanBrand.mockResolvedValue({
      reason: 'scrape_failed',
      status: 'failed',
    });
    render(<FirstDraftsOnboarding />);
    await startFromLink('acme.co', 'Continue');
    await screen.findByText('Tell us what we missed');
    const field = within(screen.getByTestId('onboarding-composer')).getByRole(
      'textbox',
    );
    expect(field).toHaveAttribute('maxlength', '200');
  });

  it('normalizes an X handle before scanning', async () => {
    render(<FirstDraftsOnboarding />);
    await startFromLink('@acme');
    await screen.findByText('twitter draft text');
    expect(mocks.scanBrand).toHaveBeenCalledWith(
      'brand-1',
      'https://x.com/acme',
      expect.any(AbortSignal),
    );
  });

  it('restores saved server results and verdicts without another generation', async () => {
    mocks.readDrafts.mockResolvedValue({
      ...savedRun(),
      verdicts: { 'post-twitter': 'down' },
    });
    render(<FirstDraftsOnboarding />);
    expect(await screen.findByText('twitter draft text')).toBeInTheDocument();
    expect(
      screen
        .getByTestId('onboarding-draft-twitter')
        .querySelector('.opacity-35'),
    ).toBeInTheDocument();
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
    expect(mocks.scanBrand).not.toHaveBeenCalled();
  });

  it('shows a dimmed rejected preview and Undo withdraws the receipt feedback', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    fireEvent.click(
      within(screen.getByTestId('onboarding-draft-twitter')).getByRole(
        'button',
        { name: 'Not for me' },
      ),
    );
    await waitFor(() => expect(mocks.rateFeedback).toHaveBeenCalled());
    expect(
      screen
        .getByTestId('onboarding-draft-twitter')
        .querySelector('.opacity-35'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(mocks.withdrawFeedback).toHaveBeenCalledWith(
        'brand-1',
        'receipt-twitter',
      ),
    );
    expect(
      screen
        .getByTestId('onboarding-draft-twitter')
        .querySelector('.opacity-35'),
    ).not.toBeInTheDocument();
  });

  it('keeps a post the member would publish as pressed', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    const card = screen.getByTestId('onboarding-draft-twitter');
    fireEvent.click(
      within(card).getByRole('button', { name: "I'd post this" }),
    );
    await waitFor(() =>
      expect(mocks.rateFeedback).toHaveBeenCalledWith(
        'brand-1',
        'receipt-twitter',
        { rating: 'up', reasons: [] },
      ),
    );
    expect(within(card).getByRole('button', { name: 'Kept' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('shows the hashtags of an Instagram post as its first comment', async () => {
    const run = savedRun();
    run.result = {
      ...run.result,
      drafts: run.result.drafts.map((draft) =>
        draft.platform === 'instagram'
          ? { ...draft, firstComment: '#coffee #roastery' }
          : draft,
      ),
    };
    mocks.readDrafts.mockResolvedValue(run);
    render(<FirstDraftsOnboarding />);
    const card = await screen.findByTestId('onboarding-draft-instagram');
    expect(within(card).getByTestId('preview-first-comment')).toHaveTextContent(
      '#coffee #roastery',
    );
    expect(
      within(screen.getByTestId('onboarding-draft-twitter')).queryByTestId(
        'preview-first-comment',
      ),
    ).not.toBeInTheDocument();
  });

  it('Back and forward reuse the same pieces of content', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await screen.findByRole('textbox');
    fireEvent.click(screen.getByRole('button', { name: 'Build my campaign' }));
    await screen.findByText('twitter draft text');
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
  });

  it('shows the colour platform logos and lists every channel in See all channels', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    render(<FirstDraftsOnboarding />);
    await goToChannels();
    expect(
      screen.getByTestId('connect-row-instagram').querySelector('svg'),
    ).toHaveClass('text-platform-instagram');
    fireEvent.click(screen.getByRole('button', { name: 'See all channels' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText('Every channel Genfeed connects to'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Instagram')).toBeInTheDocument();
    expect(within(dialog).queryByText('Ghost')).not.toBeInTheDocument();
  });

  it('connects through the channel list and Back returns to the drafts without scheduling', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    render(<FirstDraftsOnboarding />);
    await goToChannels();
    for (const platform of ['instagram', 'tiktok', 'twitter', 'linkedin'])
      expect(
        screen.getByTestId(`connect-row-${platform}`).querySelector('svg'),
      ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect TikTok' }));
    await waitFor(() =>
      expect(mocks.connectPlatform).toHaveBeenCalledWith('tiktok'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('twitter draft text')).toBeInTheDocument();
    expect(mocks.scheduleTarget).not.toHaveBeenCalled();
    expect(mocks.patchPost).not.toHaveBeenCalled();
  });

  it('finishes from the last step onto the drafts they just reviewed', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    render(<FirstDraftsOnboarding />);
    await goToPublish();
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    await waitFor(() =>
      expect(mocks.completeOnboarding).toHaveBeenCalledWith({
        isLandingOnDrafts: true,
        isPlanChoiceSeen: false,
      }),
    );
  });

  it('shows existing connections without offering another connect', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    mocks.listReadiness.mockResolvedValue([
      { providerKey: 'instagram', credentialId: 'cred-1', canSchedule: true },
    ]);
    render(<FirstDraftsOnboarding />);
    await goToChannels();
    expect(
      await screen.findByRole('button', { name: 'Instagram connected' }),
    ).toBeDisabled();
  });

  describe('one-thread conversation', () => {
    it('reads the address found for an unpaid signup once it is confirmed', async () => {
      mocks.isNeverPaid = true;
      mocks.email = 'owner@acme.co';
      render(<FirstDraftsOnboarding />);
      expect(await findWebsiteField()).toHaveValue('https://acme.co');
      expect(mocks.scanBrand).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      expect(await screen.findByText('Start your trial')).toBeInTheDocument();
      expect(mocks.scanBrand).toHaveBeenCalledWith(
        'brand-1',
        'https://acme.co',
        expect.any(AbortSignal),
      );
    });

    it('edits Brand Kit inline, shows the updated name on the card, and preserves it on a later description-only edit via the topbar gear', async () => {
      mocks.isNeverPaid = true;
      render(<FirstDraftsOnboarding />);
      await startFromLink('acme.co', 'Continue');
      fireEvent.click(
        await screen.findByRole('button', { name: 'Edit inline' }),
      );
      fireEvent.change(screen.getByLabelText('Brand name'), {
        target: { value: 'Kova' },
      });
      fireEvent.change(screen.getByLabelText('Description'), {
        target: { value: 'Single-origin espresso roasted in Lisbon.' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() =>
        expect(mocks.patchBrand).toHaveBeenCalledWith('brand-1', {
          description: 'Single-origin espresso roasted in Lisbon.',
          label: 'Kova',
        }),
      );
      expect(mocks.refreshBrands).toHaveBeenCalled();
      expect(
        within(screen.getByTestId('onboarding-brand-kit-card')).getByText(
          'Kova',
        ),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('onboarding-brand-gear'));
      expect(screen.getByLabelText('Brand name')).toHaveValue('Kova');
      fireEvent.change(screen.getByLabelText('Description'), {
        target: { value: 'Direct-trade espresso bars.' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() =>
        expect(mocks.patchBrand).toHaveBeenLastCalledWith('brand-1', {
          description: 'Direct-trade espresso bars.',
        }),
      );
    });

    const openInterviewedKit = async () => {
      mocks.isNeverPaid = true;
      mocks.selectedBrand = {
        description: 'Placeholder from signup',
        label: 'Acme',
        primaryColor: '#222222',
        secondaryColor: '#eeeeee',
      };
      render(<FirstDraftsOnboarding />);
      await chooseNoWebsite();
      fireEvent.click(
        await screen.findByRole('button', { name: 'Complete interview' }),
      );
      fireEvent.click(
        await screen.findByRole('button', { name: 'Edit inline' }),
      );
      expect(screen.getByLabelText('Description')).toHaveValue(
        'Calendar software',
      );
    };
    const renameInChat = (name: string) => {
      fireEvent.change(
        within(screen.getByTestId('onboarding-composer')).getByRole('textbox'),
        { target: { value: `rename to ${name}` } },
      );
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    };
    const editDescription = (description: string) =>
      fireEvent.change(screen.getByLabelText('Description'), {
        target: { value: description },
      });
    const saveKit = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    it('keeps a chat rename and a description saved from the editor that was already open, also after reload', async () => {
      const stored: Record<string, unknown> = {};
      mocks.patchBrand.mockImplementation(async (_id, edits) =>
        Object.assign(stored, edits),
      );
      await openInterviewedKit();
      renameInChat('Kova');
      await waitFor(() =>
        expect(screen.getByLabelText('Brand name')).toHaveValue('Kova'),
      );
      editDescription('Direct-trade espresso bars.');
      saveKit();
      await waitFor(() =>
        expect(screen.queryByLabelText('Description')).not.toBeInTheDocument(),
      );
      expect(mocks.patchBrand.mock.calls).toEqual([
        ['brand-1', { label: 'Kova' }],
        ['brand-1', { description: 'Direct-trade espresso bars.' }],
      ]);
      const kit = screen.getByTestId('onboarding-brand-kit-card');
      expect(within(kit).getByText('Kova')).toBeInTheDocument();
      expect(
        within(kit).getByText('Direct-trade espresso bars.'),
      ).toBeInTheDocument();

      cleanup();
      mocks.isNeverPaid = false;
      mocks.search = new URLSearchParams('checkout=success');
      mocks.selectedBrand = Object.assign({}, mocks.selectedBrand, stored);
      render(<FirstDraftsOnboarding />);
      await screen.findByText('twitter draft text');
      const reloaded = screen.getByTestId('onboarding-brand-kit-card');
      expect(within(reloaded).getByText('Kova')).toBeInTheDocument();
      expect(
        within(reloaded).getByText('Direct-trade espresso bars.'),
      ).toBeInTheDocument();
      // The posts are written from the saved brand, so no stale name is sent.
      expect(mocks.generateDrafts).toHaveBeenCalledWith(
        'brand-1',
        {},
        expect.any(AbortSignal),
      );
    });

    it('keeps a chat rename that finishes while the description is still saving', async () => {
      await openInterviewedKit();
      let finishSave: (value: unknown) => void = () => {};
      mocks.patchBrand.mockReturnValueOnce(
        new Promise((resolve) => {
          finishSave = resolve;
        }),
      );
      editDescription('Direct-trade espresso bars.');
      saveKit();
      await waitFor(() => expect(mocks.patchBrand).toHaveBeenCalledTimes(1));
      renameInChat('Kova');
      await screen.findByText('Updated your Brand Kit name to Kova.');
      await act(async () => finishSave({}));
      const kit = screen.getByTestId('onboarding-brand-kit-card');
      expect(within(kit).getByText('Kova')).toBeInTheDocument();
      expect(
        within(kit).getByText('Direct-trade espresso bars.'),
      ).toBeInTheDocument();
    });

    it('lets a name typed in the editor win over a chat rename', async () => {
      await openInterviewedKit();
      fireEvent.change(screen.getByLabelText('Brand name'), {
        target: { value: 'Typed Name' },
      });
      renameInChat('Kova');
      await screen.findByText('Updated your Brand Kit name to Kova.');
      expect(screen.getByLabelText('Brand name')).toHaveValue('Typed Name');
      saveKit();
      await waitFor(() =>
        expect(mocks.patchBrand).toHaveBeenLastCalledWith('brand-1', {
          label: 'Typed Name',
        }),
      );
    });

    it('closes the editor without saving when nothing changed', async () => {
      await openInterviewedKit();
      saveKit();
      expect(screen.queryByLabelText('Description')).not.toBeInTheDocument();
      expect(mocks.patchBrand).not.toHaveBeenCalled();
    });

    it('supports natural rename and rewrite commands from the docked composer', async () => {
      const rewrittenResult = {
        ...drafts(),
        drafts: drafts().drafts.map((item) =>
          item.platform === 'twitter'
            ? { ...item, text: 'fresh rewritten twitter draft' }
            : item,
        ),
      };
      mocks.readDrafts
        .mockResolvedValueOnce(savedRun())
        .mockResolvedValueOnce({ ...savedRun(), result: rewrittenResult });
      mocks.redoDraft.mockResolvedValue(rewrittenResult);
      render(<FirstDraftsOnboarding />);
      await screen.findByText('twitter draft text');
      const composer = screen.getByRole('textbox');
      fireEvent.change(composer, { target: { value: 'rewrite X' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() =>
        expect(mocks.redoDraft).toHaveBeenCalledWith(
          'brand-1',
          'twitter',
          expect.any(AbortSignal),
        ),
      );
      expect(
        await screen.findByText('fresh rewritten twitter draft'),
      ).toBeInTheDocument();
    });
  });

  describe('paid trial', () => {
    const checkoutUrls = (checkout: string) =>
      `${window.location.origin}/onboarding/brand?checkout=${checkout}`;

    it('reads the link while the member picks how to pay, and shows and writes no posts before the payment', async () => {
      mocks.isNeverPaid = true;
      render(<FirstDraftsOnboarding />);
      await startFromLink('acme.co', 'Continue');
      expect(await screen.findByText('Start your trial')).toBeInTheDocument();
      expect(mocks.scanBrand).toHaveBeenCalledWith(
        'brand-1',
        'acme.co',
        expect.any(AbortSignal),
      );
      expect(screen.getAllByRole('radio')).toHaveLength(5);
      expect(
        screen.getByRole('radio', { name: /Start with \$5/ }),
      ).toBeChecked();
      for (const name of [/^Creator/, /^Pro/, /^Team/, /^Scale/])
        expect(screen.getByRole('radio', { name })).toBeInTheDocument();
      for (const platform of ['twitter', 'instagram', 'linkedin'])
        expect(
          screen.queryByTestId(`onboarding-slot-${platform}`),
        ).not.toBeInTheDocument();
      expect(mocks.generateDrafts).not.toHaveBeenCalled();
    });

    it('puts Pay after the plans inside the trial card and keeps the voice read out of the kit until the payment', async () => {
      mocks.isNeverPaid = true;
      mocks.scanBrand.mockResolvedValue({
        status: 'scanned',
        summary: {
          description: 'Small-batch soy candles',
          name: 'Acme',
          tone: 'Warm and plain-spoken',
        },
      });
      render(<FirstDraftsOnboarding />);
      await startFromLink('acme.co', 'Continue');
      const title = await screen.findByText('Start your trial');
      expect(
        await screen.findByText('Small-batch soy candles'),
      ).toBeInTheDocument();
      expect(
        screen.queryByText('Warm and plain-spoken'),
      ).not.toBeInTheDocument();
      const pay = screen.getByTestId('onboarding-trial-pay');
      const lastPlan = screen.getByRole('radio', { name: /^Scale/ });
      expect(
        lastPlan.compareDocumentPosition(pay) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        title.compareDocumentPosition(pay) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it.each(['pro', 'team'])(
      'opens with %s picked before signup selected',
      async (tier) => {
        mocks.isNeverPaid = true;
        localStorage.setItem(
          ONBOARDING_STORAGE_KEYS.selectedPlan,
          `price_${tier}`,
        );
        render(<FirstDraftsOnboarding />);
        await startFromLink('acme.co', 'Continue');
        await screen.findByText('Start your trial');
        expect(screen.getByTestId(`onboarding-plan-${tier}`)).toBeChecked();
        expect(
          within(screen.getByTestId(`onboarding-plan-${tier}`)).getByText(
            'Your pick',
          ),
        ).toBeInTheDocument();
        expect(
          screen.getByRole('radio', { name: /Start with \$5/ }),
        ).not.toBeChecked();
      },
    );

    it('has no Skip until the payment: only Pay, and a way to sign out', async () => {
      mocks.isNeverPaid = true;
      render(<FirstDraftsOnboarding />);
      await startFromLink('acme.co', 'Continue');
      await screen.findByText('Start your trial');
      expect(
        screen.queryByRole('button', { name: 'Skip onboarding' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Skip' }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Open account menu' }),
      ).toBeEnabled();
      expect(
        screen.queryByRole('button', { name: 'Continue' }),
      ).not.toBeInTheDocument();
    });

    it('opens Checkout for the $5 start once the link has been read', async () => {
      mocks.isNeverPaid = true;
      render(<FirstDraftsOnboarding />);
      await startFromLink('acme.co', 'Continue');
      await screen.findByText('Start your trial');
      fireEvent.click(screen.getByRole('button', { name: 'Pay $5' }));
      await waitFor(() =>
        expect(mocks.openCheckout).toHaveBeenCalledWith({
          cancelUrl: checkoutUrls('cancelled'),
          offer: 'onboarding-starter',
          quantity: 500,
          stripePriceId: 'price_payg',
          successUrl: checkoutUrls('success'),
        }),
      );
      expect(mocks.generateDrafts).not.toHaveBeenCalled();
    });

    it('opens Checkout for a plan from the same tiles', async () => {
      mocks.isNeverPaid = true;
      render(<FirstDraftsOnboarding />);
      await startFromLink('acme.co', 'Continue');
      await screen.findByText('Start your trial');
      fireEvent.click(screen.getByRole('radio', { name: /^Creator/ }));
      fireEvent.click(
        screen.getByRole('button', { name: 'Continue with Creator' }),
      );
      await waitFor(() =>
        expect(mocks.openCheckout).toHaveBeenCalledWith(
          expect.objectContaining({
            quantity: null,
            stripePriceId: 'price_creator',
          }),
        ),
      );
    });

    it('does not open Checkout when the link could not be read', async () => {
      mocks.isNeverPaid = true;
      mocks.scanBrand.mockResolvedValue({
        reason: 'blocked',
        status: 'failed',
      });
      render(<FirstDraftsOnboarding />);
      await startFromLink('acme.co', 'Continue');
      expect(
        await screen.findByText('Tell us what we missed'),
      ).toBeInTheDocument();
      expect(mocks.openCheckout).not.toHaveBeenCalled();
      expect(mocks.generateDrafts).not.toHaveBeenCalled();
    });

    it('opens Checkout after a failed scan once the member described the brand', async () => {
      mocks.isNeverPaid = true;
      mocks.scanBrand.mockResolvedValue({
        reason: 'scrape_failed',
        status: 'failed',
      });
      render(<FirstDraftsOnboarding />);
      await startFromLink('acme.co', 'Continue');
      await screen.findByText('Tell us what we missed');
      fireEvent.click(screen.getByRole('button', { name: 'Redo Posts' }));
      fireEvent.click(await screen.findByTestId('onboarding-trial-pay'));
      await waitFor(() => expect(mocks.openCheckout).toHaveBeenCalledTimes(1));
    });

    // What the browser keeps of the flow for a reload.
    function readSavedView() {
      return Array.from({ length: sessionStorage.length }, (_, index) =>
        sessionStorage.getItem(sessionStorage.key(index) ?? ''),
      ).join();
    }

    // What the first posts are written from once the payment is in, on a new page load.
    async function payAndReadContext() {
      cleanup();
      mocks.isNeverPaid = false;
      mocks.search = new URLSearchParams('checkout=success');
      render(<FirstDraftsOnboarding />);
      await screen.findByText('twitter draft text');
      expect(mocks.generateDrafts).toHaveBeenCalledTimes(1);
      return mocks.generateDrafts.mock.calls[0]?.[1];
    }

    it('writes from the link when the member goes back from a description and pastes one', async () => {
      mocks.isNeverPaid = true;
      const page = render(<FirstDraftsOnboarding />);
      await startFromLink('I sell handmade soy candles', 'Continue');
      await screen.findByText('Start your trial');
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      await startFromLink('acme.co', 'Continue');
      await screen.findByText('Start your trial');
      await waitFor(() => expect(mocks.scanBrand).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(readSavedView()).toContain('A scheduling tool'),
      );
      page.unmount();
      render(<FirstDraftsOnboarding />);
      await screen.findByText('Start your trial');
      expect(document.body).not.toHaveTextContent('soy candles');
      expect(readSavedView()).not.toContain('soy candles');
      expect(await payAndReadContext()).toEqual({});
    });

    it('writes from the description when the member goes back from a link and types one', async () => {
      mocks.isNeverPaid = true;
      render(<FirstDraftsOnboarding />);
      await startFromLink('acme.co', 'Continue');
      await screen.findByText('Start your trial');
      await waitFor(() =>
        expect(readSavedView()).toContain('A scheduling tool'),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      await startFromLink('I sell handmade soy candles', 'Continue');
      await screen.findByText('Start your trial');
      expect(readSavedView()).not.toMatch(/acme\.co|A scheduling tool/);
      expect(await payAndReadContext()).toEqual({
        context: { offer: 'I sell handmade soy candles' },
      });
    });

    it('goes to in-chat payment after the saved interview and generates without context overrides', async () => {
      mocks.isNeverPaid = true;
      mocks.selectedBrand = {
        label: 'Acme',
        description: 'Calendar software',
        primaryColor: '#222222',
        secondaryColor: '#eeeeee',
      };
      render(<FirstDraftsOnboarding />);
      await chooseNoWebsite();
      fireEvent.click(
        await screen.findByRole('button', { name: 'Complete interview' }),
      );
      expect(await screen.findByText('Start your trial')).toBeInTheDocument();
      expect(mocks.scanBrand).not.toHaveBeenCalled();
      expect(mocks.generateDrafts).not.toHaveBeenCalled();
      expect(screen.getByText('Your brand kit')).toBeInTheDocument();

      cleanup();
      mocks.isNeverPaid = false;
      mocks.search = new URLSearchParams('checkout=success');
      render(<FirstDraftsOnboarding />);
      await screen.findByText('twitter draft text');
      expect(mocks.generateDrafts).toHaveBeenCalledWith(
        'brand-1',
        {},
        expect.any(AbortSignal),
      );
    });

    it('shows the saved brand kit above the posts once Checkout returns paid', async () => {
      mocks.search = new URLSearchParams('checkout=success');
      mocks.isNeverPaid = false;
      mocks.selectedBrand = {
        description: 'Small-batch soy candles',
        label: 'Acme Candles',
        primaryColor: '#2f4a3a',
        secondaryColor: '#d9a441',
      };
      mocks.generateDrafts.mockResolvedValue(drafts());
      render(<FirstDraftsOnboarding />);
      const post = await screen.findByText('twitter draft text');
      const kit = screen.getByTestId('brand-kit-preview-surface');
      expect(within(kit).getByText('Acme Candles')).toBeInTheDocument();
      expect(
        within(kit).getByText('Small-batch soy candles'),
      ).toBeInTheDocument();
      expect(
        kit.compareDocumentPosition(post) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it('shows the saved brand voice tone in the kit card once Checkout returns paid', async () => {
      mocks.search = new URLSearchParams('checkout=success');
      mocks.isNeverPaid = false;
      mocks.selectedBrand = {
        agentConfig: { voice: { tone: 'Warm and plain-spoken' } },
        description: 'Small-batch soy candles',
        label: 'Acme Candles',
        primaryColor: '#2f4a3a',
        secondaryColor: '#d9a441',
      };
      mocks.generateDrafts.mockResolvedValue(drafts());
      render(<FirstDraftsOnboarding />);
      await screen.findByText('twitter draft text');
      const kit = screen.getByTestId('brand-kit-preview-surface');
      expect(
        within(kit).getByText('Warm and plain-spoken'),
      ).toBeInTheDocument();
    });

    it('persists the scanned voice tone across Checkout and shows it on the review step', async () => {
      mocks.isNeverPaid = true;
      mocks.scanBrand.mockResolvedValue({
        status: 'scanned',
        summary: {
          description: 'Small-batch soy candles',
          name: 'Acme Candles',
          tone: 'Direct and grounded',
        },
      });
      render(<FirstDraftsOnboarding />);
      await startFromLink('acme.co', 'Continue');
      await screen.findByText('Small-batch soy candles');
      expect(screen.queryByText('Direct and grounded')).not.toBeInTheDocument();

      cleanup();
      mocks.isNeverPaid = false;
      mocks.search = new URLSearchParams('checkout=success');
      mocks.selectedBrand = {
        description: 'Small-batch soy candles',
        label: 'Acme Candles',
        primaryColor: '#2f4a3a',
        secondaryColor: '#d9a441',
      };
      mocks.generateDrafts.mockResolvedValue(drafts());
      render(<FirstDraftsOnboarding />);
      await screen.findByText('twitter draft text');
      const kit = screen.getByTestId('brand-kit-preview-surface');
      expect(within(kit).getByText('Direct and grounded')).toBeInTheDocument();
    });

    it('writes the three first posts when Checkout returns paid, without scanning again', async () => {
      mocks.search = new URLSearchParams('checkout=success');
      mocks.isNeverPaid = false;
      localStorage.setItem(ONBOARDING_STORAGE_KEYS.selectedPlan, 'price_pro');
      let finish: (value: IOnboardingFirstDraftsResult) => void = () => {};
      mocks.generateDrafts.mockReturnValue(
        new Promise<IOnboardingFirstDraftsResult>((resolve) => {
          finish = resolve;
        }),
      );
      render(<FirstDraftsOnboarding />);
      expect(await screen.findByText('Payment received')).toBeInTheDocument();
      expect(
        await screen.findByTestId('onboarding-slot-instagram'),
      ).toBeInTheDocument();
      await act(async () => finish(drafts()));
      await screen.findByText('twitter draft text');
      expect(mocks.generateDrafts).toHaveBeenCalledTimes(1);
      expect(mocks.generateDrafts).toHaveBeenCalledWith(
        'brand-1',
        {},
        expect.any(AbortSignal),
      );
      expect(mocks.scanBrand).not.toHaveBeenCalled();
      // The plan picked before signup is spent once the payment is in.
      expect(
        localStorage.getItem(ONBOARDING_STORAGE_KEYS.selectedPlan),
      ).toBeNull();
      expect(screen.getAllByTestId('preview-account-header')).toHaveLength(3);
      expect(
        screen.getByText('Made with your trial credits.'),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /^Back$/ }),
      ).not.toBeInTheDocument();
    });

    it('leaves the member on the last step when the remaining posts finish', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        mocks.search = new URLSearchParams('checkout=success');
        let finish: (value: IOnboardingFirstDraftsResult) => void = () => {};
        mocks.generateDrafts.mockReturnValue(
          new Promise<IOnboardingFirstDraftsResult>((resolve) => {
            finish = resolve;
          }),
        );
        render(<FirstDraftsOnboarding />);
        await waitFor(() => expect(mocks.generateDrafts).toHaveBeenCalled());
        const all = drafts();
        mocks.readDrafts.mockResolvedValue({
          ...savedRun(),
          result: { ...all, drafts: all.drafts.slice(0, 1) },
          status: 'running',
        });
        await act(async () => vi.advanceTimersByTimeAsync(2_100));
        await goToPublish();

        await act(async () => finish(all));

        expect(
          screen.getByRole('heading', { name: 'Your first posts are ready' }),
        ).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it('waits for the wallet to show the payment before writing', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        mocks.search = new URLSearchParams('checkout=success');
        mocks.isNeverPaid = true;
        render(<FirstDraftsOnboarding />);
        expect(await screen.findByText('Payment received')).toBeInTheDocument();
        expect(mocks.generateDrafts).not.toHaveBeenCalled();
        mocks.isNeverPaid = false;
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2500);
        });
        await screen.findByText('twitter draft text');
        expect(mocks.generateDrafts).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('says the credits are not in yet and offers Try again when the wallet is slow', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        mocks.search = new URLSearchParams('checkout=success');
        mocks.isNeverPaid = true;
        render(<FirstDraftsOnboarding />);
        await screen.findByText('Payment received');
        await act(async () => {
          await vi.advanceTimersByTimeAsync(65_000);
        });
        expect(
          await screen.findByText(
            'Your payment is going through and your credits are not in yet. Try again in a moment.',
          ),
        ).toBeInTheDocument();
        expect(logger.error).toHaveBeenCalledWith(
          'Payment not credited after checkout',
          expect.any(Error),
        );
        expect(mocks.generateDrafts).not.toHaveBeenCalled();
        mocks.isNeverPaid = false;
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        await screen.findByText('twitter draft text');
        expect(mocks.generateDrafts).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps the posts of a run that already started when Checkout returns', async () => {
      mocks.search = new URLSearchParams('checkout=success');
      mocks.readDrafts.mockResolvedValue(savedRun());
      render(<FirstDraftsOnboarding />);
      expect(await screen.findByText('twitter draft text')).toBeVisible();
      expect(mocks.generateDrafts).not.toHaveBeenCalled();
      expect(
        screen.queryByRole('button', { name: /^Pay / }),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('onboarding-credits-pill')).toHaveTextContent(
        'Credits active',
      );
    });

    it('says a cancelled checkout charged nothing and keeps the trial open', async () => {
      mocks.isNeverPaid = true;
      mocks.search = new URLSearchParams('checkout=cancelled');
      render(<FirstDraftsOnboarding />);
      expect(
        await screen.findByText('Checkout was cancelled. Nothing was charged.'),
      ).toBeVisible();
      expect(screen.getByRole('button', { name: 'Pay $5' })).toBeEnabled();
      expect(
        screen.queryByRole('button', { name: 'Skip onboarding' }),
      ).not.toBeInTheDocument();
      expect(mocks.generateDrafts).not.toHaveBeenCalled();
    });

    it('lets a paid organization skip onboarding and never shows the trial', async () => {
      mocks.readDrafts.mockResolvedValue(savedRun());
      render(<FirstDraftsOnboarding />);
      await screen.findByText('twitter draft text');
      expect(
        screen.queryByRole('button', { name: 'Start your trial' }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Skip onboarding' }),
      ).toBeInTheDocument();
    });
  });

  describe('publishing the first posts', () => {
    beforeEach(() => mocks.readDrafts.mockResolvedValue(savedRun()));
    const card = async (platform: string) =>
      within(await screen.findByTestId(`onboarding-publish-${platform}`));

    it('sends nothing by itself and publishes only the post that was clicked', async () => {
      mocks.listReadiness.mockResolvedValue([INSTAGRAM_READY]);
      render(<FirstDraftsOnboarding />);
      await goToPublish();
      const instagram = await card('instagram');
      expect(mocks.patchPost).not.toHaveBeenCalled();
      expect(mocks.ensureFromPost).not.toHaveBeenCalled();
      expect(mocks.publishTargetNow).not.toHaveBeenCalled();

      savePosts({
        'post-instagram': {
          targetExecutionState: 'published',
          url: 'https://instagram.com/p/1',
        },
      });
      fireEvent.click(
        instagram.getByRole('button', { name: 'Publish now on Instagram' }),
      );
      expect(await instagram.findByText('Published')).toBeInTheDocument();
      expect(
        instagram.getByRole('link', { name: 'View on Instagram' }),
      ).toHaveAttribute('href', 'https://instagram.com/p/1');
      expect(mocks.patchPost.mock.calls).toEqual([
        ['post-instagram', { credentialId: 'cred-1' }],
      ]);
      expect(mocks.publishTargetNow.mock.calls).toEqual([
        ['group-1', 'post-instagram', undefined],
      ]);
      expect(mocks.scheduleTarget).not.toHaveBeenCalled();
    });

    it('brings the step into view once its posts are there', async () => {
      const shown: string[] = [];
      Element.prototype.scrollIntoView = function (this: Element) {
        shown.push(this.querySelector('h2')?.textContent ?? '');
      };
      try {
        render(<FirstDraftsOnboarding />);
        await goToPublish();
        await card('instagram');
        expect(shown).toEqual(['Your first posts are ready']);
      } finally {
        Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
      }
    });

    it('schedules only after a time is confirmed', async () => {
      mocks.listReadiness.mockResolvedValue([INSTAGRAM_READY]);
      render(<FirstDraftsOnboarding />);
      await goToPublish();
      const instagram = await card('instagram');
      fireEvent.click(
        instagram.getByRole('button', { name: 'Schedule for Instagram' }),
      );
      const when = instagram.getByTestId('when').getAttribute('datetime') ?? '';
      expect(instagram.getByTestId('when')).toHaveTextContent(
        new Date(when).toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }),
      );
      expect(Date.parse(when)).toBeGreaterThan(Date.now());
      expect(mocks.scheduleTarget).not.toHaveBeenCalled();

      savePosts({
        'post-instagram': {
          scheduledDate: when,
          targetExecutionState: 'scheduled',
        },
      });
      fireEvent.click(instagram.getByRole('button', { name: 'Schedule post' }));
      expect(
        await instagram.findByText(`Goes out ${when}`),
      ).toBeInTheDocument();
      expect(mocks.scheduleTarget).toHaveBeenCalledWith(
        'group-1',
        'post-instagram',
        when,
      );
      expect(mocks.publishTargetNow).not.toHaveBeenCalled();
    });

    it('offers Connect for a missing channel and comes back to this step', async () => {
      render(<FirstDraftsOnboarding />);
      await goToPublish();
      const linkedin = await card('linkedin');
      expect(
        linkedin.queryByRole('button', { name: /Publish now/ }),
      ).not.toBeInTheDocument();
      fireEvent.click(
        linkedin.getByRole('button', { name: 'Connect LinkedIn' }),
      );
      await waitFor(() =>
        expect(mocks.connectPlatform).toHaveBeenCalledWith(
          'linkedin',
          undefined,
        ),
      );
      expect(mocks.connectOptions).toHaveBeenCalledWith({
        brandId: 'brand-1',
        returnTo: '/onboarding/brand?step=publish',
      });
    });

    it('does not guess between two accounts on one channel', async () => {
      mocks.listReadiness.mockResolvedValue([
        INSTAGRAM_READY,
        { ...INSTAGRAM_READY, credentialId: 'cred-2' },
      ]);
      render(<FirstDraftsOnboarding />);
      await goToPublish();
      const instagram = await card('instagram');
      expect(instagram.getByText(/Several accounts/)).toBeInTheDocument();
      expect(instagram.queryByRole('button')).not.toBeInTheDocument();
    });

    it('leaves out a rejected post', async () => {
      mocks.readDrafts.mockResolvedValue({
        ...savedRun(),
        verdicts: { 'post-linkedin': 'down' },
      });
      render(<FirstDraftsOnboarding />);
      await goToPublish();
      await card('instagram');
      expect(
        screen.queryByTestId('onboarding-publish-linkedin'),
      ).not.toBeInTheDocument();
    });

    it('shows why the server refused and keeps the post ready to send', async () => {
      mocks.listReadiness.mockResolvedValue([INSTAGRAM_READY]);
      mocks.publishTargetNow.mockResolvedValue({
        targets: [
          {
            error: { message: 'Instagram needs an image.' },
            id: 'post-instagram',
          },
        ],
      });
      render(<FirstDraftsOnboarding />);
      await goToPublish();
      const instagram = await card('instagram');
      fireEvent.click(
        instagram.getByRole('button', { name: 'Publish now on Instagram' }),
      );
      expect(
        await instagram.findByText('Instagram needs an image.'),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(
          instagram.getByRole('button', { name: 'Publish now on Instagram' }),
        ).toBeEnabled(),
      );
    });

    it('opens on this step when the provider sends the member back', async () => {
      mocks.search = new URLSearchParams('step=publish');
      render(<FirstDraftsOnboarding />);
      expect(
        await screen.findByRole('heading', {
          name: 'Your first posts are ready',
        }),
      ).toBeInTheDocument();
    });
  });

  it('resumes the step a member left from', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    sessionStorage.setItem(
      'genfeed.onboarding.view.["user-1","org-1","brand-1"]',
      JSON.stringify({ phase: 'channels', url: 'acme.co' }),
    );
    render(<FirstDraftsOnboarding />);
    expect(
      await screen.findByTestId('connect-row-instagram'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument();
  });

  it('opens on the drafts when the saved step no longer exists', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    sessionStorage.setItem(
      'genfeed.onboarding.view.["user-1","org-1","brand-1"]',
      JSON.stringify({ phase: 'desktop', url: 'acme.co' }),
    );
    render(<FirstDraftsOnboarding />);
    expect(await screen.findByText('twitter draft text')).toBeInTheDocument();
    expect(
      screen.queryByTestId('connect-row-instagram'),
    ).not.toBeInTheDocument();
  });

  it('requires a skip confirmation and lets the user keep reviewing', async () => {
    render(<FirstDraftsOnboarding />);
    await screen.findByRole('button', { name: /^I have no website/ });
    fireEvent.click(screen.getByRole('button', { name: 'Skip onboarding' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      'better content',
    );
    expect(mocks.completeOnboarding).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep reviewing' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Skip onboarding' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Skip onboarding',
      }),
    );
    await waitFor(() =>
      expect(mocks.completeOnboarding).toHaveBeenCalledTimes(1),
    );
  });

  it('does not generate when recovery fails', async () => {
    mocks.readDrafts.mockRejectedValue(new Error('network'));
    render(<FirstDraftsOnboarding />);
    expect(await screen.findByRole('alert')).toHaveTextContent('recover');
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
    await startFromLink();
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
  });

  it('shows partial saved results while the same server run is working', async () => {
    mocks.readDrafts.mockResolvedValue({ ...savedRun(), status: 'running' });
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
  });

  it('preserves the useful text drafts when an image fails', async () => {
    const result = {
      ...drafts('partial'),
      imageUrl: null,
      imageIngredientId: null,
    };
    mocks.readDrafts.mockResolvedValue({ ...savedRun(), result });
    render(<FirstDraftsOnboarding />);
    expect(await screen.findByText('twitter draft text')).toBeInTheDocument();
    expect(
      screen.getByText('Image unavailable. Your text drafts are saved.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        'Some posts couldn’t be created. Your other drafts are saved.',
      ),
    ).not.toBeInTheDocument();
  });

  it('falls back to brand context when the public profile cannot be read', async () => {
    mocks.scanBrand.mockResolvedValue({ status: 'failed', reason: 'blocked' });
    render(<FirstDraftsOnboarding />);
    await startFromLink('https://instagram.com/acme');
    expect(
      await screen.findByText('Tell us what we missed'),
    ).toBeInTheDocument();
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
  });

  it('keeps Expert organizations on their positioning interview path', async () => {
    mocks.isNeverPaid = true;
    mocks.selectedBrand = {
      label: 'Expert',
      description: '',
      primaryColor: '#222',
      secondaryColor: '#eee',
      organization: { accountType: 'EXPERT' },
    };
    render(<FirstDraftsOnboarding />);
    await chooseNoWebsite();
    expect(mocks.handleStepComplete).toHaveBeenCalledWith(
      'brand',
      undefined,
      expect.any(Function),
    );
    expect(mocks.renderInterview).not.toHaveBeenCalled();
  });

  it('shows paid status and Continue when revisiting after checkout with a saved interview', async () => {
    mocks.isNeverPaid = false;
    mocks.search = new URLSearchParams('checkout=success');
    sessionStorage.setItem(
      'genfeed.onboarding.view.' +
        JSON.stringify(['user-1', 'org-1', 'brand-1']),
      JSON.stringify({
        phase: 'trial',
        isInterview: true,
        hasBrandInput: true,
        interviewAnswers: { description: 'Service' },
      }),
    );
    mocks.readDrafts.mockResolvedValue(savedRun());
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    expect(
      screen.getByRole('button', { name: 'Continue' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^Pay / }),
    ).not.toBeInTheDocument();
  });

  it('ignores completion after leaving and reopening the same brand interview', async () => {
    mocks.isNeverPaid = true;
    render(<FirstDraftsOnboarding />);
    await chooseNoWebsite();
    const finishInterview = mocks.renderInterview.mock.calls.at(-1)?.[0];
    if (!finishInterview) throw new Error('Interview did not render');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await chooseNoWebsite();
    act(() => finishInterview({ description: 'Old request' }));
    expect(
      screen.getByRole('button', { name: 'Complete interview' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Start your trial')).not.toBeInTheDocument();
  });

  it('detaches an unfinished website scan when entering the interview', async () => {
    mocks.isNeverPaid = true;
    let finishScan: (value: { status: 'failed'; reason: string }) => void =
      () => {};
    mocks.scanBrand.mockReturnValue(
      new Promise((resolve) => {
        finishScan = resolve;
      }),
    );
    render(<FirstDraftsOnboarding />);
    await startFromLink('acme.co', 'Continue');
    await waitFor(() => expect(mocks.scanBrand).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await findWebsiteField();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await chooseNoWebsite();
    await act(async () => finishScan({ status: 'failed', reason: 'blocked' }));
    expect(
      screen.getByRole('button', { name: 'Complete interview' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Tell us what we missed'),
    ).not.toBeInTheDocument();
  });

  it('resumes an unfinished interview after previously scanning a website', async () => {
    mocks.isNeverPaid = true;
    sessionStorage.setItem(
      'genfeed.onboarding.view.' +
        JSON.stringify(['user-1', 'org-1', 'brand-1']),
      JSON.stringify({
        phase: 'interview',
        isInterview: true,
        hasBrandInput: true,
        interviewAnswers: {},
      }),
    );
    render(<FirstDraftsOnboarding />);
    expect(
      await screen.findByRole('button', { name: 'Complete interview' }),
    ).toBeInTheDocument();
  });

  it('ignores a late interview completion after switching brands', async () => {
    mocks.isNeverPaid = true;
    const view = render(<FirstDraftsOnboarding />);
    await chooseNoWebsite();
    const finishInterview = mocks.renderInterview.mock.calls.at(-1)?.[0];
    if (!finishInterview) throw new Error('Interview did not render');
    mocks.brandId = 'brand-2';
    view.rerender(<FirstDraftsOnboarding />);
    await screen.findByRole('button', { name: /^I have no website/ });
    act(() =>
      finishInterview({
        description: 'Previous brand',
        audience: ['Founders'],
        tone: 'Friendly',
        goals: ['Find customers'],
        frequency: 'Weekly',
      }),
    );
    expect(screen.queryByText('Start your trial')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /^I have no website/ }),
    ).toBeInTheDocument();
  });

  it('ignores a late recovery result after switching brands', async () => {
    let finish: (value: ReturnType<typeof savedRun>) => void = () => {};
    mocks.readDrafts.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const view = render(<FirstDraftsOnboarding />);
    await waitFor(() => expect(mocks.readDrafts).toHaveBeenCalled());
    mocks.brandId = 'brand-2';
    view.rerender(<FirstDraftsOnboarding />);
    await screen.findByRole('button', { name: /^I have no website/ });
    await act(async () => finish(savedRun()));
    expect(screen.queryByText('twitter draft text')).not.toBeInTheDocument();
  });
  it('restores server content even when browser storage is blocked', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
  });
  it('clears the OAuth return step when going back to drafts', async () => {
    mocks.search = new URLSearchParams('step=channels');
    mocks.readDrafts.mockResolvedValue(savedRun());
    render(<FirstDraftsOnboarding />);
    await screen.findByTestId('connect-row-instagram');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await screen.findByText('twitter draft text');
    expect(mocks.replace).toHaveBeenCalledWith('/onboarding/brand');
  });

  it('retries a missing campaign image without generating new drafts', async () => {
    const missing = {
      ...drafts('partial'),
      imageUrl: null,
      imageIngredientId: null,
    };
    mocks.readDrafts
      .mockResolvedValueOnce({ ...savedRun(), result: missing })
      .mockResolvedValue({ ...savedRun(), mediaRetriesRemaining: 1 });
    mocks.retryDraftMedia.mockResolvedValue(drafts());
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    fireEvent.click(screen.getAllByRole('button', { name: 'Retry media' })[0]);
    await waitFor(() => expect(mocks.retryDraftMedia).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        screen.queryByText('Image unavailable. Your text drafts are saved.'),
      ).not.toBeInTheDocument(),
    );
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
  });

  it('shows the campaign image first and one image for each platform', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    render(<FirstDraftsOnboarding />);
    expect(
      await screen.findByRole('img', { name: /Campaign image for/ }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole('img', { name: 'Generated image for Instagram' }),
    ).toHaveLength(1);
    expect(
      screen.getByText(
        'Want this as video? Video is available with paid credits.',
      ),
    ).toBeInTheDocument();
  });

  it('puts the campaign image and the brand kit above the posts and Continue after them', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    render(<FirstDraftsOnboarding />);
    const campaign = await screen.findByRole('img', {
      name: /Campaign image for/,
    });
    const firstPost = await screen.findByText('twitter draft text');
    expect(
      campaign.compareDocumentPosition(firstPost) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const next = within(
      screen.getByRole('toolbar', { name: 'Onboarding actions' }),
    ).getByRole('button', {
      name: 'Continue',
    });
    expect(
      firstPost.compareDocumentPosition(next) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('says an image needs credits instead of calling it unavailable', async () => {
    mocks.readDrafts.mockResolvedValue({
      ...savedRun(),
      result: {
        ...drafts('partial'),
        campaignImages: campaignImages({
          instagram: 'needs_credits',
          linkedin: 'needs_credits',
        }),
      },
    });
    render(<FirstDraftsOnboarding />);
    expect(
      (await screen.findAllByText(/This image needs credits\./)).length,
    ).toBe(2);
    expect(
      screen.queryByText('Image unavailable. Your draft is saved.'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Retry media' }),
    ).not.toBeInTheDocument();
  });

  it('offers no retry once the run has used them all', async () => {
    const missing = { ...drafts('partial'), imageUrl: null };
    mocks.readDrafts.mockResolvedValue({
      ...savedRun(),
      mediaRetriesRemaining: 0,
      result: missing,
    });
    render(<FirstDraftsOnboarding />);
    await screen.findByText('Image unavailable. Your text drafts are saved.');
    expect(
      screen.queryByRole('button', { name: 'Retry media' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the drafts and says so when the media retry fails', async () => {
    const missing = { ...drafts('partial'), imageUrl: null };
    mocks.readDrafts.mockResolvedValue({ ...savedRun(), result: missing });
    mocks.retryDraftMedia.mockRejectedValue(new Error('provider failed'));
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    fireEvent.click(screen.getAllByRole('button', { name: 'Retry media' })[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We couldn’t create the media',
    );
    expect(screen.getByText('twitter draft text')).toBeInTheDocument();
  });
  it('says what the scan understood and offers a redo from the review', async () => {
    render(<FirstDraftsOnboarding />);
    await startFromLink();
    expect(
      await screen.findByText('You sell A scheduling tool to Founders.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Round 1 of 2')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: "This doesn't look right" }),
    ).toBeEnabled();
  });

  it('opens the form with what we understood and redoes the posts from it', async () => {
    render(<FirstDraftsOnboarding />);
    await startFromLink();
    await screen.findByText('twitter draft text');
    fireEvent.click(
      screen.getByRole('button', { name: "This doesn't look right" }),
    );
    const offer = await screen.findByRole('textbox', {
      name: 'What do you sell or offer?',
    });
    expect(offer).toHaveValue('A scheduling tool');
    expect(
      screen.getByRole('textbox', { name: 'Who are the posts for?' }),
    ).toHaveValue('Founders');
    fireEvent.change(offer, { target: { value: 'Calendar software' } });
    mocks.generateDrafts.mockResolvedValueOnce({
      ...drafts(),
      requestKey: 'key-redo',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Redo Posts' }));
    expect(
      await screen.findByText('You sell Calendar software to Founders.'),
    ).toBeInTheDocument();
    expect(mocks.generateDrafts).toHaveBeenLastCalledWith(
      'brand-1',
      {
        context: {
          audience: 'Founders',
          offer: 'Calendar software',
          tone: 'keep',
        },
        previousRequestKey: 'key-twitter',
      },
      expect.any(AbortSignal),
    );
    expect(screen.getByText('Round 2 of 2')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: "This doesn't look right" }),
    ).toBeDisabled();
  });

  it('keeps the understood line that matches the posts when the redo fails', async () => {
    render(<FirstDraftsOnboarding />);
    await startFromLink();
    await screen.findByText('twitter draft text');
    fireEvent.click(
      screen.getByRole('button', { name: "This doesn't look right" }),
    );
    fireEvent.change(
      await screen.findByRole('textbox', {
        name: 'What do you sell or offer?',
      }),
      { target: { value: 'Calendar software' } },
    );
    mocks.generateDrafts.mockRejectedValueOnce(new Error('provider failed'));
    mocks.readDrafts.mockResolvedValue({
      ...savedRun(),
      result: drafts(),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Redo Posts' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn');
    expect(
      screen.getByText('You sell A scheduling tool to Founders.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Calendar software/)).not.toBeInTheDocument();
  });

  it('keeps counting rounds when a media retry reconciles the saved run', async () => {
    const missing = { ...drafts('partial'), imageUrl: null };
    render(<FirstDraftsOnboarding />);
    await startFromLink();
    await screen.findByText('twitter draft text');
    fireEvent.click(
      screen.getByRole('button', { name: "This doesn't look right" }),
    );
    mocks.generateDrafts.mockResolvedValueOnce({
      ...missing,
      requestKey: 'key-redo',
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Redo Posts' }));
    expect(await screen.findByText('Round 2 of 2')).toBeInTheDocument();
    mocks.retryDraftMedia.mockResolvedValue(drafts());
    mocks.readDrafts.mockResolvedValue({
      ...savedRun(),
      mediaRetriesRemaining: 1,
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Retry media' })[0]);
    await waitFor(() => expect(mocks.retryDraftMedia).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        screen.queryByText('Image unavailable. Your text drafts are saved.'),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Round 2 of 2')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: "This doesn't look right" }),
    ).toBeDisabled();
  });

  it('returns to the same posts when the redo is cancelled', async () => {
    render(<FirstDraftsOnboarding />);
    await startFromLink();
    await screen.findByText('twitter draft text');
    fireEvent.click(
      screen.getByRole('button', { name: "This doesn't look right" }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Keep Posts' }));
    expect(await screen.findByText('twitter draft text')).toBeInTheDocument();
    expect(mocks.generateDrafts).toHaveBeenCalledTimes(1);
  });

  it('keeps the redo closed for a finished user replaying the saved run', async () => {
    mocks.isCompleted = true;
    mocks.readDrafts.mockResolvedValue(savedRun());
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    expect(
      screen.getByRole('button', { name: "This doesn't look right" }),
    ).toBeDisabled();
  });
  it('writes another post for one rejected channel and keeps the rest', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    const rewritten = drafts();
    rewritten.drafts = rewritten.drafts.map((draft) =>
      draft.platform === 'twitter'
        ? { ...draft, postId: 'post-twitter-2', text: 'a different x post' }
        : draft,
    );
    mocks.redoDraft.mockResolvedValue(rewritten);
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    expect(
      screen.queryByRole('button', { name: 'Write another' }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(screen.getByTestId('onboarding-draft-twitter')).getByRole(
        'button',
        { name: 'Not for me' },
      ),
    );
    mocks.readDrafts.mockResolvedValue({
      ...savedRun(),
      draftRewritesRemaining: {
        instagram: 2,
        linkedin: 2,
        tiktok: 2,
        twitter: 1,
      },
      result: rewritten,
    });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Write another' }),
    );
    expect(await screen.findByText('a different x post')).toBeInTheDocument();
    expect(mocks.redoDraft).toHaveBeenCalledWith(
      'brand-1',
      'twitter',
      expect.any(AbortSignal),
    );
    expect(screen.getByText('instagram draft text')).toBeInTheDocument();
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
  });

  it('says it was the last rewrite and offers no more for that channel', async () => {
    mocks.readDrafts.mockResolvedValue({
      ...savedRun(),
      draftRewritesRemaining: {
        instagram: 2,
        linkedin: 2,
        tiktok: 2,
        twitter: 0,
      },
    });
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    fireEvent.click(
      within(screen.getByTestId('onboarding-draft-twitter')).getByRole(
        'button',
        { name: 'Not for me' },
      ),
    );
    expect(
      await screen.findByText('That was the last rewrite for this post.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Write another' }),
    ).not.toBeInTheDocument();
  });

  it('shows a card with Try again for a channel that could not be written', async () => {
    const partial = drafts('partial');
    partial.drafts = partial.drafts.filter(
      (draft) => draft.platform !== 'linkedin',
    );
    mocks.readDrafts.mockResolvedValue({ ...savedRun(), result: partial });
    mocks.redoDraft.mockResolvedValue(drafts());
    render(<FirstDraftsOnboarding />);
    const card = await screen.findByTestId('onboarding-draft-missing-linkedin');
    expect(card).toHaveTextContent('We could not write this one this time.');
    mocks.readDrafts.mockResolvedValue(savedRun());
    fireEvent.click(within(card).getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(mocks.redoDraft).toHaveBeenCalledWith(
        'brand-1',
        'linkedin',
        expect.any(AbortSignal),
      ),
    );
    expect(await screen.findByText('linkedin draft text')).toBeInTheDocument();
  });

  it('keeps the posts and says so when writing another fails', async () => {
    mocks.readDrafts.mockResolvedValue(savedRun());
    mocks.redoDraft.mockRejectedValue(new Error('provider failed'));
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    fireEvent.click(
      within(screen.getByTestId('onboarding-draft-twitter')).getByRole(
        'button',
        { name: 'Not for me' },
      ),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Write another' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We couldn’t write another post',
    );
    expect(screen.getByText('twitter draft text')).toBeInTheDocument();
  });

  it('offers no rewrite to a finished user replaying the saved run', async () => {
    mocks.isCompleted = true;
    mocks.readDrafts.mockResolvedValue(savedRun());
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    fireEvent.click(
      within(screen.getByTestId('onboarding-draft-twitter')).getByRole(
        'button',
        { name: 'Not for me' },
      ),
    );
    await screen.findByRole('button', { name: 'Undo' });
    expect(
      screen.queryByRole('button', { name: 'Write another' }),
    ).not.toBeInTheDocument();
  });

  it('does not start a new generation run when rewrite X has no rewrites left', async () => {
    mocks.readDrafts.mockResolvedValue({
      ...savedRun(),
      draftRewritesRemaining: {
        instagram: 2,
        linkedin: 2,
        tiktok: 2,
        twitter: 0,
      },
    });
    render(<FirstDraftsOnboarding />);
    await screen.findByText('twitter draft text');
    const composer = within(
      screen.getByTestId('onboarding-composer'),
    ).getByRole('textbox');
    fireEvent.change(composer, { target: { value: 'rewrite X' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(
      await screen.findByText('No rewrites left for that channel.'),
    ).toBeInTheDocument();
    expect(mocks.redoDraft).not.toHaveBeenCalled();
    expect(mocks.generateDrafts).not.toHaveBeenCalled();
  });

  describe('step analytics', () => {
    const steps = () =>
      mocks.captureEvent.mock.calls
        .filter(([event]) => event === 'onboarding_step')
        .map(([, { action, step }]) => `${step} ${action}`);

    it('reports the way from the link to a finished onboarding, and only the step and action', async () => {
      render(<FirstDraftsOnboarding />);
      await startFromLink();
      await goToPublish();
      fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
      await waitFor(() =>
        expect(steps()).toEqual([
          'url entered',
          'url completed',
          'working entered',
          'working completed',
          'review entered',
          'review completed',
          'channels entered',
          // Left with no account connected.
          'channels skipped',
          'publish entered',
          // Finished with nothing published or scheduled.
          'publish skipped',
        ]),
      );
      for (const [event, properties] of mocks.captureEvent.mock.calls)
        if (event === 'onboarding_step')
          expect(Object.keys(properties).sort()).toEqual(['action', 'step']);
      expect(JSON.stringify(mocks.captureEvent.mock.calls)).not.toMatch(
        /acme|owner|draft text/i,
      );
    });

    it('completes the channels once an account is connected', async () => {
      mocks.readDrafts.mockResolvedValue(savedRun());
      mocks.listReadiness.mockResolvedValue([
        { providerKey: 'instagram', credentialId: 'cred-1', canSchedule: true },
      ]);
      render(<FirstDraftsOnboarding />);
      await goToChannels();
      await screen.findByRole('button', { name: 'Instagram connected' });
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await waitFor(() => expect(steps()).toContain('channels completed'));
      expect(steps()).not.toContain('channels skipped');
    });

    it('does not enter a step twice when the member goes back', async () => {
      mocks.readDrafts.mockResolvedValue(savedRun());
      render(<FirstDraftsOnboarding />);
      await goToChannels();
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      await goToChannels();
      expect(steps()).toEqual([
        'review entered',
        'review completed',
        'channels entered',
        'review completed',
      ]);
    });

    it('reports the step a member skipped the onboarding from, once it is left', async () => {
      let leave: () => void = () => {};
      mocks.completeOnboarding.mockReturnValue(
        new Promise<void>((resolve) => {
          leave = resolve;
        }),
      );
      mocks.readDrafts.mockResolvedValue(savedRun());
      render(<FirstDraftsOnboarding />);
      await screen.findByText('twitter draft text');
      fireEvent.click(screen.getByRole('button', { name: 'Skip onboarding' }));
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', {
          name: 'Skip onboarding',
        }),
      );
      expect(steps()).toEqual(['review entered']);
      await act(async () => leave());
      expect(steps()).toEqual(['review entered', 'review skipped']);
    });

    it('reports the payment once, when the member is back and it shows', async () => {
      mocks.isNeverPaid = true;
      const page = render(<FirstDraftsOnboarding />);
      await chooseNoWebsite();
      fireEvent.click(
        await screen.findByRole('button', { name: 'Complete interview' }),
      );
      await screen.findByText('Start your trial');
      expect(steps()).toEqual([
        'url entered',
        'url skipped',
        'interview entered',
        'interview completed',
        'trial entered',
      ]);

      page.unmount();
      mocks.captureEvent.mockClear();
      mocks.isNeverPaid = false;
      mocks.search = new URLSearchParams('checkout=success');
      const paid = render(<FirstDraftsOnboarding />);
      await screen.findByText('twitter draft text');
      paid.unmount();
      render(<FirstDraftsOnboarding />);
      await screen.findByText('twitter draft text');
      expect(steps().sort()).toEqual(['review entered', 'trial completed']);
    });

    it('reports a checkout that did not open and leaves the trial open', async () => {
      mocks.isNeverPaid = true;
      mocks.openCheckout.mockRejectedValue(new Error('refused'));
      render(<FirstDraftsOnboarding />);
      await startFromLink('acme.co', 'Continue');
      fireEvent.click(await screen.findByTestId('onboarding-trial-pay'));
      await waitFor(() => expect(steps().at(-1)).toBe('trial failed'));
      expect(steps()).not.toContain('trial completed');
    });

    const sent = (name: string) =>
      mocks.captureEvent.mock.calls
        .filter(([event]) => event === name)
        .map(([, properties]) => properties);

    it('reports the kind of answer and a refused one, never what was typed', async () => {
      render(<FirstDraftsOnboarding />);
      await startFromLink('na');
      await screen.findByRole('alert');
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      await openAccount();
      const field = screen.getByRole('textbox', { name: 'Your X handle' });
      fireEvent.change(field, { target: { value: 'my brand' } });
      fireEvent.keyDown(field, { key: 'Enter' });
      fireEvent.change(field, { target: { value: 'acmecandles' } });
      fireEvent.keyDown(field, { key: 'Enter' });
      await screen.findByText('twitter draft text');
      expect(sent('onboarding_answer')).toEqual([
        { answer: 'website', outcome: 'chosen' },
        { answer: 'website', outcome: 'rejected' },
        { answer: 'account', outcome: 'chosen' },
        { answer: 'x', outcome: 'rejected' },
        { answer: 'x', outcome: 'chosen' },
      ]);
      expect(JSON.stringify(mocks.captureEvent.mock.calls)).not.toMatch(
        /acmecandles|my brand/,
      );
    });

    it('reports Pay, Stripe opening and one return without a payment', async () => {
      mocks.isNeverPaid = true;
      const page = render(<FirstDraftsOnboarding />);
      await startFromLink('acme.co', 'Continue');
      fireEvent.click(await screen.findByTestId('onboarding-trial-pay'));
      await waitFor(() =>
        expect(sent('onboarding_checkout')).toEqual([
          { action: 'pay_pressed' },
          { action: 'opened' },
        ]),
      );

      page.unmount();
      mocks.captureEvent.mockClear();
      mocks.search = new URLSearchParams('checkout=cancelled');
      const back = render(<FirstDraftsOnboarding />);
      await screen.findByText('Checkout was cancelled. Nothing was charged.');
      back.unmount();
      render(<FirstDraftsOnboarding />);
      await screen.findByText('Checkout was cancelled. Nothing was charged.');
      expect(sent('onboarding_checkout')).toEqual([
        { action: 'returned_unpaid' },
      ]);
    });

    it('does not take a slow payment for a return without one', async () => {
      mocks.isNeverPaid = true;
      const page = render(<FirstDraftsOnboarding />);
      await startFromLink('acme.co', 'Continue');
      fireEvent.click(await screen.findByTestId('onboarding-trial-pay'));
      await waitFor(() => expect(sent('onboarding_checkout')).toHaveLength(2));
      page.unmount();
      mocks.captureEvent.mockClear();
      mocks.search = new URLSearchParams('checkout=success');
      render(<FirstDraftsOnboarding />);
      await waitFor(() => expect(steps()).toContain('review entered'));
      expect(sent('onboarding_checkout')).toEqual([]);
    });

    it('reports a refused payment with its reason, not as opened', async () => {
      mocks.isNeverPaid = true;
      mocks.openCheckout.mockRejectedValue(
        Object.assign(new Error('refused'), { status: 400 }),
      );
      render(<FirstDraftsOnboarding />);
      await startFromLink('acme.co', 'Continue');
      fireEvent.click(await screen.findByTestId('onboarding-trial-pay'));
      await waitFor(() => expect(steps().at(-1)).toBe('trial failed'));
      expect(sent('onboarding_checkout')).toEqual([
        { action: 'pay_pressed' },
        { action: 'refused', reason: 'rejected' },
      ]);
    });

    it('reports nothing for a finished user replaying the onboarding', async () => {
      mocks.isCompleted = true;
      mocks.readDrafts.mockResolvedValue(savedRun());
      render(<FirstDraftsOnboarding />);
      await goToPublish();
      fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
      await waitFor(() => expect(mocks.completeOnboarding).toHaveBeenCalled());
      expect(mocks.captureEvent).not.toHaveBeenCalled();
    });
  });
});
