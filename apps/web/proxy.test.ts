import {
  APP_ROUTE_PREFIXES,
  APP_ROUTES,
  STUDIO_APP_ROUTE_PREFIXES,
} from '@genfeedai/contracts/constants';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const fetchMock = vi.fn();
const originalFetch = globalThis.fetch;

const SESSION_TOKEN = 'test-session-token';
const BEARER_TOKEN = 'test-bearer-token';
const SESSION_COOKIE_NAME = 'better-auth.session_token';

/**
 * Build a signed-in NextRequest-like mock.
 *
 * proxy.ts needs two things for a Better Auth session:
 *  1. `req.cookies.get('better-auth.session_token')` → `{ value: SESSION_TOKEN }`
 *     (used by `getBetterAuthSessionCookie` to set `hasSession=true`)
 *  2. `req.headers.get('cookie')` → the raw cookie header string
 *     (used by `getBetterAuthBearerToken` to call `/v1/auth/token`)
 *
 * Extra cookie overrides (e.g. `gf_ws`) can be provided via `extraCookies`.
 */
function makeSignedInRequest(
  pathname: string,
  opts: {
    extraCookies?: Record<string, string>;
    method?: string;
    nextAction?: string;
    nextUrl?: string;
    referer?: string;
    rsc?: boolean;
    search?: string;
  } = {},
) {
  const cookieMap: Record<string, string> = {
    [SESSION_COOKIE_NAME]: SESSION_TOKEN,
    ...opts.extraCookies,
  };
  const rawCookieHeader = Object.entries(cookieMap)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');

  const search = opts.search ?? '';
  return {
    cookies: {
      get: vi.fn((name: string) => {
        const value = cookieMap[name];
        return value !== undefined ? { value } : undefined;
      }),
    },
    headers: {
      get: vi.fn((name: string) => {
        const normalizedName = name.toLowerCase();
        if (normalizedName === 'cookie') {
          return rawCookieHeader;
        }
        if (normalizedName === 'referer') {
          return opts.referer ?? null;
        }
        if (normalizedName === 'rsc') {
          return opts.rsc ? '1' : null;
        }
        if (normalizedName === 'next-action') {
          return opts.nextAction ?? null;
        }
        if (normalizedName === 'next-url') {
          return opts.nextUrl ?? null;
        }
        return null;
      }),
    },
    method: opts.method ?? 'GET',
    nextUrl: {
      origin: 'http://localhost:3000',
      pathname,
      search,
      // proxy reads callbackUrl via nextUrl.searchParams.get(...)
      searchParams: new URLSearchParams(
        search.startsWith('?') ? search.slice(1) : search,
      ),
    },
    url: `http://localhost:3000${pathname}${search}`,
  } as never;
}

/**
 * Build a signed-out NextRequest-like mock (no session cookie present).
 */
function makeSignedOutRequest(pathname: string, search?: string) {
  const resolvedSearch = search ?? '';
  return {
    cookies: {
      get: vi.fn(() => undefined),
    },
    headers: {
      get: vi.fn(() => null),
    },
    nextUrl: {
      origin: 'http://localhost:3000',
      pathname,
      search: resolvedSearch,
      searchParams: new URLSearchParams(
        resolvedSearch.startsWith('?')
          ? resolvedSearch.slice(1)
          : resolvedSearch,
      ),
    },
    url: `http://localhost:3000${pathname}${resolvedSearch}`,
  } as never;
}

/**
 * Build a Playwright-bypass request: the `__playwright_test` cookie and, when
 * given, the workspace scope the mocked bootstrap serves. No Better Auth
 * session cookie is present.
 */
function makePlaywrightBypassRequest(
  pathname: string,
  opts: { search?: string; workspace?: string } = {},
) {
  const cookieMap: Record<string, string> = { __playwright_test: 'true' };
  if (opts.workspace !== undefined) {
    cookieMap.__playwright_workspace = opts.workspace;
  }
  const rawCookieHeader = Object.entries(cookieMap)
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');
  const search = opts.search ?? '';

  return {
    cookies: {
      get: vi.fn((name: string) => {
        const value = cookieMap[name];
        return value !== undefined ? { value } : undefined;
      }),
    },
    headers: {
      get: vi.fn((name: string) =>
        name.toLowerCase() === 'cookie' ? rawCookieHeader : null,
      ),
    },
    method: 'GET',
    nextUrl: {
      origin: 'http://localhost:3000',
      pathname,
      search,
      searchParams: new URLSearchParams(
        search.startsWith('?') ? search.slice(1) : search,
      ),
    },
    url: `http://localhost:3000${pathname}${search}`,
  } as never;
}

interface DesktopRequestOptions {
  desktopToken?: string;
  desktopVersion?: string | null;
  hasSession: boolean;
  search?: string;
}

function makeDesktopRequest(
  pathname: string,
  {
    desktopToken,
    desktopVersion = '0.1.0',
    hasSession,
    search = '',
  }: DesktopRequestOptions,
) {
  const cookieMap: Record<string, string> = hasSession
    ? { [SESSION_COOKIE_NAME]: SESSION_TOKEN }
    : {};
  const rawCookieHeader = Object.entries(cookieMap)
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');

  return {
    cookies: {
      get: vi.fn((name: string) => {
        const value = cookieMap[name];
        return value !== undefined ? { value } : undefined;
      }),
    },
    headers: {
      get: vi.fn((name: string) => {
        const normalizedName = name.toLowerCase();
        if (normalizedName === 'cookie') {
          return rawCookieHeader || null;
        }
        if (normalizedName === 'x-genfeed-desktop-token') {
          return desktopToken ?? null;
        }
        if (normalizedName === 'x-genfeed-desktop-version') {
          return desktopVersion;
        }
        return null;
      }),
    },
    nextUrl: {
      origin: 'http://localhost:3000',
      pathname,
      search,
      searchParams: new URLSearchParams(
        search.startsWith('?') ? search.slice(1) : search,
      ),
    },
    url: `http://localhost:3000${pathname}${search}`,
  } as never;
}

