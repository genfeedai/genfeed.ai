import { OrganizationCategory } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { ISetting } from '@genfeedai/contracts/interfaces';
import {
  type BrowserContext,
  test as base,
  type Page,
  type Request,
  type Route,
} from '@playwright/test';
import {
  generateMockApiUser,
  generateMockBrand,
  generateMockFleetCapabilities,
  generateMockOrganization,
  generateMockOrganizationSettings,
  generateMockUser,
  setupApiMocks,
} from '../utils/api-interceptor';
import {
  createExpertPathMockState,
  setupExpertPathApiMocks,
} from '../utils/expert-path-mocks';
import { setupStrictNetworkGuard } from '../utils/network-guard';
import { setupOnboardingBrandGuideMocks } from '../utils/onboarding-brand-guide-mocks';
import { setupOnboardingFirstDraftsMocks } from '../utils/onboarding-first-drafts-mocks';

/**
 * Onboarding Fixtures for Playwright E2E Tests
 *
 * Provides a pre-authenticated page context where the user has NOT completed
 * onboarding. All APIs are mocked — no real backend calls are made.
 *
 * @module onboarding.fixture
 */

interface OnboardingFixtures {
  /**
   * A page with mocked authentication for an onboarding user that starts at
   * `onboardingStepsCompleted: []` and *remembers* every step the app saves.
   * A stateless mock re-served an empty step list after the brand step, so
   * `OnboardingGuard` bounced the agent handoff straight back to
   * `/onboarding/brand` — the shipped app never does that.
   */
  onboardingPage: Page;
  desktopOnboardingPage: Page;
  /**
   * An operator impersonating a member who has not finished onboarding: the
   * session carries `impersonatedBy`, and stopping impersonation is mocked.
   */
  impersonatedOnboardingPage: Page;
  /**
   * Signed up from a personal inbox (gmail.com): no brand domain can be read
   * from the email, so the brand-link prompt starts empty. Work domains prefill
   * the same prompt; both require explicit submission before generating.
   */
  personalEmailOnboardingPage: Page;

  /**
   * An organization that never paid: the bootstrap carries a free-trial end
   * and no subscription. Cloud has no free tier, so it leaves the onboarding
   * on the plan and credits choice at `/onboarding/plans`.
   */
  neverPaidOnboardingPage: Page;

  /**
   * The same page with the bootstrap organization typed `EXPERT`, plus the
   * Expert Path API mocks. The wizard then resolves
   * `brand → positioning → corpus` and hands off to `/onboarding/first-system`.
   */
  expertOnboardingPage: Page;

  /**
   * The same page signed up from a personal-inbox email (gmail.com) instead
   * of the default work-domain address, so `resolveSignupBrandDomain` finds
   * no brand signal and the brand-link prompt starts empty. Work-domain users
   * confirm their prefilled link through the same explicit submission.
   */
}

/** Per-page onboarding progress recorded from the app's own PATCH calls. */
interface OnboardingProgressState {
  completedSteps: string[];
  /** The organization has not paid; opening Checkout pays it, as the webhook would. */
  hasPaid?: boolean;
  isNeverPaid?: boolean;
  isOnboardingCompleted: boolean;
}

interface OnboardingProgressRequestPayload {
  isOnboardingCompleted?: unknown;
  onboardingStepsCompleted?: unknown;
}

const MOCK_SESSION = {
  expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  organizationId: 'mock-org-id-e2e-test',
  sessionId: 'mock-session-id-e2e-onboarding',
  userId: 'mock-user-id-e2e-onboarding',
};

function generateOnboardingMockUser(
  completedSteps: readonly string[] = [],
  email = 'onboarding@genfeed.ai',
) {
  return {
    ...generateMockUser({
      email,
      firstName: 'Test',
      id: MOCK_SESSION.userId,
      lastName: 'User',
    }),
    avatar: null,
    handle: '',
    isOnboardingCompleted: false,
    onboardingStepsCompleted: [...completedSteps],
    onboardingType: null,
  };
}

/**
 * Reads the step list off an onboarding PATCH. The request has no body on
 * some calls, and `postDataJSON()` throws rather than returning null there.
 */
function readCompletedSteps(request: Request): string[] | null {
  let body: unknown;

  try {
    body = request.postDataJSON();
  } catch {
    return null;
  }

  if (!body || typeof body !== 'object') {
    return null;
  }

  const steps = (body as OnboardingProgressRequestPayload)
    .onboardingStepsCompleted;

  if (!Array.isArray(steps)) {
    return null;
  }

  return steps.filter((step): step is string => typeof step === 'string');
}

