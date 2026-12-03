import type { BrowserContext, Page, Request, Route } from '@playwright/test';
import {
  generateMockOrganization,
  generateMockUser,
  registerProtectedAppHostFallbacks,
  setupApiMocks,
} from '../utils/api-interceptor';
import { E2E_BRAND_BASE } from '../utils/app-chrome';
import { setupStrictNetworkGuard } from '../utils/network-guard';
import {
  mockWorkflowCrud,
  mockWorkflowExecutions,
  mockWorkflowTemplates,
} from './api-mocks.fixture';
// Coverage-instrumented base: under E2E_COVERAGE=1 every spec that imports
// `test` from the fixtures is automatically wrapped in V8 coverage collection.
import { test as base } from './coverage.fixture';

/**
 * Authentication Fixtures for Playwright E2E Tests
 *
 * Provides pre-authenticated page contexts for testing protected routes.
 *
 * HOW AUTHENTICATION BYPASS WORKS
 * ─────────────────────────────────────────────────────────────────────────────
 * 1. Server-side  — proxy.ts detects `__playwright_test` cookie and skips all
 *    Better Auth middleware, preventing redirect to /login for protected routes.
 *
 * 2. Client-side  — We inject a fabricated Better Auth state into the page so
 *    the app-level auth helpers see an active session. With `isSuperAdmin: true`
 *    in publicMetadata the OnboardingGuard passes without checking subscription
 *    / onboarding completion.
 *
 * 3. Backend API  — setupApiMocks intercepts all API calls to both the prod
 *    host (api.genfeed.ai) and the local dev host (genfeed.localhost:3010).
 *
 * Route ordering note: Playwright checks routes in REVERSE registration order
 * (last-registered = highest priority). setupApiMocks() registers production-
 * host fallbacks first, then specific resource handlers. setupBetterAuthMocks()
 * must run AFTER that so `/v1/auth/get-session` and `/v1/auth/token` beat both
 * the fallback and any resource glob.
 *
 * @module auth.fixture
 */

interface AuthFixtureOptions {
  /** First-visit tests install response holds before navigating to the app. */
  navigateOnSetup: boolean;
  /** Org role the signed-in user carries; `test.use({ memberRole: 'admin' })` for manager-only UI. */
  memberRole: NonNullable<MockUserOptions['role']>;
}

interface AuthFixtures {
  authenticatedPage: Page;
  adminPage: Page;
  automationPage: Page;
  unauthenticatedPage: Page;
  authenticatedContext: BrowserContext;
}

interface MockUserOptions {
  userId?: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  /** Overrides the session avatar URL; '' renders the initials fallback. */
  imageUrl?: string;
  role?: 'admin' | 'member' | 'viewer';
  organizationId?: string;
  organizationName?: string;
}

const MOCK_SESSION = {
  expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  organizationId: 'mock-org-id-e2e-test',
  sessionId: 'mock-session-id-e2e-test',
  userId: 'mock-user-id-e2e-test',
};

const MOCK_ADMIN_SESSION = {
  ...MOCK_SESSION,
  role: 'admin',
  sessionId: 'mock-admin-session-id-e2e-test',
  userId: 'mock-admin-user-id-e2e-test',
};

const APP_AUTH_BOOTSTRAP_PATH = '/workspace';
const ADMIN_AUTH_BOOTSTRAP_PATH = '/admin/overview';
const AUTOMATION_AUTH_BOOTSTRAP_PATH = '/test-org/brand-1/automation/workflows';

/**
 * Set cookies that signal the E2E bypass to both middleware and tests.
 * __playwright_test       → detected by proxy.ts to skip Better Auth middleware
 * __playwright_workspace  → the scope the mocked bootstrap serves; proxy.ts
 *                           canonicalizes bare paths onto it as production does
 * __session               → identifies the mock session (admin vs user)
 * __client_uat            → Better Auth client update timestamp
 */
