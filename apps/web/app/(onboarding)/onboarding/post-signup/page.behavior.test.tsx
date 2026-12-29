// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ONBOARDING_STORAGE_KEYS } from '@/lib/onboarding/onboarding-access.util';
import commonMessages from '../../../../messages/en/common.json';
import PostSignupPage from './page';

const {
  captureAnalyticsEventMock,
  captureBrandOsFunnelStageMock,
  claimBrandOsPreviewMock,
  claimPublicYoutubeClipperMock,
  claimReferralMock,
  createCheckoutSessionMock,
  currentUserState,
  getTokenMock,
  getTokenState,
  getMyOrganizationsMock,
  updateAccountTypeMock,
  findOrganizationBrandsMock,
  hasSingleStepOnboardingMock,
  hasOrganizationBillingMock,
  isSaaSMock,
  isSelfHostedMock,
  managedCreateCheckoutSessionMock,
  patchBrandMock,
  recordSignupAttributionMock,
  resolveAuthTokenMock,
  searchParamsState,
} = vi.hoisted(() => ({
  captureAnalyticsEventMock: vi.fn(),
  captureBrandOsFunnelStageMock: vi.fn(),
  claimBrandOsPreviewMock: vi.fn(),
  claimPublicYoutubeClipperMock: vi.fn(),
  claimReferralMock: vi.fn(),
  createCheckoutSessionMock: vi.fn(),
  currentUserState: {
    currentUser: {
      email: 'local@example.com',
      firstName: 'Local',
      id: 'user-123',
      lastName: 'User',
      onboardingStepsCompleted: [] as string[],
    },
    isLoading: false,
  },
  getTokenMock: vi.fn(),
  getTokenState: {
    current: undefined as unknown as () => Promise<string | null>,
  },
  getMyOrganizationsMock: vi.fn(),
  updateAccountTypeMock: vi.fn(),
  findOrganizationBrandsMock: vi.fn(),
  hasSingleStepOnboardingMock: vi.fn(),
  hasOrganizationBillingMock: vi.fn(),
  isSaaSMock: vi.fn(),
  isSelfHostedMock: vi.fn(),
  managedCreateCheckoutSessionMock: vi.fn(),
  patchBrandMock: vi.fn(),
  recordSignupAttributionMock: vi.fn(),
  resolveAuthTokenMock: vi.fn(),
  searchParamsState: {
    value: new URLSearchParams(),
  },
}));

vi.mock('@/lib/analytics', () => ({
  ANALYTICS_EVENTS: {
    CHECKOUT_STARTED: 'checkout_started',
    PUBLIC_YOUTUBE_CLIPPER_PROJECT_CLAIMED:
      'public_youtube_clipper_project_claimed',
    SIGNUP_COMPLETED: 'signup_completed',
  },
  captureAnalyticsEvent: captureAnalyticsEventMock,
  captureBrandOsFunnelStage: captureBrandOsFunnelStageMock,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    getToken: getTokenState.current,
    isLoaded: true,
    isSignedIn: true,
    orgId: null,
    sessionId: 'session-123',
    userId: 'user-123',
  }),
}));

vi.mock('@hooks/auth/use-auth-user/use-auth-user', () => ({
  useAuthUser: () => ({
    isLoaded: true,
    isSignedIn: true,
    user: {
      firstName: 'Local',
      fullName: 'Local User',
      id: 'user-123',
      imageIngredientId: null,
      imageUrl: null,
      lastName: 'User',
      primaryEmailAddress: { emailAddress: 'local@example.com' },
      publicMetadata: {},
      reload: vi.fn(),
      updatedAt: null,
    },
  }),
}));

vi.mock('@contexts/user/user-context/user-context', () => ({
  useCurrentUser: () => currentUserState,
}));

vi.mock('@helpers/auth/auth.helper', () => ({
  getPlaywrightAuthState: () => null,
  resolveAuthToken: (...args: unknown[]) => resolveAuthTokenMock(...args),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => searchParamsState.value,
}));