const MOCK_BRAND_SCRAPE_RESPONSE = {
  brandId: 'mock-brand-id',
  extractedData: {
    companyName: 'Mock Corp',
    description: 'A mock company for testing',
    primaryColor: '#3B82F6',
    scrapedAt: new Date().toISOString(),
    secondaryColor: '#10B981',
    sourceUrl: 'https://example.com',
  },
  knowledgeBaseId: 'mock-kb-id',
  message: 'Brand data extracted successfully',
  success: true,
};

function buildOnboardingBootstrapPayload(
  state: OnboardingProgressState,
  accountType?: string,
  email?: string,
  isNeverPaid = false,
) {
  const organization = generateMockOrganization({
    id: MOCK_SESSION.organizationId,
    name: 'Test Organization',
    slug: 'test-org',
    ...(accountType ? { accountType } : {}),
  });

  return {
    access: {
      brandId: 'brand-1',
      creditsBalance: 500,
      hasEverHadCredits: true,
      isOnboardingCompleted: state.isOnboardingCompleted,
      isSuperAdmin: false,
      organizationId: organization.id,
      isNeverPaid,
      ...(isNeverPaid
        ? {}
        : { subscriptionStatus: 'active', subscriptionTier: 'pro' }),
      userId: MOCK_SESSION.userId,
    },
    brands: [
      {
        ...generateMockBrand(),
        organization,
      },
    ],
    currentUser: generateMockApiUser({
      id: MOCK_SESSION.userId,
      ...(email ? { email } : {}),
      isOnboardingCompleted: state.isOnboardingCompleted,
      onboardingCompletedAt: state.isOnboardingCompleted
        ? '2026-03-10T10:00:00.000Z'
        : null,
      onboardingStepsCompleted: [...state.completedSteps],
      onboardingType: null,
    }),
    fleetCapabilities: generateMockFleetCapabilities(),
    settings: generateMockOrganizationSettings(),
    streak: null,
  };
}

async function setupBetterAuthMocksForOnboarding(
  page: Page,
  email?: string,
  impersonatedBy?: string,
): Promise<void> {
  const mockUser = generateOnboardingMockUser([], email);
  const mockOrg = generateMockOrganization({
    id: MOCK_SESSION.organizationId,
    name: 'Test Organization',
  });

  await page.route('**/v1/auth/get-session**', async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        session: {
          activeOrganizationId: mockOrg.id,
          expiresAt: MOCK_SESSION.expiresAt,
          id: MOCK_SESSION.sessionId,
          ...(impersonatedBy ? { impersonatedBy } : {}),
          userId: mockUser.id,
        },
        user: {
          email: mockUser.email,
          id: mockUser.id,
          image: mockUser.imageUrl,
          name: [mockUser.firstName, mockUser.lastName]
            .filter(Boolean)
            .join(' '),
          publicMetadata: {
            isOnboardingCompleted: false,
            role: 'owner',
          },
        },
      }),
      contentType: 'application/json',
      status: 200,
    });
  });

  await page.route('**/v1/auth/token**', async (route) => {
    await route.fulfill({
      body: JSON.stringify({ token: `mock-jwt-${MOCK_SESSION.sessionId}` }),
      contentType: 'application/json',
      status: 200,
    });
  });
}