async function setupAuthCookies(
  context: BrowserContext,
  session: typeof MOCK_SESSION = MOCK_SESSION,
): Promise<void> {
  const appBaseURL = process.env.APP_BASE_URL || process.env.BASE_URL;
  const cookieDomains = [
    ...new Set([
      '127.0.0.1',
      'localhost',
      ...(appBaseURL ? [new URL(appBaseURL).hostname] : []),
    ]),
  ];

  await context.addCookies(
    cookieDomains.flatMap((domain) => [
      {
        domain,
        httpOnly: false,
        name: '__playwright_test',
        path: '/',
        sameSite: 'Lax' as const,
        secure: false,
        value: 'true',
      },
      {
        domain,
        httpOnly: false,
        name: '__playwright_workspace',
        path: '/',
        sameSite: 'Lax' as const,
        secure: false,
        value: E2E_BRAND_BASE,
      },
      {
        domain,
        httpOnly: true,
        name: '__session',
        path: '/',
        sameSite: 'Lax' as const,
        secure: false,
        value: session.sessionId,
      },
      {
        domain,
        httpOnly: false,
        name: '__client_uat',
        path: '/',
        sameSite: 'Lax' as const,
        secure: false,
        value: Math.floor(Date.now() / 1000).toString(),
      },
      {
        domain,
        httpOnly: true,
        name: '__better_auth_db_jwt',
        path: '/',
        sameSite: 'Lax' as const,
        secure: false,
        value: `mock-jwt-token-${session.sessionId}`,
      },
    ]),
  );
}

async function injectBetterAuthState(
  page: Page,
  mockUser: ReturnType<typeof generateMockUser>,
  publicMetadata: Record<string, unknown>,
  session: typeof MOCK_SESSION,
): Promise<void> {
  await page.addInitScript(
    ({
      authState,
    }: {
      authState: {
        publicMetadata: Record<string, unknown>;
        session: typeof MOCK_SESSION;
        user: ReturnType<typeof generateMockUser>;
      };
    }) => {
      const {
        publicMetadata: metadata,
        session: sessionData,
        user,
      } = authState;

      const betterAuthState = {
        session_id: sessionData.sessionId,
        sessions: [
          {
            id: sessionData.sessionId,
            lastActiveOrganizationId: sessionData.organizationId,
            status: 'active',
            user: {
              emailAddresses: [{ emailAddress: user.email }],
              firstName: user.firstName,
              id: user.id,
              imageUrl: user.imageUrl,
              lastName: user.lastName,
              organizationMemberships: [
                {
                  organization: {
                    id: sessionData.organizationId,
                    name: 'Test Organization',
                    slug: 'test-org',
                  },
                  role: metadata.role === 'admin' ? 'org:admin' : 'org:member',
                },
              ],
              publicMetadata: metadata,
            },
          },
        ],
        user_id: user.id,
      };

      (window as Record<string, unknown>).__better_auth_client_state =
        betterAuthState;
      Object.defineProperty(window, '__better_auth_is_signed_in', {
        configurable: true,
        value: true,
        writable: false,
      });

      // Opaque-origin setup pages (about:blank) cannot access localStorage.
      // Seed tokens on the next real app navigation instead.
      if (window.location.origin === 'null') return;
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
        JSON.stringify(betterAuthState),
      );
    },
    {
      authState: {
        publicMetadata,
        session,
        user: mockUser,
      },
    },
  );
}

/**
 * Intercept Better Auth's Frontend API calls and return a fabricated active session.
 *
 * MUST be called AFTER setupApiMocks() so these more-specific patterns
 * take priority (Playwright checks routes in reverse registration order).
 *
 * publicMetadata includes isSuperAdmin: true so that OnboardingGuard's
 * hasEntitlement check passes without requiring a real Stripe subscription.
 */