describe('proxy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_BETTER_AUTH_ENABLED', 'true');
    vi.stubEnv('BETTER_AUTH_SECRET', 'test-better-auth-secret');
    vi.stubEnv('API_URL', undefined);
    vi.stubEnv('NEXT_PUBLIC_API_ENDPOINT', 'http://localhost:3010/v1');
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', undefined);
    vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', undefined);
    vi.stubEnv('GENFEED_DESKTOP_MINIMUM_VERSION', undefined);
    vi.resetModules();
    globalThis.fetch = fetchMock as typeof fetch;

    // Default fetch mock handles all three Better Auth endpoints proxy.ts calls:
    //   1. GET /v1/auth/token  – exchanges the session cookie for a bearer token
    //   2. GET /v1/auth/bootstrap – returns brands + access info
    //   3. GET /v1/organizations?mine=true – fallback org slug resolution
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: { brandId: 'brand_1' },
            brands: [{ id: 'brand_1', slug: 'moonrise-studio' }],
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    '/workflow-previews/fashion-camera-loop.mp4',
    '/workflow-previews/camera-motion-test.mp4',
  ])('has no exception for the removed demo clip %s', async (url) => {
    const { config } = await import('./proxy');
    expect(
      unstable_doesMiddlewareMatch({
        config,
        url: new URL(url, 'https://app.genfeed.ai').href,
      }),
    ).toBe(true);
  });

  it('excludes the runtime config script from the proxy matcher', async () => {
    const { config } = await import('./proxy');

    expect(
      unstable_doesMiddlewareMatch({
        config,
        url: 'https://app.genfeed.ai/runtime-config.js',
      }),
    ).toBe(false);
  });

  it.each([
    ['a full page load', {}, true],
    ['a client navigation', { rsc: '1' }, true],
    [
      'a router prefetch of the route shell',
      { rsc: '1', 'next-router-prefetch': '1' },
      false,
    ],
    [
      'a router segment prefetch',
      {
        rsc: '1',
        'next-router-prefetch': '1',
        'next-router-segment-prefetch': '/_tree',
      },
      false,
    ],
  ])('runs the proxy for %s: %s', async (_label, headers, expected) => {
    const { config } = await import('./proxy');

    expect(
      unstable_doesMiddlewareMatch({
        config,
        headers,
        url: 'https://app.genfeed.ai/acme/brand/publishing/overview',
      }),
    ).toBe(expected);
  });

  // Every path the proxy canonicalizes must still reach it on a prefetch, or
  // the router would cache the page the click should have been redirected
  // away from.
  it.each([
    '/',
    APP_ROUTES.SETTINGS.ROOT,
    APP_ROUTE_PREFIXES.ADS,
    APP_ROUTE_PREFIXES.ANALYTICS,
    APP_ROUTE_PREFIXES.AGENT,
    APP_ROUTE_PREFIXES.LIBRARY,
    `${APP_ROUTE_PREFIXES.LIBRARY}/assets`,
    APP_ROUTE_PREFIXES.AUTOMATION,
    APP_ROUTE_PREFIXES.OVERVIEW,
    APP_ROUTE_PREFIXES.PUBLISHING,
    APP_ROUTE_PREFIXES.DISCOVERY,
    APP_ROUTE_PREFIXES.WORKSPACE,
    ...STUDIO_APP_ROUTE_PREFIXES,
    '/api/stale-brand/library/assets',
  ])(
    'runs the proxy for a prefetch of the redirected path %s',
    async (pathname) => {
      const { config } = await import('./proxy');

      expect(
        unstable_doesMiddlewareMatch({
          config,
          headers: { rsc: '1', 'next-router-prefetch': '1' },
          url: `https://app.genfeed.ai${pathname}`,
        }),
      ).toBe(true);
    },
  );

  it.each([
    '/api/version',
    '/api/consent-region',
    '/v1',
    '/v1/auth/get-session',
    '/v1/health',
  ])(
    'passes the same-origin API proxy route %s through without app auth routing',
    async (pathname) => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(makeSignedOutRequest(pathname));

      expect(response.status).toBe(200);
      expect(response.headers.get('location')).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('repairs an API namespace poisoned workspace URL from canonical access data', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/api/werwer/workspace/inbox'),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio/workspace/inbox',
    );
  });

  // The service worker precaches /~offline at install time. If the proxy
  // redirected it to /login, that redirect would be stored as the offline
  // fallback and a signed-in user with no network would see a login page.
  it.each(['/~offline', '/serwist/sw.js', '/serwist/sw.js.map'])(
    'passes the service worker route %s through without app auth routing',
    async (pathname) => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(makeSignedOutRequest(pathname));

      expect(response.status).toBe(200);
      expect(response.headers.get('location')).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  // Signed-in redirect away from root / public entry points

  it.each(['/login', '/login/password', '/login/magic-link'])(
    'redirects a signed-in user away from %s honoring callbackUrl',
    async (pathname) => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(
        makeSignedInRequest(pathname, {
          search: '?callbackUrl=%2Foauth%2Fcli%3Fport%3D4321',
        }),
      );

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/oauth/cli?port=4321',
      );
    },
  );

  it.each(['/login', '/login/password', '/login/magic-link'])(
    'keeps %s open for an explicit pending permission callback',
    async (path) => {
      const { default: proxy } = await import('./proxy');
      const callbackUrl =
        '/acme/studio/agent/thread-1?permissionRequest=perm_1';
      const response = await proxy(
        makeSignedInRequest(path, {
          search: `?${new URLSearchParams({ callbackUrl })}`,
        }),
      );
      expect(response.headers.get('location')).toBeNull();
      expect(response.status).toBe(200);
    },
  );

  it('redirects a signed-in user on /login without callbackUrl to the brand address, which opens their home app', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/login'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio',
    );
  });

  it('ignores an API callbackUrl when redirecting a signed-in user', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/login', {
        search: '?callbackUrl=%2Fapi%2Fversion',
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio',
    );
  });

  it.each([
    '/api#fragment',
    '/robots.txt',
    '/login',
    '/logout',
    '/sign-up',
    '/?callbackUrl=%2Fonboarding',
  ])('ignores the non-product callbackUrl %s', async (callbackUrl) => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/login', {
        search: `?callbackUrl=${encodeURIComponent(callbackUrl)}`,
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio',
    );
  });

  it('falls back from an unauthorized brand continuation on the fixed root callback', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/', {
        search:
          '?callbackUrl=%2Facme%2Fforeign-brand%2Flibrary%2Fassets%3Ftab%3Ddrafts',
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio',
    );
  });

  it('preserves an authorized scoped continuation on the fixed root callback', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/', {
        search:
          '?callbackUrl=%2Facme%2Fmoonrise-studio%2Flibrary%2Fassets%3Ftab%3Ddrafts',
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio/library/assets?tab=drafts',
    );
  });

  it('preserves the validated root continuation when the session must be restored', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedOutRequest(
        '/',
        '?callbackUrl=%2Facme%2F~%2Fsettings%2Fcredits',
      ),
    );

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('callbackUrl')).toBe(
      '/acme/~/settings/credits',
    );
  });

  it('falls back from a stale org callback after session restore through /login', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/login', {
        search: '?callbackUrl=%2Fdefault%2F%7E%2Fsettings%2Fcredits',
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio',
    );
  });

  it('preserves an authorized brand callback after session restore through /login', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: { brandId: 'brand_1' },
            brands: [
              {
                id: 'brand_1',
                organization: { slug: 'acme' },
                slug: 'moonrise-studio',
              },
              {
                id: 'brand_2',
                organization: { slug: 'acme' },
                slug: 'second-brand',
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/login', {
        search:
          '?callbackUrl=%2Facme%2Fsecond-brand%2Flibrary%2Fassets%3Ftab%3Ddrafts',
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/second-brand/library/assets?tab=drafts',
    );
  });

  it('keeps logout reachable for a signed-in user', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/logout'));

    expect(response.status).not.toBe(307);
    expect(response.headers.get('location')).toBeNull();
  });

  it('redirects a signed-out user on a protected route to /login preserving the destination', async () => {
    // No session cookie → getBetterAuthSessionCookie returns null → the auth
    // gate sends any non-public protected route to /login. Finding #25: the
    // route the user was heading to is preserved as `callbackUrl` so the login
    // flow returns them there after auth instead of stranding them on the
    // seeded workspace.
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedOutRequest('/acme/moonrise-studio/workspace'),
    );

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.origin).toBe('http://localhost:3000');
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('callbackUrl')).toBe(
      '/acme/moonrise-studio/workspace',
    );
  });

  it('preserves the query string of the destination in the login callbackUrl', async () => {
    // The whole original destination — pathname *and* search — round-trips
    // through `callbackUrl` so deep links with query params survive the bounce.
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedOutRequest('/acme/moonrise-studio/library?tab=drafts'),
    );

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('callbackUrl')).toBe(
      '/acme/moonrise-studio/library?tab=drafts',
    );
  });

  it('allows only the exact guest feedback page without a session', async () => {
    const { default: proxy } = await import('./proxy');
    expect(
      (await proxy(makeSignedOutRequest('/draft-feedback'))).status,
    ).not.toBe(307);
    expect(
      (await proxy(makeSignedOutRequest('/draft-feedback-preview'))).status,
    ).toBe(307);
  });

  it('lets signed-out users render the agent-auth claim step', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedOutRequest(
        '/agent-auth/claim',
        `?claim_attempt_token=${'a'.repeat(32)}`,
      ),
    );

    expect(response.status).not.toBe(307);
    expect(response.headers.get('location')).toBeNull();
  });

  it('does not expose similarly prefixed agent-auth routes without a session', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedOutRequest('/agent-auth/claim-preview'),
    );

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get('location') ?? '').pathname).toBe(
      '/login',
    );
  });

  // The lead invite lives on the public site now (/u/:handle/invite/:key);
  // the retired /preview/:token path is an ordinary signed-in route.
  it.each(['/preview', '/previews/abc', `/preview/${'a'.repeat(43)}`])(
    'keeps %s behind sign-in',
    async (pathname) => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(makeSignedOutRequest(pathname));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get('location') ?? '').pathname).toBe(
        '/login',
      );
    },
  );

  it.each(['/forgot-password', '/reset-password'])(
    'lets signed-out users render public reset route %s',
    async (pathname) => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(makeSignedOutRequest(pathname));

      expect(response.status).not.toBe(307);
      expect(response.headers.get('location')).toBeNull();
    },
  );

  it.each([
    ['/acme/~/automation/workflows', '/acme/~/automation/workflows'],
    [
      '/acme/~/automation/workflows/workflow-42',
      '/acme/~/automation/workflows/workflow-42',
    ],
    [
      '/acme/moonrise-studio/automation/workflows',
      '/acme/moonrise-studio/automation/workflows',
    ],
    [
      '/acme/moonrise-studio/automation/workflows/workflow-42',
      '/acme/moonrise-studio/automation/workflows/workflow-42',
    ],
  ])('preserves canonical scoped workflow route %s', async (pathname) => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest(pathname, { search: '?view=runs' }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  it('does not interpret the platform Admin workflow page as tenant scope', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest(APP_ROUTES.ADMIN.AUTOMATION.WORKFLOWS),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  it('does not treat the deleted request-access route as public', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedOutRequest('/request-access'));

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('callbackUrl')).toBe('/request-access');
  });

  it('normalizes a bare API_URL origin before calling versioned auth endpoints', async () => {
    vi.stubEnv('API_URL', 'http://localhost:3010');
    vi.resetModules();

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/workspace'));

    expect(response.status).toBe(307);
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toContain(
      'http://localhost:3010/v1/auth/token',
    );
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toContain(
      'http://localhost:3010/v1/auth/bootstrap',
    );
  });

  it('redirects signed-in root to the active brand, which opens the home app', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio',
    );
  });

  it('preserves root task context on the brand address', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/', {
        search: '?taskSource=workspace&taskId=task-42',
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio?taskSource=workspace&taskId=task-42',
    );
  });

  it('redirects signed-in root to onboarding when a seeded brand exists but onboarding is incomplete', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: { brandId: 'brand_1', isOnboardingCompleted: false },
            brands: [{ id: 'brand_1', slug: 'default' }],
            currentUser: {
              id: 'user_1',
              isOnboardingCompleted: false,
              onboardingStepsCompleted: [],
            },
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/onboarding',
    );
  });

  it('returns a brand-new magic-link account on / to the OAuth consent screen', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: { brandId: 'brand_1', isOnboardingCompleted: false },
            brands: [{ id: 'brand_1', slug: 'default' }],
            currentUser: {
              id: 'user_1',
              isOnboardingCompleted: false,
              onboardingStepsCompleted: [],
            },
          }),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');
    const consent =
      '/oauth/consent?client_id=c1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&state=s1';

    const response = await proxy(
      makeSignedInRequest('/', {
        search: `?callbackUrl=${encodeURIComponent(consent)}`,
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      `http://localhost:3000${consent}`,
    );
  });

  describe('Playwright bypass', () => {
    beforeEach(() => {
      vi.stubEnv('PLAYWRIGHT_TEST', 'true');
    });

    // The default fetch mock resolves a signed-in session to acme/moonrise-studio.
    // Declaring that scope for the bypass must yield the production redirect.
    it.each([
      ['/', ''],
      ['/workspace', ''],
      ['/workspace/tasks', ''],
      ['/publishing/posts', ''],
      ['/publishing/posts', '?view=calendar'],
      ['/analytics', ''],
      ['/settings', ''],
      [APP_ROUTES.SETTINGS.GENERAL, ''],
      ['/api/stale-brand/workspace/inbox', ''],
    ])(
      'canonicalizes %s%s exactly as a signed-in production request',
      async (pathname, search) => {
        const { default: proxy } = await import('./proxy');

        const production = await proxy(
          makeSignedInRequest(pathname, { search }),
        );
        fetchMock.mockClear();
        const bypass = await proxy(
          makePlaywrightBypassRequest(pathname, {
            search,
            workspace: '/acme/moonrise-studio',
          }),
        );

        expect(production.status).toBe(307);
        expect(bypass.status).toBe(production.status);
        expect(bypass.headers.get('location')).toBe(
          production.headers.get('location'),
        );
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it('redirects a bare brand path into the declared mock scope without auth', async () => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(
        makePlaywrightBypassRequest('/publishing/posts', {
          workspace: '/test-org/brand-1',
        }),
      );

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/test-org/brand-1/publishing/posts',
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('redirects a bare path into an org-only declared scope', async () => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(
        makePlaywrightBypassRequest('/workspace/tasks', {
          workspace: '/test-org/~',
        }),
      );

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/test-org/~/workspace/tasks',
      );
    });

    it('serves a scoped path without redirecting', async () => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(
        makePlaywrightBypassRequest('/test-org/brand-1/publishing/posts', {
          workspace: '/test-org/brand-1',
        }),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('location')).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      ['no declared scope', undefined],
      ['an invalid declared scope', '//attacker.example'],
    ])(
      'passes a bare path through with %s, as production does when no scope resolves',
      async (_label, workspace) => {
        const { default: proxy } = await import('./proxy');

        const response = await proxy(
          makePlaywrightBypassRequest('/publishing/posts', { workspace }),
        );

        expect(response.status).toBe(200);
        expect(response.headers.get('location')).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it('keeps the bypass cookie inert outside a Playwright test build', async () => {
      vi.stubEnv('PLAYWRIGHT_TEST', undefined);
      vi.stubEnv('NEXT_PUBLIC_PLAYWRIGHT_TEST', undefined);
      const { default: proxy } = await import('./proxy');

      const response = await proxy(
        makePlaywrightBypassRequest('/publishing/posts', {
          workspace: '/test-org/brand-1',
        }),
      );

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/login?callbackUrl=%2Fpublishing%2Fposts',
      );
    });
  });

  describe('single-page onboarding', () => {
    const mockIncompleteUser = (
      organizations: Array<{ isActive: boolean; slug: string }> = [
        { isActive: true, slug: 'acme' },
      ],
      completedSteps: string[] = [],
    ) =>
      fetchMock.mockImplementation(async (input: string | URL) => {
        const url = String(input);

        if (url.endsWith('/auth/token')) {
          return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
            status: 200,
          });
        }

        if (url.endsWith('/auth/bootstrap')) {
          return new Response(
            JSON.stringify({
              access: { brandId: 'brand_1', isOnboardingCompleted: false },
              brands: [{ id: 'brand_1', slug: 'default' }],
              currentUser: {
                id: 'user_1',
                isOnboardingCompleted: false,
                onboardingStepsCompleted: completedSteps,
              },
            }),
            { status: 200 },
          );
        }

        if (url.endsWith('/organizations?mine=true')) {
          return new Response(JSON.stringify(organizations), { status: 200 });
        }

        return new Response('not found', { status: 404 });
      });

    it('redirects an incomplete SaaS user on a protected route to the onboarding page', async () => {
      vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', 'true');
      mockIncompleteUser();

      const { default: proxy } = await import('./proxy');
      const response = await proxy(makeSignedInRequest('/workspace'));

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/onboarding',
      );
    });

    it('redirects an incomplete Community user on a protected route to the onboarding page', async () => {
      mockIncompleteUser();

      const { default: proxy } = await import('./proxy');
      const response = await proxy(makeSignedInRequest('/workspace'));

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/onboarding',
      );
    });

    it('never sends an incomplete user to a removed agent onboarding route', async () => {
      mockIncompleteUser([], ['brand']);

      const { default: proxy } = await import('./proxy');
      const response = await proxy(makeSignedInRequest('/workspace'));

      expect(response.headers.get('location')).not.toContain('agent');
    });

    it.each(['/onboarding', '/onboarding/brand'])(
      'keeps an incomplete user on %s',
      async (pathname) => {
        mockIncompleteUser();

        const { default: proxy } = await import('./proxy');
        const response = await proxy(makeSignedInRequest(pathname));

        expect(response.headers.get('location')).toBeNull();
      },
    );

    it.each(['/onboarding/providers', '/onboarding/summary'])(
      'preserves the current route when onboarding state cannot be read from %s',
      async (pathname) => {
        fetchMock.mockImplementation(async (input: string | URL) => {
          const url = String(input);
          if (url.endsWith('/auth/token')) {
            return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
              status: 200,
            });
          }
          if (url.endsWith('/auth/bootstrap')) {
            return new Response('error', { status: 500 });
          }
          return new Response('not found', { status: 404 });
        });

        const { default: proxy } = await import('./proxy');
        const response = await proxy(makeSignedInRequest(pathname));

        expect(response.headers.get('location')).toBeNull();
        expect(response.headers.get('x-middleware-next')).toBe('1');
      },
    );

    it('keeps the post-signup handoff reachable for a signed-in Community user', async () => {
      mockIncompleteUser();

      const { default: proxy } = await import('./proxy');
      const response = await proxy(
        makeSignedInRequest('/onboarding/post-signup'),
      );

      expect(response.headers.get('location')).toBeNull();
    });

    it.each(['/onboarding', '/onboarding/brand'])(
      'keeps %s in place when onboarding bootstrap is unavailable',
      async (pathname) => {
        fetchMock.mockImplementation(async (input: string | URL) => {
          if (String(input).endsWith('/auth/token'))
            return new Response(JSON.stringify({ token: BEARER_TOKEN }));
          return new Response('Unavailable', { status: 503 });
        });
        const { default: proxy } = await import('./proxy');
        const response = await proxy(makeSignedInRequest(pathname));
        expect(response.headers.get('location')).toBeNull();
      },
    );

    it('preserves the workflow and campaign through the login continuation', async () => {
      const { default: proxy } = await import('./proxy');
      const path =
        '/onboarding/post-signup?template=fashion-camera-loop&utm_source=vincentshipsit&utm_campaign=fashion-camera-loop';
      const response = await proxy(
        makeSignedOutRequest(
          '/onboarding/post-signup',
          path.slice(path.indexOf('?')),
        ),
      );
      expect(
        new URL(response.headers.get('location') ?? '').searchParams.get(
          'callbackUrl',
        ),
      ).toBe(path);
    });
    // The web onboarding layout renders nothing behind its auth gate, so a
    // signed-out visitor (an onboarding email CTA opened in a fresh browser)
    // must reach login instead of a permanent blank page.
    it.each(['/onboarding', '/onboarding/brand'])(
      'sends a signed-out web visitor on %s to login',
      async (pathname) => {
        mockIncompleteUser();

        const { default: proxy } = await import('./proxy');
        const response = await proxy(makeSignedOutRequest(pathname));
        const location = response.headers.get('location');

        expect(location).not.toBeNull();
        expect(new URL(location ?? '').pathname).toBe('/login');
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it('renders the classic wizard for the desktop client on a self-hosted install', async () => {
      vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', 'true');
      mockIncompleteUser();

      const { default: proxy } = await import('./proxy');
      const response = await proxy(makeSignedInRequest('/onboarding/brand'));

      expect(response.headers.get('location')).toBeNull();
    });

    it('does not route self-hosted desktop users into web onboarding', async () => {
      vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', 'true');
      mockIncompleteUser();

      const { default: proxy } = await import('./proxy');
      const response = await proxy(
        makeSignedInRequest('/acme/default/workspace'),
      );

      expect(response.headers.get('location')).toBeNull();
    });

    it('does not consult a runtime flag before opening SaaS onboarding', async () => {
      vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', 'true');
      mockIncompleteUser();

      const { default: proxy } = await import('./proxy');
      const response = await proxy(makeSignedInRequest('/workspace'));

      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/onboarding',
      );
      expect(fetchMock).not.toHaveBeenCalledWith(
        expect.stringContaining('/platform-flags'),
        expect.anything(),
      );
    });

    it('sends incomplete SaaS users to onboarding while organization provisioning is pending', async () => {
      vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', 'true');
      mockIncompleteUser([]);

      const { default: proxy } = await import('./proxy');
      const response = await proxy(makeSignedInRequest('/settings'));

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/onboarding',
      );
    });

    it('does not route cloud-connected desktop users into web onboarding', async () => {
      vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', 'true');
      vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', 'true');
      mockIncompleteUser();

      const { default: proxy } = await import('./proxy');
      const response = await proxy(
        makeSignedInRequest('/acme/default/workspace'),
      );

      expect(response.headers.get('location')).toBeNull();
    });
  });

  it('redirects completed users with a seeded brand to that brand', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: { brandId: 'brand_1', isOnboardingCompleted: true },
            brands: [{ id: 'brand_1', slug: 'default' }],
            currentUser: {
              id: 'user_1',
              isOnboardingCompleted: true,
              onboardingStepsCompleted: [],
            },
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/default',
    );
  });

  it('redirects signed-in root using the available brand when none is selected', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: {},
            brands: [{ id: 'brand_1', slug: 'moonrise-studio' }],
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio',
    );
  });

  it('refreshes a brandless workspace cookie before redirecting root', async () => {
    vi.stubEnv('COOKIE_SECRET', 'test-secret-at-least-32-chars-long!!');
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: {},
            brands: [{ id: 'brand_1', slug: 'moonrise-studio' }],
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');
    const orgScopedResponse = await proxy(
      makeSignedInRequest('/settings/members'),
    );
    const cookieValue = (orgScopedResponse.headers.get('set-cookie') ?? '')
      .match(/gf_ws=([^;]+)/)
      ?.at(1);

    expect(cookieValue).toBeTruthy();

    const response = await proxy(
      makeSignedInRequest('/', {
        extraCookies: { gf_ws: cookieValue ?? '' },
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio',
    );
  });

  // No brand yet: send signed-in root to the shared brand step instead of
  // holding them on `/` or bouncing them into the providers wizard.
  it('sends signed-in root to onboarding when no workspace slug resolves yet', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            brands: [],
            currentUser: { id: 'user_1' },
          }),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/'));

    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/onboarding',
    );
  });

  it('redirects signed-in root using the active brand when multiple brands exist', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: { brandId: 'brand_1' },
            brands: [
              { id: 'brand_1', slug: 'moonrise-studio' },
              { id: 'brand_2', slug: 'second-brand' },
            ],
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio',
    );
  });

  it('falls through on root when slug resolution fails', async () => {
    // Token exchange succeeds but bootstrap (slug resolution) returns an error.
    // Both resolveCanonicalProtectedPath and shouldRedirectSignedInUserToOnboarding
    // return null/false → falls through to NextResponse.next() (200).
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }
      return new Response('error', { status: 500 });
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/'));

    expect(response.status).toBe(200);
  });

  it('falls through on root when slug resolution fetch rejects', async () => {
    // Token exchange succeeds; bootstrap fetch throws (network error).
    // resolveCanonicalProtectedPath catches the rejection and returns null
    // → shouldRedirectSignedInUserToOnboarding also returns false → fall through.
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }
      throw new TypeError('fetch failed');
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/'));

    expect(response.status).toBe(200);
  });

  describe('API timeouts and transient token failures', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** Runs the retry pause on fake time until the request settles. */
    async function settle<T>(pending: Promise<T>): Promise<T> {
      let isSettled = false;
      const watched = pending.finally(() => {
        isSettled = true;
      });
      while (!isSettled) {
        await vi.advanceTimersByTimeAsync(300);
        await new Promise((resolve) => setImmediate(resolve));
      }
      return watched;
    }

    function callsTo(suffix: string): Array<[string, RequestInit]> {
      return (
        fetchMock.mock.calls as unknown as Array<[string, RequestInit]>
      ).filter(([url]) => String(url).endsWith(suffix));
    }

    it('gives the token, bootstrap and organizations fetches a timeout signal', async () => {
      fetchMock.mockImplementation(async (input: string | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/token')) {
          return new Response(JSON.stringify({ token: BEARER_TOKEN }));
        }
        if (url.endsWith('/auth/bootstrap')) {
          return new Response(JSON.stringify({ access: {}, brands: [] }));
        }
        return new Response(JSON.stringify([{ isActive: true, slug: 'acme' }]));
      });
      const { default: proxy } = await import('./proxy');

      await proxy(makeSignedInRequest('/'));

      for (const suffix of [
        '/auth/token',
        '/auth/bootstrap',
        '/organizations?mine=true',
      ]) {
        const [call] = callsTo(suffix);
        expect(call?.[1].signal).toBeInstanceOf(AbortSignal);
      }
    });

    it.each([
      ['a timeout', () => new DOMException('timed out', 'TimeoutError')],
      ['a network error', () => new TypeError('fetch failed')],
    ])(
      'continues without redirecting to login after %s on the token exchange',
      async (_name, makeError) => {
        fetchMock.mockImplementation(async () => {
          throw makeError();
        });
        const { default: proxy } = await import('./proxy');
        vi.useFakeTimers({ toFake: ['setTimeout'] });

        const pending = proxy(makeSignedInRequest('/workspace'));
        const response = await settle(pending);

        expect(response.headers.get('location')).toBeNull();
        expect(response.headers.get('x-middleware-next')).toBe('1');
      },
    );

    it('continues after a 5xx on the token exchange', async () => {
      fetchMock.mockImplementation(
        async () => new Response(null, { status: 503 }),
      );
      const { default: proxy } = await import('./proxy');
      vi.useFakeTimers({ toFake: ['setTimeout'] });

      const pending = proxy(makeSignedInRequest('/workspace'));
      const response = await settle(pending);

      expect(response.headers.get('location')).toBeNull();
      expect(response.headers.get('x-middleware-next')).toBe('1');
    });

    it.each([401, 403])(
      'still redirects to login when the token exchange answers %i',
      async (status) => {
        fetchMock.mockImplementation(
          async () => new Response(null, { status }),
        );
        const { default: proxy } = await import('./proxy');

        const response = await proxy(makeSignedInRequest('/workspace'));

        expect(response.status).toBe(307);
        expect(new URL(response.headers.get('location') ?? '').pathname).toBe(
          '/login',
        );
      },
    );

    it('asks for the token again on the next request after a transient failure', async () => {
      let isDown = true;
      fetchMock.mockImplementation(async (input: string | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/token')) {
          if (isDown) {
            throw new TypeError('fetch failed');
          }
          return new Response(JSON.stringify({ token: BEARER_TOKEN }));
        }
        if (url.endsWith('/auth/bootstrap')) {
          return new Response(
            JSON.stringify({
              access: { brandId: 'brand_1' },
              brands: [{ id: 'brand_1', slug: 'moonrise-studio' }],
            }),
          );
        }
        return new Response(JSON.stringify([{ isActive: true, slug: 'acme' }]));
      });
      const { default: proxy } = await import('./proxy');
      vi.useFakeTimers({ toFake: ['setTimeout'] });

      const first = proxy(makeSignedInRequest('/'));
      await settle(first);
      isDown = false;
      const second = await proxy(makeSignedInRequest('/'));

      expect(second.status).toBe(307);
      expect(second.headers.get('location')).toContain('/acme/');
    });

    it('treats a bootstrap timeout like its existing error branch', async () => {
      fetchMock.mockImplementation(async (input: string | URL) => {
        if (String(input).endsWith('/auth/token')) {
          return new Response(JSON.stringify({ token: BEARER_TOKEN }));
        }
        throw new DOMException('timed out', 'TimeoutError');
      });
      const { default: proxy } = await import('./proxy');

      const response = await proxy(makeSignedInRequest('/'));

      expect(response.status).toBe(200);
    });

    it('treats an organizations timeout like its existing error branch', async () => {
      fetchMock.mockImplementation(async (input: string | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/token')) {
          return new Response(JSON.stringify({ token: BEARER_TOKEN }));
        }
        if (url.endsWith('/auth/bootstrap')) {
          return new Response(JSON.stringify({ access: {}, brands: [] }));
        }
        throw new DOMException('timed out', 'TimeoutError');
      });
      const { default: proxy } = await import('./proxy');

      const response = await proxy(makeSignedInRequest('/'));

      expect(response.status).toBe(200);
    });
  });

  describe('signed-out first page', () => {
    beforeEach(() => {
      vi.stubEnv('GENFEED_CLOUD', 'true');
    });

    it('keeps a self-hosted root visit on login', async () => {
      vi.stubEnv('GENFEED_CLOUD', undefined);
      const { default: proxy } = await import('./proxy');

      const response = await proxy(makeSignedOutRequest('/'));

      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/login',
      );
    });

    function rejectSession() {
      fetchMock.mockImplementation(
        async () => new Response('unauthorized', { status: 401 }),
      );
    }

    it('opens the signed-out page for a plain root visit', async () => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(makeSignedOutRequest('/'));

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/login/start',
      );
    });

    it('renders the signed-out page without a further redirect', async () => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(makeSignedOutRequest('/login/start'));

      expect(response.status).toBe(200);
      expect(response.headers.get('location')).toBeNull();
    });

    it.each(['?callbackUrl=%2Facme%2F~%2Fsettings', '?error=access_denied'])(
      'keeps sending a root visit with %s to login',
      async (search) => {
        const { default: proxy } = await import('./proxy');

        const response = await proxy(makeSignedOutRequest('/', search));

        expect(response.status).toBe(307);
        expect(new URL(response.headers.get('location') ?? '').pathname).toBe(
          '/login',
        );
      },
    );

    it.each([
      '/settings',
      '/workspace',
      '/library',
      '/acme/moonrise-studio',
      '/acme/~/settings',
      '/admin',
    ])('keeps sending signed-out %s to login', async (pathname) => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(makeSignedOutRequest(pathname));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get('location') ?? '').pathname).toBe(
        '/login',
      );
    });

    it('opens the signed-out page in a desktop app that is not connected', async () => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(
        makeDesktopRequest('/', { hasSession: false }),
      );

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/login/start',
      );
    });

    it('sends a connected desktop app without its browser session to login', async () => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(
        makeDesktopRequest('/', {
          desktopToken: 'gf_valid_desktop_token',
          hasSession: false,
        }),
      );

      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/login',
      );
    });

    it.each([
      '/settings',
      '/workspace',
      '/library',
      '/acme/moonrise-studio',
      '/acme/~/settings',
      '/admin',
      '/onboarding',
    ])('keeps sending signed-out desktop %s to login', async (pathname) => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(
        makeDesktopRequest(pathname, { hasSession: false }),
      );

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get('location') ?? '').pathname).toBe(
        '/login',
      );
    });

    it('sends a signed-in visitor on the signed-out page to their workspace', async () => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(makeSignedInRequest('/login/start'));

      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/acme/moonrise-studio',
      );
    });

    it('ends on a usable page when the session cookie is no longer valid', async () => {
      rejectSession();
      const { default: proxy } = await import('./proxy');

      const root = await proxy(makeSignedInRequest('/'));
      expect(root.headers.get('location')).toBe('http://localhost:3000/login');

      for (const pathname of ['/login', '/login/start']) {
        const page = await proxy(makeSignedInRequest(pathname));
        expect(page.status).toBe(200);
        expect(page.headers.get('location')).toBeNull();
      }
    });
  });

  it('redirects keyless self-hosted protected entrypoints to the seeded workspace', async () => {
    process.env.NEXT_PUBLIC_BETTER_AUTH_ENABLED = 'false';
    delete process.env.BETTER_AUTH_SECRET;

    vi.resetModules();
    const { default: proxy } = await import('./proxy');

    for (const pathname of ['/settings', '/workspace']) {
      const response = await proxy(makeSignedOutRequest(pathname));

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        'http://localhost:3000/default/default/workspace/overview',
      );
    }
  });

  it('redirects signed-in flat protected routes to the canonical org and brand path', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/workspace'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio/workspace/overview',
    );
  });

  it.each([
    [
      '/acme/moonrise-studio/workspace/tasks',
      '/acme/moonrise-studio/workspace/tasks',
    ],
    [
      '/acme/moonrise-studio/workspace/tasks/GEN-42',
      '/acme/moonrise-studio/workspace/tasks/GEN-42',
    ],
  ])('preserves canonical scoped task route %s', async (pathname) => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest(pathname, { search: '?view=kanban' }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  it('scopes the canonical flat tasks route', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/workspace/tasks', { search: '?view=kanban' }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio/workspace/tasks?view=kanban',
    );
  });

  it('redirects signed-in flat protected routes to org views when no brand is selected', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: {},
            brands: [{ id: 'brand_1', slug: 'moonrise-studio' }],
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const postsResponse = await proxy(makeSignedInRequest('/publishing'));

    expect(postsResponse.status).toBe(307);
    expect(postsResponse.headers.get('location')).toBe(
      'http://localhost:3000/acme/~/publishing',
    );

    const workspaceResponse = await proxy(makeSignedInRequest('/workspace'));

    expect(workspaceResponse.status).toBe(307);
    expect(workspaceResponse.headers.get('location')).toBe(
      'http://localhost:3000/acme/~/workspace/overview',
    );
  });

  it('collapses flat automation routes onto the org Automation overview when no brand is selected', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: {},
            brands: [{ id: 'brand_1', slug: 'moonrise-studio' }],
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const rootResponse = await proxy(makeSignedInRequest('/automation'));

    expect(rootResponse.status).toBe(307);
    expect(rootResponse.headers.get('location')).toBe(
      'http://localhost:3000/acme/~/automation',
    );

    const templateResponse = await proxy(
      makeSignedInRequest('/automation/workflows/templates', {
        search: '?template=fashion-camera-loop&utm_source=shop',
      }),
    );
    expect(templateResponse.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio/automation/workflows/templates?template=fashion-camera-loop&utm_source=shop',
    );

    const workflowsResponse = await proxy(
      makeSignedInRequest('/automation/workflows'),
    );

    expect(workflowsResponse.status).toBe(307);
    expect(workflowsResponse.headers.get('location')).toBe(
      'http://localhost:3000/acme/~/automation',
    );
  });

  it('keeps flat discovery routes on their org surface when no brand is selected', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: {},
            brands: [{ id: 'brand_1', slug: 'moonrise-studio' }],
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    // `/~/discovery` mirrors the brand tree in full, so a brandless org keeps the
    // requested surface instead of collapsing onto the org overview.
    const adsResponse = await proxy(makeSignedInRequest('/discovery/ads'));

    expect(adsResponse.status).toBe(307);
    expect(adsResponse.headers.get('location')).toBe(
      'http://localhost:3000/acme/~/discovery/ads',
    );
  });

  it('keeps personal settings canonical when no brand is selected', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: {},
            brands: [{ id: 'brand_1', slug: 'moonrise-studio' }],
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const personalHome = await proxy(makeSignedInRequest('/settings/personal'));
    const notifications = await proxy(
      makeSignedInRequest('/settings/notifications'),
    );

    expect(personalHome.status).toBe(200);
    expect(personalHome.headers.get('location')).toBeNull();
    expect(notifications.status).toBe(200);
    expect(notifications.headers.get('location')).toBeNull();
  });

  it('redirects signed-in bare protected routes to onboarding when no projects exist', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            brands: [],
            currentUser: { id: 'user_1' },
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/workspace'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/onboarding',
    );
  });

  it('redirects bare module routes to onboarding when no projects exist', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            brands: [],
            currentUser: { id: 'user_1' },
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/workspace/overview'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/onboarding',
    );
  });

  it('redirects bare routes to onboarding while onboarding is incomplete', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: { brandId: 'brand_1', isOnboardingCompleted: false },
            brands: [{ id: 'brand_1', slug: 'moonrise-studio' }],
            currentUser: {
              id: 'user_1',
              isOnboardingCompleted: false,
              onboardingStepsCompleted: ['brand'],
            },
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/publishing'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/onboarding',
    );
  });

  it('redirects signed-in flat agent to the canonical brand-scoped agent path', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/agent'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio/agent',
    );
  });

  it('resolves signed-in root from authenticated access instead of a stale scoped referrer', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/', {
        referer: 'http://localhost:3000/default/default/agent',
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio',
    );
  });

  it('recovers signed-in root from a stale workspace cache and signed cookie', async () => {
    vi.stubEnv('COOKIE_SECRET', 'test-secret-at-least-32-chars-long!!');
    vi.resetModules();
    const { default: proxy } = await import('./proxy');

    const staleResponse = await proxy(
      makeSignedInRequest('/default/default/agent'),
    );
    const staleCookie = (staleResponse.headers.get('set-cookie') ?? '')
      .match(/gf_ws=([^;]+)/)
      ?.at(1);
    expect(staleCookie).toBeTruthy();

    fetchMock.mockClear();
    const recoveredResponse = await proxy(
      makeSignedInRequest('/', {
        extraCookies: { gf_ws: staleCookie ?? '' },
      }),
    );

    expect(recoveredResponse.status).toBe(307);
    expect(recoveredResponse.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio',
    );
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).endsWith('/organizations?mine=true'),
      ),
    ).toBe(true);
  });

  it('brand-scopes /library/assets from the referer without leaving the page', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/library/assets', {
        referer: 'http://localhost:3000/demo/FUDNEWS/library/assets?type=image',
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/demo/FUDNEWS/library/assets',
    );
  });

  it('writes the URL brand into gf_ws so a later unscoped hop stays on FUD News', async () => {
    vi.stubEnv('COOKIE_SECRET', 'test-secret-at-least-32-chars-long!!');
    const { default: proxy } = await import('./proxy');

    const scopedResponse = await proxy(
      makeSignedInRequest('/demo/FUDNEWS/library/assets?type=image'),
    );

    expect(scopedResponse.headers.get('location')).toBeNull();
    const cookieValue = (scopedResponse.headers.get('set-cookie') ?? '')
      .match(/gf_ws=([^;]+)/)
      ?.at(1);
    expect(cookieValue).toBeTruthy();

    const unscopedResponse = await proxy(
      makeSignedInRequest('/library/assets', {
        extraCookies: { gf_ws: cookieValue ?? '' },
      }),
    );

    expect(unscopedResponse.status).toBe(307);
    expect(unscopedResponse.headers.get('location')).toBe(
      'http://localhost:3000/demo/FUDNEWS/library/assets',
    );
  });

  it('skips network auth bootstrap for a scoped RSC transition from the mounted app shell', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/acme/moonrise-studio/agent/next-thread', {
        referer: 'http://localhost:3000/acme/moonrise-studio/agent/thread-1',
        rsc: true,
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses the scoped next-url header when the RSC fetch omits its referer', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/acme/moonrise-studio/agent/next-thread', {
        nextUrl: '/acme/moonrise-studio/agent/thread-1',
        rsc: true,
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['a document load', {}],
    ['a document load with an incomplete onboarding session', {}],
    ['an RSC fetch with no mounted shell', { rsc: true }],
    [
      'an RSC fetch naming an absolute next-url',
      {
        nextUrl: 'https://attacker.example/acme/moonrise-studio/agent/thread-1',
        rsc: true,
      },
    ],
  ])(
    'sends no API request before the scoped page for %s',
    async (_name, opts) => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(
        makeSignedInRequest('/acme/moonrise-studio/agent/next-thread', opts),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('location')).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('does not read onboarding state for a scoped document load', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }));
      }
      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: { brandId: 'brand_1', isOnboardingCompleted: false },
            brands: [{ id: 'brand_1', slug: 'moonrise-studio' }],
            currentUser: { id: 'user_1', isOnboardingCompleted: false },
          }),
        );
      }
      return new Response('not found', { status: 404 });
    });
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/acme/moonrise-studio/publishing'),
    );

    // The browser's OnboardingGuard owns this redirect now.
    expect(response.headers.get('location')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe('session tag', () => {
    const TAG_COOKIE = 'genfeed_session_tag';

    async function tagOf(sessionValue: string): Promise<string> {
      const { computeSessionTag } = await import('@/lib/auth/session-tag');
      return computeSessionTag(sessionValue);
    }

    it('sets a readable fingerprint of the session on a document load, never the token', async () => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(
        makeSignedInRequest('/acme/moonrise-studio/overview'),
      );

      const cookie = response.cookies.get(TAG_COOKIE);
      expect(cookie?.value).toBe(await tagOf(SESSION_TOKEN));
      expect(cookie?.value).toMatch(/^[0-9a-f]{16}$/);
      expect(cookie?.value).not.toContain(SESSION_TOKEN);
      expect(response.headers.get('set-cookie')).not.toContain('HttpOnly');
    });

    it('does not set it again while it already matches the session', async () => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(
        makeSignedInRequest('/acme/moonrise-studio/overview', {
          extraCookies: { [TAG_COOKIE]: await tagOf(SESSION_TOKEN) },
        }),
      );

      expect(response.cookies.get(TAG_COOKIE)).toBeUndefined();
    });

    it('replaces it when the session is another one', async () => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(
        makeSignedInRequest('/acme/moonrise-studio/overview', {
          extraCookies: { [TAG_COOKIE]: await tagOf('another-session') },
        }),
      );

      expect(response.cookies.get(TAG_COOKIE)?.value).toBe(
        await tagOf(SESSION_TOKEN),
      );
    });

    it('does not tag an API read', async () => {
      const { default: proxy } = await import('./proxy');

      const response = await proxy(makeSignedInRequest('/v1/organizations'));

      expect(response.cookies.get(TAG_COOKIE)).toBeUndefined();
    });
  });

  it('keeps the API round trips for a bare path, which needs the bootstrap to pick a workspace', async () => {
    const { default: proxy } = await import('./proxy');

    await proxy(makeSignedInRequest('/publishing'));

    expect(fetchMock.mock.calls.map(([input]) => String(input))).toContain(
      'http://localhost:3010/v1/auth/bootstrap',
    );
  });

  it('keeps strict auth bootstrap for server actions from a scoped page', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/acme/moonrise-studio/agent/next-thread', {
        method: 'POST',
        nextAction: 'action-id',
        referer: 'http://localhost:3000/acme/moonrise-studio/agent/thread-1',
        rsc: true,
      }),
    );

    expect(response.status).toBe(200);
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toContain(
      'http://localhost:3010/v1/auth/token',
    );
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toContain(
      'http://localhost:3010/v1/auth/bootstrap',
    );
  });

  it('redirects signed-in flat agent to org scope when no brand exists', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: {},
            brands: [],
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/agent'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/~/agent',
    );
  });

  it('redirects signed-in root to the organization address when no brand exists', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: {},
            brands: [],
          }),
          { status: 200 },
        );
      }

      if (url.endsWith('/organizations?mine=true')) {
        return new Response(
          JSON.stringify([{ isActive: true, slug: 'acme' }]),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost:3000/acme');
  });

  it('keeps signed-in personal settings on the canonical personal route', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/settings'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/settings/personal',
    );
  });

  describe.each([
    {
      desktopToken: 'gf_valid_desktop_token',
      hasSession: true,
      label: 'valid desktop key and valid Better Auth cookie',
    },
    {
      desktopToken: 'gf_valid_desktop_token',
      hasSession: false,
      label: 'valid desktop key and no Better Auth cookie',
    },
    {
      desktopToken: undefined,
      hasSession: true,
      label: 'no desktop key and valid Better Auth cookie',
    },
    {
      desktopToken: undefined,
      hasSession: false,
      label: 'no desktop key and no Better Auth cookie',
    },
  ])('desktop credential matrix: $label', ({ desktopToken, hasSession }) => {
    beforeEach(() => {
      vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
      vi.resetModules();
    });

    it('routes a protected entrypoint using the session as authority', async () => {
      const { default: proxy } = await import('./proxy');
      const response = await proxy(
        makeDesktopRequest('/workspace', { desktopToken, hasSession }),
      );

      expect(response.status).toBe(307);
      const location = new URL(response.headers.get('location') ?? '');

      if (hasSession) {
        expect(location.pathname).toBe(
          '/acme/moonrise-studio/workspace/overview',
        );
      } else {
        expect(location.pathname).toBe('/login');
        expect(location.searchParams.get('callbackUrl')).toBe('/workspace');
      }

      const didExchangeSessionCookie = fetchMock.mock.calls.some(([input]) =>
        String(input).endsWith('/auth/token'),
      );
      expect(didExchangeSessionCookie).toBe(hasSession && !desktopToken);
    });

    it('renders or leaves login according to the Better Auth session', async () => {
      const { default: proxy } = await import('./proxy');
      const response = await proxy(
        makeDesktopRequest('/login', { desktopToken, hasSession }),
      );

      if (hasSession) {
        expect(response.status).toBe(307);
        expect(response.headers.get('location')).toBe(
          'http://localhost:3000/acme/moonrise-studio',
        );
      } else {
        expect(response.status).toBe(200);
        expect(response.headers.get('location')).toBeNull();
      }
    });

    it('keeps logout reachable and clears the desktop slug cookie', async () => {
      const { default: proxy } = await import('./proxy');
      const response = await proxy(
        makeDesktopRequest('/logout', { desktopToken, hasSession }),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('location')).toBeNull();
      const setCookieHeader = response.headers.get('set-cookie') ?? '';
      expect(setCookieHeader).toContain('gf_ws');
      expect(setCookieHeader).toMatch(/Max-Age=0|expires=Thu, 01 Jan 1970/i);
    });

    it('routes root using the session as authority', async () => {
      const { default: proxy } = await import('./proxy');
      const response = await proxy(
        makeDesktopRequest('/', { desktopToken, hasSession }),
      );

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        hasSession
          ? 'http://localhost:3000/acme/moonrise-studio'
          : 'http://localhost:3000/login',
      );
    });
  });

  it('recognizes a remote desktop request without a desktop build flag', async () => {
    const { default: proxy } = await import('./proxy');
    const response = await proxy(
      makeDesktopRequest('/workspace', {
        desktopToken: 'gf_valid_desktop_token',
        hasSession: true,
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio/workspace/overview',
    );
  });

  it('requires remote desktop clients to satisfy the configured minimum version', async () => {
    vi.stubEnv('GENFEED_DESKTOP_MINIMUM_VERSION', '0.2.0');
    vi.resetModules();
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeDesktopRequest('/', {
        desktopVersion: '0.1.9',
        hasSession: false,
      }),
    );

    expect(response.status).toBe(426);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-genfeed-desktop-minimum-version')).toBe(
      '0.2.0',
    );
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        code: 'DESKTOP_UPDATE_REQUIRED',
        currentVersion: '0.1.9',
        minimumVersion: '0.2.0',
      }),
    );
  });

  it('rejects malformed desktop versions instead of bypassing the gate', async () => {
    const { default: proxy } = await import('./proxy');
    const response = await proxy(
      makeDesktopRequest('/', {
        desktopVersion: 'not-a-version',
        hasSession: false,
      }),
    );

    expect(response.status).toBe(426);
  });

  it('keeps the shared desktop brand step reachable without a cloud session', async () => {
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
    vi.resetModules();
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeDesktopRequest('/onboarding/brand', { hasSession: false }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  it('redirects signed-out desktop summary onboarding to the desktop login surface', async () => {
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
    vi.resetModules();
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeDesktopRequest('/onboarding/summary', { hasSession: false }),
    );

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('callbackUrl')).toBe(
      '/onboarding/summary',
    );
  });

  it('lets signed-in desktop onboarding render', async () => {
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
    vi.resetModules();
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeDesktopRequest('/onboarding/brand', { hasSession: true }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  it('does not fetch bootstrap to decide onboarding redirects on a signed-in desktop protected path', async () => {
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
    vi.resetModules();
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeDesktopRequest('/acme/~/agent', { hasSession: true }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).endsWith('/auth/bootstrap'),
      ),
    ).toBe(false);
  });

  it('falls back to the Better Auth bearer when the desktop key is stale', async () => {
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', '1');
    fetchMock.mockImplementation(
      async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = init?.headers as Record<string, string> | undefined;

        if (url.endsWith('/auth/token')) {
          return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
            status: 200,
          });
        }

        if (headers?.Authorization === 'Bearer stale_desktop_token') {
          return new Response('unauthorized', { status: 401 });
        }

        if (url.endsWith('/auth/bootstrap')) {
          return new Response(
            JSON.stringify({
              access: { brandId: 'brand_1' },
              brands: [{ id: 'brand_1', slug: 'moonrise-studio' }],
            }),
            { status: 200 },
          );
        }

        if (url.endsWith('/organizations?mine=true')) {
          return new Response(
            JSON.stringify([{ isActive: true, slug: 'acme' }]),
            { status: 200 },
          );
        }

        return new Response('not found', { status: 404 });
      },
    );
    vi.resetModules();
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeDesktopRequest('/', {
        desktopToken: 'stale_desktop_token',
        hasSession: true,
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio',
    );
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).endsWith('/auth/token'),
      ),
    ).toBe(true);
  });

  it('does not preserve legacy org settings detail routes as a compatibility layer', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/settings/organization/members'),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/~/settings/organization/members',
    );
  });

  it('does not preserve legacy brand settings detail routes as a compatibility layer', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/settings/brands/moonrise-studio/voice'),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/~/settings/brands/moonrise-studio/voice',
    );
  });

  it('opens the Settings modal over the active brand conversation from a flat link', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/agent', { search: '?settings=brand%2Faccounts' }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio/agent?settings=brand%2Faccounts',
    );
  });

  it('does not keep a /connectors route', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/connectors/api-keys'));

    expect(response.headers.get('location') ?? '').not.toContain('/connectors');
  });

  it('routes flat brand-only settings to the active brand instead of the org scope', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/settings/brand-kit'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio/settings/brand-kit',
    );
  });

  it('uses the bootstrap organization slug without fetching organizations', async () => {
    fetchMock.mockImplementation(async (input: string | URL) => {
      const url = String(input);

      if (url.endsWith('/auth/token')) {
        return new Response(JSON.stringify({ token: BEARER_TOKEN }), {
          status: 200,
        });
      }

      if (url.endsWith('/auth/bootstrap')) {
        return new Response(
          JSON.stringify({
            access: { brandId: 'brand_1' },
            brands: [
              {
                id: 'brand_1',
                organization: { slug: 'acme' },
                slug: 'moonrise-studio',
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/workspace'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio/workspace/overview',
    );
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).endsWith('/organizations?mine=true'),
      ),
    ).toBe(false);
  });

  it('redirects signed-out protected routes to login instead of invoking legacy auth provider dev handshake', async () => {
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedOutRequest('/settings/organization/members'),
    );

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('callbackUrl')).toBe(
      '/settings/organization/members',
    );
  });

  it('falls through on signed-in public routes when canonical slug resolution fails', async () => {
    fetchMock.mockImplementation(async () => {
      return new Response('error', { status: 500 });
    });

    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/login'));

    expect(response.status).toBe(200);
  });

  it('redirects the keyless self-hosted root to the seeded brand', async () => {
    vi.stubEnv('NEXT_PUBLIC_BETTER_AUTH_ENABLED', 'false');
    vi.stubEnv('BETTER_AUTH_SECRET', undefined);

    vi.resetModules();
    const { default: proxy } = await import('./proxy');
    const response = await proxy(makeSignedOutRequest('/'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'http://localhost:3000/default/default',
    );
  });

  it('skips API call when valid slug cookie is present', async () => {
    process.env.COOKIE_SECRET = 'test-secret-at-least-32-chars-long!!';

    vi.resetModules();
    const { default: proxy } = await import('./proxy');

    const firstResponse = await proxy(makeSignedInRequest('/workspace'));

    expect(firstResponse.status).toBe(307);
    expect(firstResponse.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio/workspace/overview',
    );

    const setCookieHeader = firstResponse.headers.get('set-cookie') ?? '';
    const cookieMatch = setCookieHeader.match(/gf_ws=([^;]+)/);
    expect(cookieMatch).toBeTruthy();
    const cookieValue = cookieMatch?.[1];

    fetchMock.mockClear();

    const secondResponse = await proxy(
      makeSignedInRequest('/publishing', {
        extraCookies: { gf_ws: cookieValue ?? '' },
      }),
    );

    expect(secondResponse.status).toBe(307);
    expect(secondResponse.headers.get('location')).toBe(
      'http://localhost:3000/acme/moonrise-studio/publishing',
    );
    // The slug cookie caches org/brand slugs, but bootstrap is still required
    // so the onboarding gate can inspect completed steps before routing.
    // The expensive org resolution fetch must stay skipped.
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).endsWith('/auth/bootstrap'),
      ),
    ).toBe(true);
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).endsWith('/organizations?mine=true'),
      ),
    ).toBe(false);

    delete process.env.COOKIE_SECRET;
  });

  it('falls back to API when cookie is expired or tampered', async () => {
    process.env.COOKIE_SECRET = 'test-secret-at-least-32-chars-long!!';

    vi.resetModules();
    const { default: proxy } = await import('./proxy');

    const response = await proxy(
      makeSignedInRequest('/workspace', {
        extraCookies: { gf_ws: 'tampered.cookie' },
      }),
    );

    expect(response.status).toBe(307);
    expect(fetchMock).toHaveBeenCalled();

    delete process.env.COOKIE_SECRET;
  });

  it('reads the bootstrap once per protected request', async () => {
    vi.resetModules();
    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedInRequest('/workspace'));

    expect(response.status).toBe(307);
    // The onboarding gate and workspace-slug resolution both need the same
    // payload. A visitor with no slug cookie waits on that round trip before
    // the redirect is issued, so it happens once, not once per consumer.
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        String(input).endsWith('/auth/bootstrap'),
      ),
    ).toHaveLength(1);
  });

  it('deletes slug cookie on logout', async () => {
    vi.resetModules();
    const { default: proxy } = await import('./proxy');

    const response = await proxy(makeSignedOutRequest('/logout'));

    const setCookieHeader = response.headers.get('set-cookie') ?? '';
    expect(setCookieHeader).toContain('gf_ws');
    expect(setCookieHeader).toMatch(/Max-Age=0|expires=Thu, 01 Jan 1970/i);
  });
});