vi.mock('@services/billing/stripe.service', () => ({
  StripeService: {
    getInstance: vi.fn(() => ({
      createCheckoutSession: createCheckoutSessionMock,
    })),
  },
}));

vi.mock('@services/billing/managed-credits.service', () => ({
  ManagedCreditsService: {
    createCheckoutSession: managedCreateCheckoutSessionMock,
  },
}));

vi.mock('@services/billing/referrals.service', () => ({
  ReferralsService: {
    getInstance: vi.fn(() => ({ claim: claimReferralMock })),
  },
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    plans: {
      payg: 'price_payg',
    },
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock('@services/organization/organizations.service', () => ({
  OrganizationsService: {
    getInstance: vi.fn(() => ({
      findOrganizationBrands: findOrganizationBrandsMock,
      getMyOrganizations: getMyOrganizationsMock,
      updateAccountType: updateAccountTypeMock,
    })),
  },
}));

vi.mock('@services/organization/users.service', () => ({
  UsersService: {
    getInstance: vi.fn(() => ({
      recordSignupAttribution: recordSignupAttributionMock,
    })),
  },
}));

vi.mock('@services/social/brands.service', () => ({
  BrandsService: {
    getInstance: vi.fn(() => ({
      claimBrandOsPreview: claimBrandOsPreviewMock,
      patch: patchBrandMock,
    })),
  },
}));

vi.mock('@services/content/clipper-projects.service', () => ({
  ClipperProjectsService: {
    getInstance: vi.fn(() => ({
      claimPublicYoutubeClipper: claimPublicYoutubeClipperMock,
    })),
  },
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({ label, onClick }: { label: string; onClick?: () => void }) => (
    <button type="button" onClick={onClick}>
      {label}
    </button>
  ),
}));

vi.mock('@genfeedai/config/license', () => ({
  hasOrganizationBillingHint: () => hasOrganizationBillingMock(),
}));

vi.mock('@genfeedai/config/deployment', () => ({
  hasSingleStepOnboarding: () => hasSingleStepOnboardingMock(),
  isSaaS: () => isSaaSMock(),
  isSelfHostedDeployment: () => isSelfHostedMock(),
}));

const localStorageMock = (() => {
  let store: Record<string, string> = {};

  return {
    clear: () => {
      store = {};
    },
    getItem: (key: string) => store[key] ?? null,
    removeItem: (key: string) => {
      delete store[key];
    },
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
  };
})();

describe('PostSignupPage behavior', () => {
  let locationState: { href: string; origin: string };

  beforeEach(() => {
    createCheckoutSessionMock.mockReset();
    captureAnalyticsEventMock.mockReset();
    captureBrandOsFunnelStageMock.mockReset();
    claimBrandOsPreviewMock.mockReset();
    claimPublicYoutubeClipperMock.mockReset();
    claimReferralMock.mockReset();
    recordSignupAttributionMock.mockReset();
    recordSignupAttributionMock.mockResolvedValue(undefined);
    managedCreateCheckoutSessionMock.mockReset();
    patchBrandMock.mockReset();
    patchBrandMock.mockResolvedValue({});
    getTokenMock.mockReset();
    getTokenState.current = getTokenMock;
    getMyOrganizationsMock.mockReset();
    updateAccountTypeMock.mockReset();
    updateAccountTypeMock.mockResolvedValue({});
    findOrganizationBrandsMock.mockReset();
    hasSingleStepOnboardingMock.mockReset();
    hasOrganizationBillingMock.mockReset();
    isSaaSMock.mockReset();
    isSelfHostedMock.mockReset();
    resolveAuthTokenMock.mockReset();
    localStorageMock.clear();

    currentUserState.currentUser = {
      email: 'local@example.com',
      firstName: 'Local',
      id: 'user-123',
      lastName: 'User',
      onboardingStepsCompleted: [],
    };
    currentUserState.isLoading = false;
    // Community is the default deployment under test: self-hosted web, which
    // onboards on the single onboarding page with no managed checkout.
    hasSingleStepOnboardingMock.mockReturnValue(true);
    hasOrganizationBillingMock.mockReturnValue(false);
    isSaaSMock.mockReturnValue(false);
    isSelfHostedMock.mockReturnValue(true);
    resolveAuthTokenMock.mockResolvedValue('api-token');
    getMyOrganizationsMock.mockResolvedValue([
      {
        brand: null,
        id: 'org-1',
        isActive: true,
        isOwner: true,
        label: 'Acme',
        slug: 'acme',
      },
    ]);
    findOrganizationBrandsMock.mockResolvedValue([
      { id: 'brand-1', slug: 'acme-brand' },
    ]);
    claimBrandOsPreviewMock.mockResolvedValue({
      id: 'brand-1',
      status: 'claimed',
    });
    claimPublicYoutubeClipperMock.mockResolvedValue({
      projectId: 'clipper-project-1',
      status: 'claimed',
    });
    claimReferralMock.mockResolvedValue({
      isAccepted: true,
      status: 'accepted',
    });
    createCheckoutSessionMock.mockResolvedValue({
      url: 'https://checkout.stripe.test/session',
    });
    managedCreateCheckoutSessionMock.mockResolvedValue({
      url: 'https://checkout.stripe.test/managed-session',
    });
    searchParamsState.value = new URLSearchParams();

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: localStorageMock,
    });

    locationState = {
      href: 'http://localhost/onboarding/post-signup',
      origin: 'http://localhost',
    };

    Object.defineProperty(window, 'location', {
      configurable: true,
      value: locationState,
    });
  });

  it('opens the camera workflow for returning members without reporting a new signup or taking a redirect from the link', async () => {
    searchParamsState.value = new URLSearchParams(
      'template=fashion-camera-loop&utm_source=shop&redirect_url=https://outside.invalid&brandId=other',
    );
    currentUserState.currentUser = {
      ...currentUserState.currentUser,
      isOnboardingCompleted: true,
    } as typeof currentUserState.currentUser;
    render(<PostSignupPage />);
    await waitFor(() =>
      expect(locationState.href).toBe(
        '/automation/workflows/templates?template=fashion-camera-loop&utm_campaign=fashion-camera-loop&utm_source=shop&utm_medium=referral&utm_content=fashion-camera-loop',
      ),
    );
    expect(createCheckoutSessionMock).not.toHaveBeenCalled();
  });
  it('routes Community signups directly to the onboarding page and clears stale plan handoff', async () => {
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.selectedPlan, 'price_123');
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.brandDomain, 'acme.co');

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(locationState.href).toBe('/onboarding/brand');
    });

    expect(
      localStorage.getItem(ONBOARDING_STORAGE_KEYS.selectedPlan),
    ).toBeNull();
    expect(createCheckoutSessionMock).not.toHaveBeenCalled();
  });

  it('claims an opaque Brand OS token into the active tenant and routes to review', async () => {
    const token = 'a'.repeat(43);
    searchParamsState.value = new URLSearchParams({ brandOsToken: token });

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(claimBrandOsPreviewMock).toHaveBeenCalledWith('brand-1', {
        previewToken: token,
      });
    });
    expect(findOrganizationBrandsMock).toHaveBeenCalledWith('org-1');
    expect(captureBrandOsFunnelStageMock).toHaveBeenCalledWith('draft_saved');
    expect(locationState.href).toBe(
      '/acme/acme-brand/agent?settings=brand%2Fbrand-kit',
    );
  });

  it('retries a recoverable Brand OS storage outage without losing the token', async () => {
    const token = 'a'.repeat(43);
    searchParamsState.value = new URLSearchParams({ brandOsToken: token });
    claimBrandOsPreviewMock
      .mockRejectedValueOnce(new Error('Redis unavailable'))
      .mockResolvedValueOnce({ id: 'brand-1', status: 'claimed' });

    render(<PostSignupPage />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Retry saving preview' }),
    );

    await waitFor(() =>
      expect(claimBrandOsPreviewMock).toHaveBeenCalledTimes(2),
    );
    expect(claimBrandOsPreviewMock).toHaveBeenLastCalledWith('brand-1', {
      previewToken: token,
    });
    expect(locationState.href).toBe(
      '/acme/acme-brand/agent?settings=brand%2Fbrand-kit',
    );
  });

  it('claims an opaque clipper-tool token and routes into the Studio project', async () => {
    const token = 'b'.repeat(43);
    searchParamsState.value = new URLSearchParams({ clipToolToken: token });

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(claimPublicYoutubeClipperMock).toHaveBeenCalledWith({
        brandId: 'brand-1',
        previewToken: token,
      });
    });
    expect(locationState.href).toBe(
      '/acme/acme-brand/clipper/clipper-project-1',
    );
    expect(captureAnalyticsEventMock).toHaveBeenCalledWith(
      'public_youtube_clipper_project_claimed',
      { source: 'public_preview' },
    );
  });

  it('uses URL payg handoff to bypass stale stored paid plan checkout', async () => {
    searchParamsState.value = new URLSearchParams(
      'plan=payg&brandDomain=https://www.acme.co/path&brandName=Acme',
    );
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.selectedPlan, 'price_stale');

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(locationState.href).toBe('/onboarding/brand');
    });

    expect(
      localStorage.getItem(ONBOARDING_STORAGE_KEYS.selectedPlan),
    ).toBeNull();
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEYS.brandDomain)).toBe(
      'acme.co',
    );
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEYS.brandName)).toBe(
      'Acme',
    );
    expect(createCheckoutSessionMock).not.toHaveBeenCalled();
    // genfeedai/genfeed.ai#4969: the free payg handoff must never count as
    // plan intent, or the signup->checkout funnel alert skews toward a
    // near-zero conversion rate.
    expect(captureAnalyticsEventMock).toHaveBeenCalledWith('signup_completed', {
      handoffSource: 'post_signup',
      hasCloudHandoff: false,
      hasCreditsIntent: false,
      hasPlanIntent: false,
    });
  });

  it('uses URL free plan handoff to bypass stale stored paid plan checkout (genfeedai/genfeed.ai#5311)', async () => {
    searchParamsState.value = new URLSearchParams(
      'plan=free&brandDomain=https://www.acme.co/path&brandName=Acme',
    );
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.selectedPlan, 'price_stale');

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(locationState.href).toBe('/onboarding/brand');
    });

    expect(createCheckoutSessionMock).not.toHaveBeenCalled();
    // genfeedai/genfeed.ai#5311: `?plan=free` must classify identically to
    // `?plan=payg` on SIGNUP_COMPLETED — both are free handoffs, never paid
    // intent — through the real usePostSignupRouting hook and event wiring,
    // matching the SIGNUP_STARTED assertion in sign-up-form.test.tsx.
    expect(captureAnalyticsEventMock).toHaveBeenCalledWith('signup_completed', {
      handoffSource: 'post_signup',
      hasCloudHandoff: false,
      hasCreditsIntent: false,
      hasPlanIntent: false,
    });
  });

  it('claims and clears referral attribution before starting a PAYG checkout', async () => {
    hasOrganizationBillingMock.mockReturnValue(true);
    isSelfHostedMock.mockReturnValue(false);
    searchParamsState.value = new URLSearchParams(
      'ref=frtesttestaa&credits=1000',
    );
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.referralCode, 'frtesttestaa');

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(claimReferralMock).toHaveBeenCalledWith('frtesttestaa');
      expect(createCheckoutSessionMock).toHaveBeenCalled();
    });
    expect(claimReferralMock.mock.invocationCallOrder[0]).toBeLessThan(
      createCheckoutSessionMock.mock.invocationCallOrder[0],
    );
    expect(
      localStorage.getItem(ONBOARDING_STORAGE_KEYS.referralCode),
    ).toBeNull();
  });

  it('continues signup when referral attribution is temporarily unavailable', async () => {
    hasOrganizationBillingMock.mockReturnValue(true);
    isSelfHostedMock.mockReturnValue(false);
    searchParamsState.value = new URLSearchParams(
      'ref=frtesttestaa&credits=1000',
    );
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.referralCode, 'frtesttestaa');
    claimReferralMock.mockRejectedValue(new Error('API unavailable'));

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(claimReferralMock).toHaveBeenCalledWith('frtesttestaa');
      expect(createCheckoutSessionMock).toHaveBeenCalled();
    });
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEYS.referralCode)).toBe(
      'frtesttestaa',
    );
  });

  it('does not let a hung referral claim block PAYG checkout', async () => {
    vi.useFakeTimers();
    try {
      hasOrganizationBillingMock.mockReturnValue(true);
      isSelfHostedMock.mockReturnValue(false);
      searchParamsState.value = new URLSearchParams(
        'ref=frtesttestaa&credits=1000',
      );
      localStorage.setItem(
        ONBOARDING_STORAGE_KEYS.referralCode,
        'frtesttestaa',
      );
      claimReferralMock.mockReturnValue(new Promise(() => undefined));

      render(<PostSignupPage />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });

      expect(claimReferralMock).toHaveBeenCalledWith('frtesttestaa');
      expect(createCheckoutSessionMock).toHaveBeenCalled();
      expect(localStorage.getItem(ONBOARDING_STORAGE_KEYS.referralCode)).toBe(
        'frtesttestaa',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('records and clears the stored signup source before routing', async () => {
    searchParamsState.value = new URLSearchParams(
      'signup_referrer=chatgpt.com',
    );
    localStorage.setItem(
      ONBOARDING_STORAGE_KEYS.signupAttribution,
      'signup_landing=%2Fstudio&signup_referrer=chatgpt.com',
    );

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(recordSignupAttributionMock).toHaveBeenCalledWith({
        landingPath: '/studio',
        referrerDomain: 'chatgpt.com',
      });
    });
    await waitFor(() => {
      expect(
        localStorage.getItem(ONBOARDING_STORAGE_KEYS.signupAttribution),
      ).toBeNull();
    });
  });

  it('skips attribution when the signup source was never captured', async () => {
    render(<PostSignupPage />);

    await waitFor(() => {
      expect(locationState.href).not.toBe(
        'http://localhost/onboarding/post-signup',
      );
    });
    expect(recordSignupAttributionMock).not.toHaveBeenCalled();
  });

  it('does not let a hung attribution request block routing', async () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(
        ONBOARDING_STORAGE_KEYS.signupAttribution,
        'utm_source=producthunt',
      );
      recordSignupAttributionMock.mockReturnValue(new Promise(() => undefined));

      render(<PostSignupPage />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });

      expect(recordSignupAttributionMock).toHaveBeenCalledWith({
        utmSource: 'producthunt',
      });
      expect(locationState.href).not.toBe(
        'http://localhost/onboarding/post-signup',
      );
      expect(
        localStorage.getItem(ONBOARDING_STORAGE_KEYS.signupAttribution),
      ).toBe('utm_source=producthunt');
    } finally {
      vi.useRealTimers();
    }
  });

  it('bounds a hung referral claim and attribution request by one shared wait', async () => {
    vi.useFakeTimers();
    try {
      hasOrganizationBillingMock.mockReturnValue(true);
      isSelfHostedMock.mockReturnValue(false);
      searchParamsState.value = new URLSearchParams(
        'ref=frtesttestaa&credits=1000',
      );
      localStorage.setItem(
        ONBOARDING_STORAGE_KEYS.signupAttribution,
        'utm_source=producthunt',
      );
      claimReferralMock.mockReturnValue(new Promise(() => undefined));
      recordSignupAttributionMock.mockReturnValue(new Promise(() => undefined));

      render(<PostSignupPage />);

      await act(async () => {
        // Sequential waits would take 4s; the shared deadline ends at 2s.
        await vi.advanceTimersByTimeAsync(2_100);
      });

      expect(createCheckoutSessionMock).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a post-signup plan for the payment step instead of opening checkout', async () => {
    hasOrganizationBillingMock.mockReturnValue(true);
    isSelfHostedMock.mockReturnValue(false);
    searchParamsState.value = new URLSearchParams('plan=price_123');

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(locationState.href).toBe('/onboarding/brand');
    });
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEYS.selectedPlan)).toBe(
      'price_123',
    );
    expect(createCheckoutSessionMock).not.toHaveBeenCalled();
  });

  it('drops malformed credit handoff values and continues normal onboarding routing', async () => {
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.selectedCredits, '500abc');

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(locationState.href).toBe('/onboarding/brand');
    });

    expect(
      localStorage.getItem(ONBOARDING_STORAGE_KEYS.selectedCredits),
    ).toBeNull();
    expect(createCheckoutSessionMock).not.toHaveBeenCalled();
  });

  it('starts an EE credits checkout from a desktop post-signup credits query', async () => {
    hasOrganizationBillingMock.mockReturnValue(true);
    isSelfHostedMock.mockReturnValue(false);
    searchParamsState.value = new URLSearchParams(
      'credits=1000&source=desktop',
    );
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.selectedPlan, 'price_stale');

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(createCheckoutSessionMock).toHaveBeenCalledWith({
        cancelUrl: 'http://localhost/onboarding/providers',
        quantity: 1000,
        stripePriceId: 'price_payg',
        successUrl:
          'http://localhost/onboarding/brand?checkout=completed&checkoutKind=credits',
      });
    });
    expect(captureAnalyticsEventMock).toHaveBeenCalledWith('signup_completed', {
      handoffSource: 'post_signup',
      hasCloudHandoff: false,
      hasCreditsIntent: true,
      hasPlanIntent: false,
    });
    expect(captureAnalyticsEventMock).toHaveBeenCalledWith('checkout_started', {
      checkoutKind: 'credits',
      handoffSource: 'post_signup',
    });
    expect(locationState.href).toBe('https://checkout.stripe.test/session');
    expect(
      localStorage.getItem(ONBOARDING_STORAGE_KEYS.selectedCredits),
    ).toBeNull();
    expect(
      localStorage.getItem(ONBOARDING_STORAGE_KEYS.selectedPlan),
    ).toBeNull();
  });

  it('starts a managed cloud credits checkout for self-hosted credit handoff', async () => {
    hasOrganizationBillingMock.mockReturnValue(false);
    isSelfHostedMock.mockReturnValue(true);
    searchParamsState.value = new URLSearchParams('credits=1000');

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(managedCreateCheckoutSessionMock).toHaveBeenCalledWith(
        {
          cancelUrl: 'http://localhost/onboarding/providers',
          email: 'local@example.com',
          firstName: 'Local',
          lastName: 'User',
          quantity: 1000,
          successUrl:
            'http://localhost/managed-credits/success?session_id={CHECKOUT_SESSION_ID}&checkout=completed&checkoutKind=managed_credits',
        },
        expect.any(AbortSignal),
      );
    });
    expect(captureAnalyticsEventMock).toHaveBeenCalledWith('checkout_started', {
      checkoutKind: 'managed_credits',
      handoffSource: 'post_signup',
    });
    expect(createCheckoutSessionMock).not.toHaveBeenCalled();
    expect(locationState.href).toBe(
      'https://checkout.stripe.test/managed-session',
    );
  });

  it('routes new SaaS signups directly to the conversation', async () => {
    isSaaSMock.mockReturnValue(true);
    isSelfHostedMock.mockReturnValue(false);
    getMyOrganizationsMock.mockResolvedValue([
      {
        brand: null,
        id: 'org-1',
        isActive: true,
        isOwner: true,
        label: 'Acme',
        slug: 'acme',
      },
    ]);

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(locationState.href).toBe('/onboarding/brand');
    });
    expect(createCheckoutSessionMock).not.toHaveBeenCalled();
  });

  it('tells the owner a claimed handle was not applied when the organization has several brands', async () => {
    searchParamsState.value = new URLSearchParams('handle=acme-studio');
    currentUserState.currentUser = {
      ...currentUserState.currentUser,
      isOnboardingCompleted: false,
    } as typeof currentUserState.currentUser;
    findOrganizationBrandsMock.mockResolvedValue([
      { id: 'brand-1', slug: 'first-brand' },
      { id: 'brand-2', slug: 'second-brand' },
    ]);

    render(
      <NextIntlClientProvider locale="en" messages={{ common: commonMessages }}>
        <PostSignupPage />
      </NextIntlClientProvider>,
    );

    expect(
      await screen.findByText('@acme-studio was not applied'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/choose which brand takes @acme-studio in Settings/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Handle claimed/i)).not.toBeInTheDocument();
    expect(patchBrandMock).not.toHaveBeenCalled();
    expect(locationState.href).toBe('http://localhost/onboarding/post-signup');

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => {
      expect(locationState.href).toBe('/onboarding/brand');
    });
    expect(patchBrandMock).not.toHaveBeenCalled();
    expect(
      localStorage.getItem(ONBOARDING_STORAGE_KEYS.claimHandle),
    ).toBeNull();
  });

  it('applies a claimed handle to a single brand and routes on without a notice', async () => {
    searchParamsState.value = new URLSearchParams('handle=acme-studio');
    currentUserState.currentUser = {
      ...currentUserState.currentUser,
      isOnboardingCompleted: false,
    } as typeof currentUserState.currentUser;

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(locationState.href).toBe('/onboarding/brand');
    });
    expect(patchBrandMock).toHaveBeenCalledWith('brand-1', {
      slug: 'acme-studio',
    });
    expect(screen.queryByText(/was not applied/)).not.toBeInTheDocument();
  });

  it('retries account type once and clears the browser hint after success', async () => {
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.accountType, 'EXPERT');
    updateAccountTypeMock
      .mockRejectedValueOnce(new Error('Temporary failure'))
      .mockResolvedValueOnce(undefined);
    render(<PostSignupPage />);
    await waitFor(() => expect(updateAccountTypeMock).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(window.location.href).toContain('/onboarding/brand'),
    );
    expect(
      localStorage.getItem(ONBOARDING_STORAGE_KEYS.accountType),
    ).toBeNull();
  });

  it('continues to onboarding after two account-type failures and retains the hint', async () => {
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.accountType, 'EXPERT');
    updateAccountTypeMock.mockRejectedValue(new Error('Unavailable'));
    render(<PostSignupPage />);
    await waitFor(() =>
      expect(window.location.href).toContain('/onboarding/brand'),
    );
    expect(updateAccountTypeMock).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEYS.accountType)).toBe(
      'EXPERT',
    );
  });

  it('persists an Expert signup intent before starting onboarding', async () => {
    searchParamsState.value = new URLSearchParams('accountType=EXPERT');
    render(<PostSignupPage />);
    await waitFor(() => expect(locationState.href).toBe('/onboarding/brand'));
    expect(updateAccountTypeMock).toHaveBeenCalledWith('org-1', 'EXPERT');
    expect(updateAccountTypeMock.mock.invocationCallOrder[0]).toBeGreaterThan(
      getMyOrganizationsMock.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('still lands on the onboarding page when no SaaS org can be resolved', async () => {
    isSaaSMock.mockReturnValue(true);
    isSelfHostedMock.mockReturnValue(false);
    getMyOrganizationsMock.mockResolvedValue([]);

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(locationState.href).toBe('/onboarding/brand');
    });
  });

  it('sends a SaaS plan signup to the brand step and keeps the plan', async () => {
    isSaaSMock.mockReturnValue(true);
    hasOrganizationBillingMock.mockReturnValue(true);
    isSelfHostedMock.mockReturnValue(false);
    getMyOrganizationsMock.mockResolvedValue([
      {
        brand: null,
        id: 'org-1',
        isActive: true,
        isOwner: true,
        label: 'Acme',
        slug: 'acme',
      },
    ]);
    searchParamsState.value = new URLSearchParams('plan=price_123');

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(locationState.href).toBe('/onboarding/brand');
    });
    expect(createCheckoutSessionMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEYS.selectedPlan)).toBe(
      'price_123',
    );
    // genfeedai/genfeed.ai#4969: a real paid plan handoff must still count
    // as plan intent — the payg fix must not also silence genuine intent.
    expect(captureAnalyticsEventMock).toHaveBeenCalledWith('signup_completed', {
      handoffSource: 'post_signup',
      hasCloudHandoff: false,
      hasCreditsIntent: false,
      hasPlanIntent: true,
    });
  });

  it('keeps cloud-connected desktop signups on the classic wizard', async () => {
    // Desktop is deferred to #2380, so it keeps the classic wizard even when
    // the install is cloud-connected.
    hasSingleStepOnboardingMock.mockReturnValue(false);
    isSaaSMock.mockReturnValue(false);
    isSelfHostedMock.mockReturnValue(false);
    getMyOrganizationsMock.mockResolvedValue([
      {
        brand: null,
        id: 'org-1',
        isActive: true,
        isOwner: true,
        label: 'Acme',
        slug: 'acme',
      },
    ]);

    render(<PostSignupPage />);

    await waitFor(() => {
      expect(locationState.href).toBe('/onboarding/brand');
    });
    expect(getMyOrganizationsMock).not.toHaveBeenCalled();
  });

  it('finishes routing once when the user and token getter change identity while it is in flight', async () => {
    let releaseToken: (token: string) => void = () => undefined;
    resolveAuthTokenMock.mockReturnValue(
      new Promise<string>((resolve) => {
        releaseToken = resolve;
      }),
    );

    const { rerender } = render(<PostSignupPage />);
    await vi.waitFor(() => {
      expect(resolveAuthTokenMock).toHaveBeenCalledTimes(1);
    });

    currentUserState.currentUser = {
      ...currentUserState.currentUser,
    };
    getTokenState.current = vi.fn(async () => 'next-token');
    rerender(<PostSignupPage />);
    await act(async () => {
      await new Promise((resolve) => setImmediate(resolve));
    });
    expect(locationState.href).toBe('http://localhost/onboarding/post-signup');

    await act(async () => {
      releaseToken('api-token');
    });

    await waitFor(() => {
      expect(locationState.href).toBe('/onboarding/brand');
    });
    expect(resolveAuthTokenMock).toHaveBeenCalledTimes(1);
    expect(getMyOrganizationsMock).toHaveBeenCalledTimes(1);
  });

  it('runs routing once when the user reloads while it is in flight', async () => {
    let releaseToken: (token: string) => void = () => undefined;
    resolveAuthTokenMock.mockReturnValue(
      new Promise<string>((resolve) => {
        releaseToken = resolve;
      }),
    );

    const { rerender } = render(<PostSignupPage />);
    await vi.waitFor(() => {
      expect(resolveAuthTokenMock).toHaveBeenCalledTimes(1);
    });

    currentUserState.isLoading = true;
    rerender(<PostSignupPage />);
    currentUserState.isLoading = false;
    rerender(<PostSignupPage />);
    await act(async () => {
      await new Promise((resolve) => setImmediate(resolve));
    });

    await act(async () => {
      releaseToken('api-token');
    });

    await waitFor(() => {
      expect(locationState.href).toBe('/onboarding/brand');
    });
    expect(resolveAuthTokenMock).toHaveBeenCalledTimes(1);
    expect(getMyOrganizationsMock).toHaveBeenCalledTimes(1);
  });

  it('stops routing when the page unmounts', async () => {
    let releaseToken: (token: string) => void = () => undefined;
    resolveAuthTokenMock.mockReturnValue(
      new Promise<string>((resolve) => {
        releaseToken = resolve;
      }),
    );

    const { unmount } = render(<PostSignupPage />);
    await vi.waitFor(() => {
      expect(resolveAuthTokenMock).toHaveBeenCalledTimes(1);
    });

    unmount();
    await act(async () => {
      releaseToken('api-token');
      await new Promise((resolve) => setImmediate(resolve));
    });

    expect(locationState.href).toBe('http://localhost/onboarding/post-signup');
  });
});