async function setupBetterAuthMocks(
  page: Page,
  options: MockUserOptions = {},
  session = MOCK_SESSION,
): Promise<void> {
  const mockUser = generateMockUser({
    email: options.email ?? 'test@genfeed.ai',
    firstName: options.firstName ?? 'Test',
    id: options.userId ?? session.userId,
    ...(options.imageUrl !== undefined ? { imageUrl: options.imageUrl } : {}),
    lastName: options.lastName ?? 'User',
  });

  const mockOrg = generateMockOrganization({
    id: options.organizationId ?? session.organizationId,
    name: options.organizationName ?? 'Test Organization',
  });

  const publicMetadata = {
    brand: 'brand-1',
    // isSuperAdmin lets OnboardingGuard skip subscription + onboarding checks
    isSuperAdmin: true,
    organization: mockOrg.id,
    role: options.role ?? 'member',
  };

  await injectBetterAuthState(page, mockUser, publicMetadata, session);

  const sessionPayload = {
    session: {
      activeOrganizationId: mockOrg.id,
      expiresAt: session.expiresAt,
      id: session.sessionId,
      userId: mockUser.id,
    },
    user: {
      email: mockUser.email,
      id: mockUser.id,
      image: mockUser.imageUrl,
      name: [mockUser.firstName, mockUser.lastName].filter(Boolean).join(' '),
      publicMetadata,
    },
  };

  // Playwright matches routes in REVERSE registration order (last-registered =
  // highest priority). Register the broad catch-all FIRST so it has the LOWEST
  // priority, then the specific endpoints, so each specific mock wins over the
  // catch-all. Getting this order wrong makes the catch-all shadow the session
  // mock, useSession() resolves signed-out, and protected shells spin forever.

  // Do not catch-all `/v1/auth/**` with `{data: null}`. That body is invalid
  // JSON:API; deserializeCollection throws "expected collection data" and
  // every protected shell that also talks to Better Auth plugin routes
  // (organization, sign-out) collapses. Unknown auth paths fall through to
  // setupApiMocks (empty JSON:API collection / bootstrap). Register host-
  // prefixed patterns last so they beat the production-host fallback.

  const fulfillJson = async (route: Route, body: unknown): Promise<void> => {
    await route.fulfill({
      body: JSON.stringify(body),
      contentType: 'application/json',
      status: 200,
    });
  };

  await page.route('**/v1/auth/jwks**', async (route) => {
    await fulfillJson(route, { keys: [] });
  });
  await page.route('**/api.genfeed.ai/v1/auth/jwks**', async (route) => {
    await fulfillJson(route, { keys: [] });
  });

  await page.route('**/v1/auth/token**', async (route) => {
    await fulfillJson(route, { token: `mock-jwt-${session.sessionId}` });
  });
  await page.route('**/api.genfeed.ai/v1/auth/token**', async (route) => {
    await fulfillJson(route, { token: `mock-jwt-${session.sessionId}` });
  });

  // Highest priority: Better Auth's client fetches GET /v1/auth/get-session
  // (NOT /v1/auth/session).
  await page.route('**/v1/auth/get-session**', async (route) => {
    await fulfillJson(route, sessionPayload);
  });
  await page.route('**/api.genfeed.ai/v1/auth/get-session**', async (route) => {
    await fulfillJson(route, sessionPayload);
  });
}

/**
 * Optional post-auth navigation used by convenience fixtures.
 * Server readiness is handled by Playwright webServer, not by this helper.
 */
async function navigateAfterAuth(page: Page, path: string): Promise<void> {
  const failedRequests: string[] = [];
  const recordFailure = (request: Request): void => {
    failedRequests.push(
      `${request.url()} ${request.failure()?.errorText ?? ''}`,
    );
  };
  page.on('requestfailed', recordFailure);
  try {
    await page.goto(path, {
      timeout: 120_000,
      waitUntil: 'domcontentloaded',
    });

    // /workspace canonicalizes in the client after hydration. Yielding on the
    // initial non-login URL lets that redirect abort the test's next navigation.
    if (path === APP_AUTH_BOOTSTRAP_PATH) {
      await page.waitForURL(`**${E2E_BRAND_BASE}/workspace/overview`, {
        timeout: 30_000,
      });
    }
    await page
      .getByTestId('app-content-shell')
      .waitFor({ state: 'visible', timeout: 30_000 });
  } catch (error) {
    // A bare locator timeout hides where the app actually landed.
    const bodyText = await page
      .locator('body')
      .innerText({ timeout: 2_000 })
      .catch(() => '<body unreadable>');
    throw new Error(
      `Authenticated navigation to ${path} did not show app-content-shell; page is at ${page.url()}: ${bodyText.slice(0, 400)}\nFailed requests: ${failedRequests.slice(0, 10).join(' | ') || 'none'}`,
      { cause: error },
    );
  } finally {
    page.off('requestfailed', recordFailure);
  }
}

// ----------------------------------------------------------------------------
// Extended Test with Auth Fixtures
// ----------------------------------------------------------------------------