async function setupOnboardingApiMocks(
  page: Page,
  state: OnboardingProgressState,
  email?: string,
): Promise<void> {
  // --- Onboarding-specific routes (registered AFTER generic setupApiMocks) ---

  // POST /onboarding/account-type
  await page.route('**/v1/onboarding/account-type', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        body: JSON.stringify({ success: true }),
        contentType: 'application/json',
        status: 200,
      });
      return;
    }
    await route.fulfill({
      body: JSON.stringify({ success: true }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // POST /onboarding/brand-setup
  await page.route('**/v1/onboarding/brand-setup', async (route) => {
    await route.fulfill({
      body: JSON.stringify(MOCK_BRAND_SCRAPE_RESPONSE),
      contentType: 'application/json',
      status: 200,
    });
  });

  // POST /onboarding/complete-funnel
  await page.route('**/v1/onboarding/complete-funnel', async (route) => {
    await route.fulfill({
      body: JSON.stringify({ success: true }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // GET/PATCH /users/*/onboarding
  await page.route('**/v1/users/*/onboarding', async (route) => {
    const method = route.request().method();

    if (method === 'PATCH' || method === 'PUT') {
      const savedSteps = readCompletedSteps(route.request());

      if (savedSteps) {
        state.completedSteps = savedSteps;
      }

      await route.fulfill({
        body: JSON.stringify({
          isOnboardingCompleted: false,
          onboardingStepsCompleted: state.completedSteps,
          onboardingType: null,
          success: true,
        }),
        contentType: 'application/json',
        status: 200,
      });
      return;
    }

    await route.fulfill({
      body: JSON.stringify({
        isOnboardingCompleted: false,
        onboardingStepsCompleted: state.completedSteps,
        onboardingType: null,
      }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // PATCH /users/me
  await page.route('**/v1/users/me', async (route) => {
    const method = route.request().method();
    const mockUser = {
      ...generateOnboardingMockUser(state.completedSteps, email),
      isOnboardingCompleted: state.isOnboardingCompleted,
    };

    if (method === 'PATCH' || method === 'PUT') {
      const body = route.request().postDataJSON() as
        | OnboardingProgressRequestPayload
        | undefined;

      const savedSteps = readCompletedSteps(route.request());
      if (savedSteps) state.completedSteps = savedSteps;
      if (typeof body?.isOnboardingCompleted === 'boolean') {
        state.isOnboardingCompleted = body.isOnboardingCompleted;
      }

      await route.fulfill({
        body: JSON.stringify({
          data: {
            attributes: {
              ...mockUser,
              firstName: 'Updated',
              isOnboardingCompleted: state.isOnboardingCompleted,
            },
            id: mockUser.id,
            type: 'users',
          },
        }),
        contentType: 'application/json',
        status: 200,
      });
      return;
    }

    await route.fulfill({
      body: JSON.stringify({
        data: { type: 'user', id: mockUser.id, attributes: mockUser },
      }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // POST /users/me/avatar (presigned URL)
  await page.route('**/v1/users/me/avatar', async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        publicUrl: 'https://cdn.genfeed.ai/avatars/mock-avatar.jpg',
        uploadUrl: 'https://s3.mock.amazonaws.com/upload?presigned=true',
      }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // POST /users/me/explore
  await page.route('**/v1/users/me/explore', async (route) => {
    await route.fulfill({
      body: JSON.stringify({ success: true }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // UsersRelationshipsController returns a single SettingSerializer resource.
  let userSettings = generateMockApiUser().settings;
  await page.route('**/v1/users/*/settings', async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as {
        data: { attributes: Partial<ISetting> };
      };
      userSettings = { ...userSettings, ...body.data.attributes };
    }
    await route.fulfill({
      body: JSON.stringify({
        data: {
          type: 'setting',
          id: userSettings.id,
          attributes: userSettings,
        },
      }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // POST /services/*/connect (OAuth)
  await page.route('**/v1/services/*/connect', async (route) => {
    await route.fulfill({
      body: JSON.stringify({ url: 'https://mock-oauth.example.com/auth' }),
      contentType: 'application/json',
      status: 200,
    });
  });

  // Opening Checkout for an organization that never paid pays it and sends the
  // browser back to the onboarding, as Stripe and its webhook would.
  const fulfillCheckout = async (route: Route) => {
    if (state.isNeverPaid) state.hasPaid = true;
    await route.fulfill({
      body: JSON.stringify({
        data: {
          type: 'stripe-url',
          id: 'mock-checkout',
          attributes: {
            url: state.isNeverPaid
              ? `${APP_ROUTES.ONBOARDING.BRAND}?checkout=success`
              : '/onboarding/success',
          },
        },
      }),
      contentType: 'application/json',
      status: 200,
    });
  };

  // POST /services/stripe/checkout
  await page.route('**/v1/services/stripe/checkout', fulfillCheckout);

  // POST /stripe/create-checkout-session
  await page.route('**/v1/stripe/create-checkout-session', fulfillCheckout);
}

async function setupAuthCookies(context: BrowserContext): Promise<void> {
  await context.addCookies([
    {
      domain: 'localhost',
      httpOnly: false,
      name: '__playwright_test',
      path: '/',
      sameSite: 'Lax',
      secure: false,
      value: 'true',
    },
    {
      domain: '127.0.0.1',
      httpOnly: false,
      name: '__playwright_test',
      path: '/',
      sameSite: 'Lax',
      secure: false,
      value: 'true',
    },
    {
      domain: 'localhost',
      httpOnly: true,
      name: '__session',
      path: '/',
      sameSite: 'Lax',
      secure: false,
      value: MOCK_SESSION.sessionId,
    },
    {
      domain: 'localhost',
      httpOnly: false,
      name: '__client_uat',
      path: '/',
      sameSite: 'Lax',
      secure: false,
      value: Date.now().toString(),
    },
    {
      domain: 'localhost',
      httpOnly: true,
      name: '__better_auth_db_jwt',
      path: '/',
      sameSite: 'Lax',
      secure: false,
      value: `mock-jwt-token-${MOCK_SESSION.sessionId}`,
    },
  ]);
}

async function injectBetterAuthState(
  page: Page,
  email?: string,
): Promise<void> {
  const mockUser = generateOnboardingMockUser([], email);

  await page.addInitScript(
    (authState: {
      user: ReturnType<typeof generateOnboardingMockUser>;
      session: typeof MOCK_SESSION;
    }) => {
      const { user: userData, session: sessionData } = authState;

      (window as Record<string, unknown>).__better_auth_client_state = {
        session_id: sessionData.sessionId,
        sessions: [
          {
            id: sessionData.sessionId,
            status: 'active',
            user: {
              emailAddresses: [{ emailAddress: userData.email }],
              firstName: userData.firstName,
              id: userData.id,
              imageUrl: userData.imageUrl,
              lastName: userData.lastName,
              publicMetadata: {
                role: 'owner',
                isOnboardingCompleted: false,
              },
            },
          },
        ],
        user_id: userData.id,
      };

      Object.defineProperty(window, '__better_auth_is_signed_in', {
        configurable: true,
        value: true,
        writable: false,
      });
    },
    { session: MOCK_SESSION, user: mockUser },
  );
}

async function setupAuthLocalStorage(page: Page): Promise<void> {
  await page.evaluate((sessionData) => {
    localStorage.setItem(
      '__better_auth_client_jwt',
      `mock-jwt-${sessionData.sessionId}`,
    );
    localStorage.setItem(
      'better-auth-db-jwt',
      `mock-db-jwt-${sessionData.sessionId}`,
    );
    localStorage.setItem(
      '__better_auth_client',
      JSON.stringify({
        last_active_session_id: sessionData.sessionId,
        session_id: sessionData.sessionId,
        sessions: [
          {
            id: sessionData.sessionId,
            status: 'active',
            user_id: sessionData.userId,
          },
        ],
      }),
    );
  }, MOCK_SESSION);
}

// ----------------------------------------------------------------------------
// Extended Test with Onboarding Fixtures
// ----------------------------------------------------------------------------

/**
 * Authenticate the page as an onboarding user and mock every API it touches.
 * `accountType` types the bootstrap organization; `registerExtraMocks` runs
 * last so account-specific handlers win over the generic ones.
 */
async function startOnboardingSession(
  page: Page,
  context: BrowserContext,
  options: {
    accountType?: string;
    baseURL?: string;
    email?: string;
    desktop?: boolean;
    impersonatedBy?: string;
    isNeverPaid?: boolean;
    registerExtraMocks?: (page: Page) => Promise<void>;
  } = {},
): Promise<() => void> {
  const networkGuard = await setupStrictNetworkGuard(page);

  // Per-page, so a test that walks the flow cannot leak completed steps into
  // the next one.
  const progressState: OnboardingProgressState = {
    completedSteps: [],
    hasPaid: false,
    isNeverPaid: options.isNeverPaid ?? false,
    isOnboardingCompleted: false,
  };

  // Set up authentication cookies
  await setupAuthCookies(context);
  const baseUrl = options.baseURL;
  if (baseUrl) {
    const domain = new URL(baseUrl).hostname;
    const cookies = await context.cookies();
    await context.addCookies(
      cookies
        .filter((cookie) => cookie.domain === 'localhost')
        .map((cookie) => ({ ...cookie, domain })),
    );
  }

  // Inject Better Auth auth state BEFORE any page loads
  await injectBetterAuthState(page, options.email);

  // Production carries a non-default account type from the marketing CTA into
  // the brand step through this localStorage hint, which the brand step reads
  // once and clears. Seed it once per tab so a reload cannot re-apply it.
  if (options.accountType) {
    await page.addInitScript((accountType: string) => {
      if (sessionStorage.getItem('e2e_onboarding_account_type_seeded')) return;
      sessionStorage.setItem('e2e_onboarding_account_type_seeded', '1');
      localStorage.setItem('gf_onboarding_account_type', accountType);
    }, options.accountType);
  }

  if (options.desktop) {
    await page.addInitScript(() => {
      let runtimeConfig: Record<string, unknown> = {};
      Object.defineProperty(globalThis, '__GENFEED_RUNTIME_CONFIG__', {
        configurable: true,
        get: () => ({ ...runtimeConfig, clientSurface: 'desktop' }),
        set: (value: Record<string, unknown>) => {
          runtimeConfig = value;
        },
      });
    });
  }

  // Register generic routes first. Playwright checks matching routes in
  // reverse registration order, so the stateful onboarding routes below get
  // first opportunity to handle overlapping /users/** progress requests.
  await setupApiMocks(page, {
    '**/auth/bootstrap**': async (route) => {
      await route.fulfill({
        body: JSON.stringify(
          buildOnboardingBootstrapPayload(
            progressState,
            options.accountType,
            options.email,
            options.isNeverPaid && !progressState.hasPaid,
          ),
        ),
        contentType: 'application/json',
        status: 200,
      });
    },
  });

  // Better Auth session routes must win over generic API mocks.
  await setupBetterAuthMocksForOnboarding(
    page,
    options.email,
    options.impersonatedBy,
  );
  await setupOnboardingApiMocks(page, progressState, options.email);
  await options.registerExtraMocks?.(page);
  await setupOnboardingBrandGuideMocks(page);
  await setupOnboardingFirstDraftsMocks(page);

  // Bootstrap by navigating to onboarding start
  await page.goto(APP_ROUTES.ONBOARDING.BRAND, {
    timeout: 120000,
    waitUntil: 'domcontentloaded',
  });
  await setupAuthLocalStorage(page);

  return () => networkGuard.assertNoBlockedRequests();
}

export const test = base.extend<OnboardingFixtures>({
  desktopOnboardingPage: async ({ page, context, baseURL }, runFixture) => {
    const assertNoBlockedRequests = await startOnboardingSession(
      page,
      context,
      { baseURL, desktop: true },
    );
    await runFixture(page);
    assertNoBlockedRequests();
  },
  impersonatedOnboardingPage: async (
    { page, context, baseURL },
    runFixture,
  ) => {
    const assertNoBlockedRequests = await startOnboardingSession(
      page,
      context,
      {
        baseURL,
        impersonatedBy: 'operator-1',
        registerExtraMocks: async (target) => {
          await target.route('**/v1/auth/admin/stop-impersonating**', (route) =>
            route.fulfill({
              body: JSON.stringify({ session: null, user: null }),
              contentType: 'application/json',
              status: 200,
            }),
          );
        },
      },
    );

    await runFixture(page);
    assertNoBlockedRequests();
  },
  expertOnboardingPage: async ({ page, context, baseURL }, runFixture) => {
    const expertState = createExpertPathMockState();
    const assertNoBlockedRequests = await startOnboardingSession(
      page,
      context,
      {
        accountType: OrganizationCategory.EXPERT,
        baseURL,
        registerExtraMocks: (target) =>
          setupExpertPathApiMocks(target, expertState),
      },
    );

    await runFixture(page);
    assertNoBlockedRequests();
  },

  personalEmailOnboardingPage: async (
    { page, context, baseURL },
    runFixture,
  ) => {
    const assertNoBlockedRequests = await startOnboardingSession(
      page,
      context,
      { baseURL, email: 'founder@gmail.com' },
    );

    await runFixture(page);
    assertNoBlockedRequests();
  },

  neverPaidOnboardingPage: async ({ page, context, baseURL }, runFixture) => {
    const assertNoBlockedRequests = await startOnboardingSession(
      page,
      context,
      { baseURL, isNeverPaid: true },
    );

    await runFixture(page);
    assertNoBlockedRequests();
  },

  onboardingPage: async ({ page, context, baseURL }, runFixture) => {
    const assertNoBlockedRequests = await startOnboardingSession(
      page,
      context,
      { baseURL },
    );

    await runFixture(page);
    assertNoBlockedRequests();
  },
});

export { expect } from '@playwright/test';