export const test = base.extend<AuthFixtures & AuthFixtureOptions>({
  memberRole: ['member', { option: true }],
  navigateOnSetup: [true, { option: true }],
  adminPage: async ({ page, context, navigateOnSetup }, runFixture) => {
    const networkGuard = await setupStrictNetworkGuard(page);
    const adminOptions: MockUserOptions = {
      email: 'admin@genfeed.ai',
      firstName: 'Admin',
      lastName: 'User',
      role: 'admin',
      userId: MOCK_ADMIN_SESSION.userId,
    };

    await setupAuthCookies(context, MOCK_ADMIN_SESSION);
    // API mocks first (lower priority), then Better Auth mocks (higher priority)
    await setupApiMocks(page);
    await setupBetterAuthMocks(page, adminOptions, MOCK_ADMIN_SESSION);
    if (navigateOnSetup)
      await navigateAfterAuth(page, ADMIN_AUTH_BOOTSTRAP_PATH);

    await runFixture(page);
    networkGuard.assertNoBlockedRequests();
  },

  authenticatedContext: async ({ context }, runFixture) => {
    await setupAuthCookies(context);
    await runFixture(context);
  },

  authenticatedPage: async (
    { page, context, memberRole, navigateOnSetup },
    runFixture,
  ) => {
    const networkGuard = await setupStrictNetworkGuard(page);

    await setupAuthCookies(context);
    // API mocks first (lower priority), then Better Auth mocks (higher priority)
    await setupApiMocks(page);
    await setupBetterAuthMocks(page, { role: memberRole }, MOCK_SESSION);
    if (navigateOnSetup) await navigateAfterAuth(page, APP_AUTH_BOOTSTRAP_PATH);

    await runFixture(page);
    networkGuard.assertNoBlockedRequests();
  },

  automationPage: async ({ page, context }, runFixture) => {
    const networkGuard = await setupStrictNetworkGuard(page);

    await setupAuthCookies(context);
    await setupApiMocks(page);
    await setupBetterAuthMocks(page, {}, MOCK_SESSION);
    await mockWorkflowCrud(page, []);
    await mockWorkflowExecutions(page, []);
    await mockWorkflowTemplates(page, []);
    // Workflow mocks register `/workflows**` after setupApiMocks. Re-bind
    // bootstrap/orgs last so they beat both those globs and the network-guard
    // abort of api.genfeed.ai (nightly shard 8, #2982).
    await registerProtectedAppHostFallbacks(page);
    await navigateAfterAuth(page, AUTOMATION_AUTH_BOOTSTRAP_PATH);

    await runFixture(page);
    networkGuard.assertNoBlockedRequests();
  },

  unauthenticatedPage: async ({ page }, runFixture) => {
    const networkGuard = await setupStrictNetworkGuard(page);
    await setupApiMocks(page);

    const unauthenticatedSession = { session: null, user: null };
    const fulfillUnauthenticated = async (route: Route): Promise<void> => {
      await route.fulfill({
        body: JSON.stringify(unauthenticatedSession),
        contentType: 'application/json',
        status: 200,
      });
    };

    await page.route('**/v1/auth/get-session**', fulfillUnauthenticated);
    await page.route(
      '**/api.genfeed.ai/v1/auth/get-session**',
      fulfillUnauthenticated,
    );
    await page.route('**/v1/auth/token**', async (route) => {
      await route.fulfill({
        body: JSON.stringify({ token: null }),
        contentType: 'application/json',
        status: 200,
      });
    });
    await page.route('**/api.genfeed.ai/v1/auth/token**', async (route) => {
      await route.fulfill({
        body: JSON.stringify({ token: null }),
        contentType: 'application/json',
        status: 200,
      });
    });
    await page.route(
      /\/v1\/auth\/bootstrap(?:\/overview)?(?:\?.*)?$/,
      async (route) => {
        await route.fulfill({
          body: JSON.stringify({
            errors: [{ detail: 'Authentication required', status: '401' }],
          }),
          contentType: 'application/json',
          status: 401,
        });
      },
    );

    await runFixture(page);
    networkGuard.assertNoBlockedRequests();
  },
});

export const firstVisitTest = test.extend({ navigateOnSetup: false });

export { expect } from '@playwright/test';

// ----------------------------------------------------------------------------
// Helpers for individual tests
// ----------------------------------------------------------------------------

export async function createAuthenticatedPage(
  page: Page,
  context: BrowserContext,
  options: MockUserOptions = {},
  bootstrapPath = APP_AUTH_BOOTSTRAP_PATH,
): Promise<Page> {
  const session = {
    ...MOCK_SESSION,
    organizationId: options.organizationId ?? MOCK_SESSION.organizationId,
    userId: options.userId ?? MOCK_SESSION.userId,
  };

  await setupAuthCookies(context, session);
  await setupApiMocks(page);
  await setupBetterAuthMocks(page, options, session);
  await navigateAfterAuth(page, bootstrapPath);

  return page;
}

export async function simulateLogout(page: Page): Promise<void> {
  await page.context().clearCookies();
  try {
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
  } catch {
    // Navigation-in-progress; best-effort
  }
}

export async function simulateSessionExpiry(page: Page): Promise<void> {
  const fulfillExpired = async (route: Route): Promise<void> => {
    await route.fulfill({
      body: JSON.stringify({ session: null, user: null }),
      contentType: 'application/json',
      status: 200,
    });
  };

  await page.route('**/v1/auth/get-session**', fulfillExpired);
  await page.route('**/api.genfeed.ai/v1/auth/get-session**', fulfillExpired);
}
