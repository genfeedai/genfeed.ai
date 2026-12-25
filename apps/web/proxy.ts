import { resolveAuthContinuation } from '@genfeedai/auth-client/callback';
import { isBetterAuthEnabled } from '@genfeedai/auth-client/server';
import {
  hasSingleStepOnboarding,
  isDesktopClient,
} from '@genfeedai/config/deployment';
import {
  AGENT_LOCAL_TURN_ID_PATTERN,
  APP_ROUTES,
  createBrandAppRoute,
  hasCompletedBrandOnboardingStep,
  isBrandOnlySettingsPath,
  isConversationPathname,
  isExpertAccountType,
  isPersonalSettingsPath,
  ONBOARDING_STEPS,
  parseScopedAppPath,
  resolveForcedOnboardingHref,
  STUDIO_APP_ROUTE_PREFIXES,
} from '@genfeedai/contracts/constants';
import { DESKTOP_HTTP_HEADERS } from '@genfeedai/contracts/desktop';
import { type NextRequest, NextResponse } from 'next/server';
import {
  computeSessionTag,
  SESSION_TAG_COOKIE_NAME,
} from '@/lib/auth/session-tag';
import {
  getApiNamespacePoisonedProtectedPath,
  getTopLevelSegment,
  isBareProtectedPath,
  isSeededWorkspaceEntrypoint,
  ORG_SCOPED_PREFIXES,
} from '@/lib/navigation/protected-path-scope';
import {
  type BootstrapRead,
  type BootstrapResponse,
  getApiBaseUrl,
  getBetterAuthBearerToken,
  type OrganizationMineResponseItem,
} from '@/lib/navigation/proxy-api';
import { isPlainCloudRootVisit } from '@/lib/navigation/signed-out-root';
import { createSlugCache } from '@/lib/navigation/slug-cache';

const SEMVER_PATTERN =
  /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const PLUS_SIGNS_PATTERN = /\+/g;
const SLASHES_PATTERN = /\//g;
const BASE64_PADDING_PATTERN = /=+$/;
const HYPHENS_PATTERN = /-/g;
const UNDERSCORES_PATTERN = /_/g;

const ONBOARDING_PATH = APP_ROUTES.ONBOARDING.ROOT;
const SEEDED_HOME_PATH = '/default/default';
const SEEDED_WORKSPACE_PATH = createBrandAppRoute(
  'default',
  'default',
  APP_ROUTES.WORKSPACE.OVERVIEW,
);
const DEFAULT_MINIMUM_DESKTOP_VERSION = '0.1.0';

type ParsedVersion = {
  core: readonly [number, number, number];
  isPrerelease: boolean;
};

function parseVersion(value: string): ParsedVersion | null {
  const match = SEMVER_PATTERN.exec(value);
  if (!match) {
    return null;
  }

  const core = match.slice(1, 4).map(Number) as [number, number, number];
  if (core.some((part) => !Number.isSafeInteger(part))) {
    return null;
  }

  return { core, isPrerelease: Boolean(match[4]) };
}

function isVersionAtLeast(current: string, minimum: string): boolean {
  const parsedCurrent = parseVersion(current);
  const parsedMinimum = parseVersion(minimum);
  if (!parsedCurrent || !parsedMinimum) {
    return false;
  }

  for (let index = 0; index < parsedCurrent.core.length; index += 1) {
    const currentPart = parsedCurrent.core[index] ?? 0;
    const minimumPart = parsedMinimum.core[index] ?? 0;
    if (currentPart !== minimumPart) {
      return currentPart > minimumPart;
    }
  }

  return !parsedCurrent.isPrerelease || parsedMinimum.isPrerelease;
}

function getMinimumDesktopVersion(): string {
  const configured = process.env.GENFEED_DESKTOP_MINIMUM_VERSION?.trim();
  return configured && parseVersion(configured)
    ? configured
    : DEFAULT_MINIMUM_DESKTOP_VERSION;
}

function getDesktopVersion(req: NextRequest): string | null {
  return req.headers.get(DESKTOP_HTTP_HEADERS.version);
}

function isDesktopSurfaceRequest(req: NextRequest): boolean {
  return isDesktopClient() || getDesktopVersion(req) !== null;
}

function enforceMinimumDesktopVersion(req: NextRequest): NextResponse | null {
  const desktopVersion = getDesktopVersion(req);
  if (desktopVersion === null) {
    return null;
  }

  const minimumVersion = getMinimumDesktopVersion();
  if (isVersionAtLeast(desktopVersion.trim(), minimumVersion)) {
    return null;
  }

  return NextResponse.json(
    {
      code: 'DESKTOP_UPDATE_REQUIRED',
      currentVersion: desktopVersion.trim() || null,
      minimumVersion,
      message: 'Update Genfeed Desktop to continue.',
    },
    {
      headers: {
        'Cache-Control': 'no-store',
        [DESKTOP_HTTP_HEADERS.minimumVersion]: minimumVersion,
      },
      status: 426,
    },
  );
}

const FLAT_PATH_REDIRECTS = new Map<string, string>([
  [APP_ROUTES.ANALYTICS.ROOT, APP_ROUTES.ANALYTICS.OVERVIEW],
  [APP_ROUTES.ADS.ROOT, APP_ROUTES.ADS.CAMPAIGNS],
  [APP_ROUTES.AUTOMATION.ROOT, APP_ROUTES.AUTOMATION.OVERVIEW],
  [APP_ROUTES.LIBRARY.ROOT, APP_ROUTES.LIBRARY.OVERVIEW],
  [APP_ROUTES.DISCOVERY.ROOT, APP_ROUTES.DISCOVERY.FEED],
  [APP_ROUTES.WORKSPACE.ROOT, APP_ROUTES.WORKSPACE.OVERVIEW],
]);

function canonicalizeFlatProtectedPath(pathname: string): string {
  return FLAT_PATH_REDIRECTS.get(pathname) ?? pathname;
}

/**
 * Slug segments are alphanumeric + hyphens (Demo brand `FUDNEWS` is uppercase).
 * Reject `/`, `//`, and dots so slugs cannot become open redirects.
 */
const SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]*$/;

function createSafeRedirectUrl(req: NextRequest, pathname: string): URL {
  const url = new URL(pathname, req.url);
  const requestOrigin = req.nextUrl.origin;
  // Guard: the resolved URL must share the same origin as the incoming request.
  // This prevents slugs like `//attacker.example` from becoming cross-origin
  // redirects via the `new URL(pathname, base)` constructor.
  if (url.origin !== requestOrigin) {
    // Fall back to the seeded home rather than redirecting off-origin.
    return new URL(SEEDED_HOME_PATH, req.url);
  }
  return url;
}

function redirectPreservingSearch(req: NextRequest, pathname: string) {
  const url = createSafeRedirectUrl(req, pathname);
  const search = req.nextUrl.search;
  if (search) {
    url.search = search;
  }
  return NextResponse.redirect(url);
}

function redirectDroppingSearch(req: NextRequest, pathname: string) {
  return NextResponse.redirect(createSafeRedirectUrl(req, pathname));
}

/**
 * Bounce an unauthenticated request to `/login`, preserving the route the user
 * was actually heading to as a `callbackUrl` param so the login flow returns
 * them there after auth.
 *
 * Finding #25: the previous `redirectPreservingSearch(req, APP_ROUTES.LOGIN)` copied the
 * protected route's *query string* onto `/login` but dropped its *pathname*, so
 * every cold-compile bounce lost the destination and stranded the user on the
 * seeded workspace after sign-in. The destination is the original pathname +
 * search; `callbackUrl` is the exact param the login surface consumes
 * (`getAuthCallbackURL` reads `callbackUrl` | `return_to` | `redirect_url`).
 *
 * `resolveAuthContinuation` applies the product-route allowlist at the source.
 * Better Auth later returns to the fixed root callback; this value is carried
 * as data and consumed only after the new session is confirmed.
 */
function redirectToLoginPreservingDestination(req: NextRequest) {
  const url = createSafeRedirectUrl(req, APP_ROUTES.LOGIN);
  const { pathname, search } = req.nextUrl;
  const destination = `${pathname}${search}`;
  const continuation = resolveAuthContinuation(
    pathname === APP_ROUTES.ROOT
      ? req.nextUrl.searchParams.get('callbackUrl') ||
          req.nextUrl.searchParams.get('return_to') ||
          req.nextUrl.searchParams.get('redirect_url')
      : destination,
  );
  if (continuation?.startsWith('/') && continuation !== '/') {
    url.searchParams.set('callbackUrl', continuation);
  }
  return NextResponse.redirect(url);
}

function isValidSlug(slug: string | undefined): slug is string {
  return typeof slug === 'string' && SLUG_RE.test(slug);
}

function isValidWorkspaceOrgSlug(slug: string | undefined): slug is string {
  if (!isValidSlug(slug)) {
    return false;
  }

  return parseScopedAppPath(`/${slug}/~`).orgSlug === slug;
}

type WorkspaceSlugs = {
  brandCount: number;
  brandSlug?: string;
  orgSlug: string;
};

const WORKSPACE_SLUG_CACHE_TTL_MS = 300_000;
const WORKSPACE_SLUG_COOKIE_NAME = 'gf_ws';
const WORKSPACE_SLUG_COOKIE_MAX_AGE_S = 300;
const WORKSPACE_SLUG_CACHE_MAX_ENTRIES = 1_000;
const workspaceSlugCache = createSlugCache<WorkspaceSlugs>({
  isValid: (slugs) => isValidWorkspaceOrgSlug(slugs.orgSlug),
  maxEntries: WORKSPACE_SLUG_CACHE_MAX_ENTRIES,
  ttlMs: WORKSPACE_SLUG_CACHE_TTL_MS,
});

async function getCookieSecret(): Promise<CryptoKey | null> {
  const secret = process.env.COOKIE_SECRET;
  if (!secret) return null;
  const encoder = new TextEncoder();
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

function uint8ToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(PLUS_SIGNS_PATTERN, '-')
    .replace(SLASHES_PATTERN, '_')
    .replace(BASE64_PADDING_PATTERN, '');
}

function base64UrlToUint8(str: string): Uint8Array<ArrayBuffer> {
  const padded = str
    .replace(HYPHENS_PATTERN, '+')
    .replace(UNDERSCORES_PATTERN, '/');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function encodeSlugCookie(slugs: WorkspaceSlugs): Promise<string | null> {
  const key = await getCookieSecret();
  if (!key) return null;
  const payload = JSON.stringify({
    e: Date.now() + WORKSPACE_SLUG_CACHE_TTL_MS,
    s: slugs,
  });
  const encoder = new TextEncoder();
  const payloadBytes = encoder.encode(payload);
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, payloadBytes),
  );
  return `${uint8ToBase64Url(payloadBytes)}.${uint8ToBase64Url(sig)}`;
}

async function decodeSlugCookie(value: string): Promise<WorkspaceSlugs | null> {
  try {
    const key = await getCookieSecret();
    if (!key) return null;
    const [payloadPart, sigPart] = value.split('.');
    if (!payloadPart || !sigPart) return null;
    const payloadBytes = base64UrlToUint8(payloadPart);
    const sigBytes = base64UrlToUint8(sigPart);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      payloadBytes,
    );
    if (!valid) return null;
    const decoder = new TextDecoder();
    const parsed = JSON.parse(decoder.decode(payloadBytes)) as {
      e: number;
      s: WorkspaceSlugs;
    };
    if (parsed.e <= Date.now()) return null;
    if (!parsed.s?.orgSlug) return null;
    if (!isValidWorkspaceOrgSlug(parsed.s.orgSlug)) return null;
    if (parsed.s.brandSlug !== undefined && !isValidSlug(parsed.s.brandSlug)) {
      return null;
    }
    return parsed.s;
  } catch {
    return null;
  }
}

function setSlugCookie(response: NextResponse, cookieValue: string): void {
  response.cookies.set(WORKSPACE_SLUG_COOKIE_NAME, cookieValue, {
    httpOnly: true,
    maxAge: WORKSPACE_SLUG_COOKIE_MAX_AGE_S,
    path: '/',
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  });
}

function deleteSlugCookie(response: NextResponse): void {
  response.cookies.delete(WORKSPACE_SLUG_COOKIE_NAME);
}

async function readWorkspaceSlugCache(
  cacheKey?: string | null,
): Promise<WorkspaceSlugs | null> {
  if (!cacheKey || process.env.NODE_ENV === 'test') {
    return null;
  }

  return workspaceSlugCache.read(cacheKey);
}

async function writeWorkspaceSlugCache(
  cacheKey: string | null | undefined,
  slugs: WorkspaceSlugs,
): Promise<void> {
  if (!cacheKey || process.env.NODE_ENV === 'test') {
    return;
  }

  await workspaceSlugCache.write(cacheKey, slugs);
}

type SlugResolution = {
  cookieValue: string | null;
  slugs: WorkspaceSlugs;
};

type WorkspaceSlugResolutionOptions = {
  preferAvailableBrand?: boolean;
  skipSlugCookie?: boolean;
};

function slugsFromPathname(pathname: string): WorkspaceSlugs | null {
  const scope = parseScopedAppPath(pathname);
  if (!scope.orgSlug || !isValidWorkspaceOrgSlug(scope.orgSlug)) {
    return null;
  }
  if (scope.brandSlug && !isValidSlug(scope.brandSlug)) {
    return null;
  }

  return {
    brandCount: scope.brandSlug ? 1 : 0,
    brandSlug: scope.brandSlug || undefined,
    orgSlug: scope.orgSlug,
  };
}

function resolveRefererWorkspaceSlugs(
  req?: NextRequest,
): WorkspaceSlugs | null {
  if (!req) {
    return null;
  }

  const referer = req.headers.get('referer');
  if (!referer) {
    return null;
  }

  try {
    const parsed = new URL(referer);
    const requestOrigin = req.nextUrl.origin;
    if (parsed.origin !== requestOrigin) {
      return null;
    }

    return slugsFromPathname(parsed.pathname);
  } catch {
    return null;
  }
}

async function continueWithCurrentWorkspace(
  req: NextRequest,
  cacheKey?: string | null,
): Promise<NextResponse> {
  const slugs = slugsFromPathname(req.nextUrl.pathname);
  if (!slugs) {
    return NextResponse.next();
  }

  await writeWorkspaceSlugCache(cacheKey, slugs);
  const cookieValue = await encodeSlugCookie(slugs);
  const response = NextResponse.next();
  if (cookieValue) {
    setSlugCookie(response, cookieValue);
  }
  return response;
}

const UNAVAILABLE_BOOTSTRAP: BootstrapRead = { isAvailable: false };

/**
 * Longest the proxy waits on one API read. Every protected navigation waits on
 * these, so a slow API must degrade to "unavailable" long before the platform
 * kills the request.
 */
const PROXY_API_TIMEOUT_MS = 3_000;

async function fetchBootstrap(token: string): Promise<BootstrapRead> {
  try {
    const response = await fetch(`${getApiBaseUrl()}/auth/bootstrap`, {
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(PROXY_API_TIMEOUT_MS),
    });

    if (!response.ok) {
      return UNAVAILABLE_BOOTSTRAP;
    }

    return {
      bootstrap: (await response.json()) as BootstrapResponse | null,
      isAvailable: true,
    };
  } catch {
    return UNAVAILABLE_BOOTSTRAP;
  }
}

/**
 * The caller's organizations, or null when the API did not answer in time,
 * refused, or failed.
 */
async function fetchMineOrganizations(
  token: string,
): Promise<OrganizationMineResponseItem[] | null> {
  try {
    const response = await fetch(`${getApiBaseUrl()}/organizations?mine=true`, {
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(PROXY_API_TIMEOUT_MS),
    });

    if (!response.ok) {
      return null;
    }

    return (await response.json()) as OrganizationMineResponseItem[] | null;
  } catch {
    return null;
  }
}

/**
 * One `/auth/bootstrap` read per proxy invocation.
 *
 * Onboarding gating and workspace-slug resolution both need the same payload,
 * and a single protected navigation runs both, so every such request used to
 * wait on that round trip twice before it could redirect. Memoising on the
 * request object scopes the payload to one invocation without holding it past
 * the request that fetched it; keying the inner map on the bearer token keeps
 * a request that swaps tokens from reading another token's workspace.
 */
const bootstrapByRequest = new WeakMap<
  NextRequest,
  Map<string, Promise<BootstrapRead>>
>();

function readBootstrap(
  token: string,
  req?: NextRequest,
): Promise<BootstrapRead> {
  if (!req) {
    return fetchBootstrap(token);
  }

  let byToken = bootstrapByRequest.get(req);

  if (!byToken) {
    byToken = new Map();
    bootstrapByRequest.set(req, byToken);
  }

  const inFlight = byToken.get(token);

  if (inFlight) {
    return inFlight;
  }

  const pending = fetchBootstrap(token);
  byToken.set(token, pending);
  return pending;
}

/**
 * The authoritative workspace scope for a request, consulted after the
 * request's own path, referrer, cache, and signed cookie. Better Auth reads it
 * from the session's bootstrap; the Playwright bypass from the scope its
 * in-browser API mock serves.
 */
type WorkspaceScopeAuthority = (
  preferAvailableBrand: boolean,
) => Promise<WorkspaceSlugs | null>;

async function readBootstrapWorkspaceSlugs(
  token: string,
  req: NextRequest | undefined,
  preferAvailableBrand: boolean,
): Promise<WorkspaceSlugs | null> {
  const bootstrapRead = await readBootstrap(token, req);

  if (!bootstrapRead.isAvailable) {
    return null;
  }

  const bootstrap = bootstrapRead.bootstrap;
  const brands = bootstrap?.brands ?? [];
  const activeBrandId = bootstrap?.access?.brandId ?? '';
  const matchedBrand = activeBrandId
    ? brands.find((brand) => brand.id === activeBrandId)
    : undefined;
  const resolvedBrand =
    activeBrandId && matchedBrand?.slug
      ? matchedBrand
      : activeBrandId || preferAvailableBrand
        ? (brands.find((brand) => Boolean(brand.slug)) ?? matchedBrand)
        : undefined;
  const brandSlug = resolvedBrand?.slug;
  let orgSlug =
    resolvedBrand?.organization?.slug ??
    brands.find((brand) => Boolean(brand.organization?.slug))?.organization
      ?.slug;

  if (!orgSlug) {
    const organizations = await fetchMineOrganizations(token);
    if (!organizations) {
      return null;
    }
    orgSlug =
      organizations?.find((organization) => organization.isActive)?.slug ??
      organizations?.[0]?.slug;
  }

  if (!orgSlug) {
    return null;
  }

  return { brandCount: brands.length, brandSlug, orgSlug };
}

function bootstrapScopeAuthority(
  token: string,
  req?: NextRequest,
): WorkspaceScopeAuthority {
  return (preferAvailableBrand) =>
    readBootstrapWorkspaceSlugs(token, req, preferAvailableBrand);
}

async function resolveActiveWorkspaceSlugs(
  authority: WorkspaceScopeAuthority,
  cacheKey?: string | null,
  req?: NextRequest,
  options?: WorkspaceSlugResolutionOptions,
): Promise<SlugResolution | null> {
  const preferAvailableBrand = options?.preferAvailableBrand === true;
  const skipSlugCookie = options?.skipSlugCookie === true;
  // Root/login recovery must come from the authenticated bootstrap. A scoped
  // request, referrer, in-memory entry, or signed cookie proves only that the
  // slug was syntactically valid when it was recorded; it does not prove the
  // current session still belongs to that workspace. Letting one of those
  // sources win here can permanently redirect `/` into an unauthorized scope.
  const mayReuseCurrentWorkspace = !preferAvailableBrand;
  const fromRequestPath =
    req && !skipSlugCookie ? slugsFromPathname(req.nextUrl.pathname) : null;
  if (mayReuseCurrentWorkspace && fromRequestPath) {
    const cookieValue = await encodeSlugCookie(fromRequestPath);
    return { cookieValue, slugs: fromRequestPath };
  }

  const fromReferer = resolveRefererWorkspaceSlugs(req);
  if (mayReuseCurrentWorkspace && fromReferer) {
    const cookieValue = await encodeSlugCookie(fromReferer);
    return { cookieValue, slugs: fromReferer };
  }

  const cached = skipSlugCookie ? null : await readWorkspaceSlugCache(cacheKey);
  if (mayReuseCurrentWorkspace && cached) {
    return { cookieValue: null, slugs: cached };
  }

  if (mayReuseCurrentWorkspace && req && !skipSlugCookie) {
    const cookieRaw = req.cookies.get(WORKSPACE_SLUG_COOKIE_NAME)?.value;
    if (cookieRaw) {
      const fromCookie = await decodeSlugCookie(cookieRaw);
      if (fromCookie) {
        await writeWorkspaceSlugCache(cacheKey, fromCookie);
        return { cookieValue: null, slugs: fromCookie };
      }
    }
  }

  const slugs = await authority(preferAvailableBrand);

  if (!slugs) {
    return null;
  }

  // Validate slugs before caching and using them in redirect paths.
  // This prevents an attacker-controlled API response from injecting a slug
  // like `//attacker.example` and causing a cross-origin redirect.
  if (
    !isValidWorkspaceOrgSlug(slugs.orgSlug) ||
    (slugs.brandSlug && !SLUG_RE.test(slugs.brandSlug))
  ) {
    return null;
  }

  await writeWorkspaceSlugCache(cacheKey, slugs);
  const cookieValue = await encodeSlugCookie(slugs);
  return { cookieValue, slugs };
}

type OnboardingRedirectState = {
  accountType?: string | null;
  completedSteps: string[];
  shouldRedirect: boolean;
  isCompleted?: boolean;
  isAvailable?: boolean;
};

async function readOnboardingRedirectState(
  token: string,
  req?: NextRequest,
): Promise<OnboardingRedirectState> {
  const bootstrapRead = await readBootstrap(token, req);

  if (!bootstrapRead.isAvailable) {
    return { completedSteps: [], shouldRedirect: false, isAvailable: false };
  }

  const bootstrap = bootstrapRead.bootstrap;

  const completedSteps = Array.isArray(
    bootstrap?.currentUser?.onboardingStepsCompleted,
  )
    ? (bootstrap.currentUser.onboardingStepsCompleted as string[])
    : [];

  if (
    bootstrap?.access?.isOnboardingCompleted === true ||
    bootstrap?.currentUser?.isOnboardingCompleted === true
  ) {
    return { completedSteps, shouldRedirect: false, isCompleted: true };
  }

  if (!bootstrap?.currentUser) {
    return { completedSteps, shouldRedirect: false };
  }

  return {
    accountType: bootstrap.brands?.[0]?.organization?.accountType ?? null,
    completedSteps,
    shouldRedirect: !ONBOARDING_STEPS.every((step) =>
      completedSteps.includes(step),
    ),
  };
}

/**
 * Experts resume their wizard only after the brand step is done.
 */
function resolveExpertOnboardingRedirectPath(
  onboardingState: OnboardingRedirectState,
): string | null {
  if (
    !isExpertAccountType(onboardingState.accountType) ||
    !hasCompletedBrandOnboardingStep(onboardingState.completedSteps)
  ) {
    return null;
  }

  return resolveForcedOnboardingHref({
    accountType: onboardingState.accountType,
    completedSteps: onboardingState.completedSteps,
    hasSingleStepOnboarding: hasSingleStepOnboarding(),
  });
}

type CanonicalResolution = {
  cookieValue: string | null;
  path: string;
};

const ORG_ROOT_APP_PREFIXES = [
  'ads',
  'analytics',
  'agent',
  'discovery',
  'library',
  'publishing',
  ...ORG_SCOPED_PREFIXES,
  'workspace',
  ...STUDIO_APP_ROUTE_PREFIXES.map((prefix) => prefix.slice(1)),
] as const;

function createOrgScopedCanonicalPath(
  canonicalPath: string,
  orgSlug: string,
): string {
  const topLevelSegment = getTopLevelSegment(canonicalPath);

  if (topLevelSegment === 'overview') {
    return `/${orgSlug}/~/workspace/overview`;
  }

  // Automation has one org-scoped surface — the cross-brand overview. Deeper
  // automation paths are brand-scoped, so they collapse onto that overview
  // rather than falling into the org catch-all and 404ing.
  if (topLevelSegment === 'automation') {
    return `/${orgSlug}/~/automation`;
  }

  if (
    topLevelSegment &&
    ORG_ROOT_APP_PREFIXES.includes(
      topLevelSegment as (typeof ORG_ROOT_APP_PREFIXES)[number],
    )
  ) {
    return `/${orgSlug}/~${canonicalPath}`;
  }

  return `/${orgSlug}/~/workspace/overview`;
}

async function resolveCanonicalProtectedPath(
  pathname: string,
  authority: WorkspaceScopeAuthority,
  cacheKey?: string | null,
  req?: NextRequest,
  options?: WorkspaceSlugResolutionOptions,
): Promise<CanonicalResolution | null> {
  const canonicalPath = canonicalizeFlatProtectedPath(pathname);
  const resolution = await resolveActiveWorkspaceSlugs(
    authority,
    cacheKey,
    req,
    options,
  );

  if (!resolution) {
    return null;
  }

  const { cookieValue, slugs } = resolution;

  // The root names no app. The bare brand (or organization) address opens the
  // member's home app; that choice is only known on the client.
  if (pathname === APP_ROUTES.ROOT) {
    return {
      cookieValue,
      path: slugs.brandSlug
        ? `/${slugs.orgSlug}/${slugs.brandSlug}`
        : `/${slugs.orgSlug}`,
    };
  }

  const topLevelSegment = getTopLevelSegment(canonicalPath);

  if (topLevelSegment === 'settings') {
    if (isPersonalSettingsPath(canonicalPath)) {
      if (canonicalPath === APP_ROUTES.SETTINGS.ROOT) {
        return { cookieValue, path: APP_ROUTES.SETTINGS.PERSONAL };
      }

      return { cookieValue, path: canonicalPath };
    }

    // Brand-only settings have no org-level page: send them to the active
    // brand's copy, or to the org brand selector when no brand resolves.
    if (isBrandOnlySettingsPath(canonicalPath)) {
      return {
        cookieValue,
        path: slugs.brandSlug
          ? `/${slugs.orgSlug}/${slugs.brandSlug}${canonicalPath}`
          : `/${slugs.orgSlug}/~${APP_ROUTES.SETTINGS.BRANDS}`,
      };
    }

    return { cookieValue, path: `/${slugs.orgSlug}/~${canonicalPath}` };
  }

  if (!slugs.brandSlug) {
    return {
      cookieValue,
      path: createOrgScopedCanonicalPath(canonicalPath, slugs.orgSlug),
    };
  }

  if (
    topLevelSegment &&
    ORG_SCOPED_PREFIXES.includes(
      topLevelSegment as (typeof ORG_SCOPED_PREFIXES)[number],
    )
  ) {
    return { cookieValue, path: `/${slugs.orgSlug}/~${canonicalPath}` };
  }

  return {
    cookieValue,
    path: `/${slugs.orgSlug}/${slugs.brandSlug}${canonicalPath}`,
  };
}

/**
 * Public (no-session) routes under the Better Auth guard. Unlike the keyless
 * self-hosted branch, /login, /sign-up, password reset, and /logout are real
 * auth pages here. /oauth/* are integration callbacks and must never be gated.
 * /agent-auth/claim renders its own signed-out "Sign in to continue" step.
 */
function isBetterAuthPublicRoute(pathname: string): boolean {
  return (
    pathname.startsWith(APP_ROUTES.LOGIN) ||
    pathname.startsWith('/sign-in') ||
    pathname.startsWith(APP_ROUTES.SIGN_UP) ||
    pathname.startsWith(APP_ROUTES.FORGOT_PASSWORD) ||
    pathname.startsWith(APP_ROUTES.RESET_PASSWORD) ||
    pathname.startsWith(APP_ROUTES.LOGOUT) ||
    pathname.startsWith(APP_ROUTES.ONBOARDING.ROOT) ||
    pathname.startsWith(APP_ROUTES.OAUTH) ||
    pathname === APP_ROUTES.DRAFT_FEEDBACK ||
    pathname === APP_ROUTES.AGENT_AUTH_CLAIM
  );
}

function getBetterAuthSessionCookie(req: NextRequest): string | null {
  return (
    req.cookies.get('better-auth.session_token')?.value ||
    req.cookies.get('__Secure-better-auth.session_token')?.value ||
    null
  );
}

/**
 * Product continuation from `callbackUrl` / `return_to` / `redirect_url`.
 * Absolute web URLs, runtime paths, and auth-loop routes are rejected by the
 * shared resolver.
 */
function getSafeSignedInCallbackPath(req: NextRequest): string | null {
  const raw =
    req.nextUrl.searchParams.get('callbackUrl') ||
    req.nextUrl.searchParams.get('return_to') ||
    req.nextUrl.searchParams.get('redirect_url');

  if (!raw) {
    return null;
  }

  const continuation = resolveAuthContinuation(raw);
  return continuation?.startsWith('/') && continuation !== '/'
    ? continuation
    : null;
}

// A signed-in member can deliberately open the standard sign-in chooser or
// one of its methods. The callback only selects a prompt, never a decision.
function isPermissionSignIn(req: NextRequest): boolean {
  const callback = getSafeSignedInCallbackPath(req);
  if (!callback) return false;
  const url = new URL(callback, req.url);
  return (
    isConversationPathname(url.pathname) &&
    AGENT_LOCAL_TURN_ID_PATTERN.test(
      url.searchParams.get('permissionRequest') ?? '',
    )
  );
}

function getContinuationWorkspaceSlugs(
  continuation: string,
): WorkspaceSlugs | null {
  try {
    return slugsFromPathname(
      new URL(continuation, 'https://app.invalid').pathname,
    );
  } catch {
    return null;
  }
}

async function resolveAuthorizedWorkspaceContinuation(
  continuation: string,
  canonicalPath: string,
  token: string,
  req: NextRequest,
): Promise<string | null> {
  const continuationSlugs = getContinuationWorkspaceSlugs(continuation);
  if (!continuationSlugs) {
    return continuation;
  }

  const canonicalSlugs = slugsFromPathname(canonicalPath);
  if (!canonicalSlugs) {
    return null;
  }

  if (
    continuationSlugs.orgSlug === canonicalSlugs.orgSlug &&
    (!continuationSlugs.brandSlug ||
      continuationSlugs.brandSlug === canonicalSlugs.brandSlug)
  ) {
    return continuation;
  }

  const bootstrapRead = await readBootstrap(token, req);
  if (!bootstrapRead.isAvailable) {
    return null;
  }

  const isAuthorized = (bootstrapRead.bootstrap?.brands ?? []).some((brand) => {
    const brandOrgSlug = brand.organization?.slug;
    const belongsToContinuationOrg = brandOrgSlug
      ? brandOrgSlug === continuationSlugs.orgSlug
      : continuationSlugs.orgSlug === canonicalSlugs.orgSlug;

    return (
      belongsToContinuationOrg &&
      (!continuationSlugs.brandSlug ||
        brand.slug === continuationSlugs.brandSlug)
    );
  });

  return isAuthorized ? continuation : null;
}

async function redirectSignedInUserToDefaultRoute(
  req: NextRequest,
  token: string,
  cacheKey?: string | null,
  isDesktopSurface = false,
): Promise<NextResponse | null> {
  // Prefer an explicit post-auth destination from session restore through
  // /login?callbackUrl=…. Continuations without an explicit workspace claim
  // can proceed immediately; scoped continuations must be checked against the
  // authenticated bootstrap below before they can render a protected shell.
  const callbackPath = getSafeSignedInCallbackPath(req);
  if (callbackPath && !getContinuationWorkspaceSlugs(callbackPath)) {
    return NextResponse.redirect(createSafeRedirectUrl(req, callbackPath));
  }

  const onboardingState = await readOnboardingRedirectState(token, req);
  if (onboardingState.shouldRedirect) {
    const expertPath = isDesktopSurface
      ? null
      : resolveExpertOnboardingRedirectPath(onboardingState);
    return redirectDroppingSearch(req, expertPath ?? ONBOARDING_PATH);
  }

  const resolved = await resolveCanonicalProtectedPath(
    APP_ROUTES.ROOT,
    bootstrapScopeAuthority(token, req),
    cacheKey,
    req,
    { preferAvailableBrand: true },
  );

  if (!resolved) {
    return null;
  }

  const authorizedCallbackPath = callbackPath
    ? await resolveAuthorizedWorkspaceContinuation(
        callbackPath,
        resolved.path,
        token,
        req,
      )
    : null;
  const response = redirectDroppingSearch(
    req,
    authorizedCallbackPath ?? resolved.path,
  );
  if (resolved.cookieValue) {
    setSlugCookie(response, resolved.cookieValue);
  }
  return response;
}

function isPlaywrightBypassRequest(req: NextRequest): boolean {
  const isPlaywrightTestBuild =
    process.env.NEXT_PUBLIC_PLAYWRIGHT_TEST === 'true' ||
    process.env.PLAYWRIGHT_TEST === 'true';
  const hasPlaywrightBypassCookie =
    req.cookies.get('__playwright_test')?.value === 'true';

  return isPlaywrightTestBuild && hasPlaywrightBypassCookie;
}

/**
 * `/serwist/*` serves the compiled service worker (and its source map);
 * `/~offline` is the precached offline shell. Both are static, session-free,
 * and identical for every visitor.
 */
function isServiceWorkerRoute(pathname: string): boolean {
  return pathname === '/~offline' || pathname.startsWith('/serwist/');
}

/**
 * A read of a page that already names its workspace (`/:org/:brand/...`).
 *
 * The proxy gave these two API answers before the document left the server: the
 * token exchange and the bootstrap. The only thing either decided was the
 * onboarding redirect, and the client owns that already (`OnboardingGuard` holds
 * the page body until the access state loads, then redirects), so every reload
 * of a scoped page waited one to two API round trips on a blank screen for a
 * decision the browser makes anyway. Nothing here authorizes anything: the page
 * and its data are authorized at the API on every request, and the browser
 * sends a visitor whose session the API refuses to sign-in.
 *
 * Bare paths (`/`, `/workspace`), mutations and server actions keep the strict
 * path below, because they need the bootstrap to pick the workspace.
 */
function isScopedPageRead(req: NextRequest): boolean {
  return (
    (req.method === 'GET' || req.method === 'HEAD') &&
    req.headers.get('next-action') === null &&
    slugsFromPathname(req.nextUrl.pathname) !== null
  );
}

interface BetterAuthRoutingOptions {
  isDesktopSurface?: boolean;
  preferredBearerToken?: string | null;
}

async function routeBetterAuthRequest(
  req: NextRequest,
  options: BetterAuthRoutingOptions = {},
): Promise<NextResponse> {
  const { pathname } = req.nextUrl;
  const sessionCookie = getBetterAuthSessionCookie(req);
  const hasSession = Boolean(sessionCookie);
  const isDesktopOnboardingRoute =
    options.isDesktopSurface === true &&
    pathname.startsWith(APP_ROUTES.ONBOARDING.ROOT);

  if (pathname.startsWith(APP_ROUTES.LOGOUT)) {
    const response = NextResponse.next();
    deleteSlugCookie(response);
    return response;
  }

  if (isDesktopOnboardingRoute) {
    if (
      pathname === APP_ROUTES.ONBOARDING.BRAND ||
      pathname === APP_ROUTES.ONBOARDING.PROVIDERS
    ) {
      return NextResponse.next();
    }

    return hasSession
      ? NextResponse.next()
      : redirectToLoginPreservingDestination(req);
  }

  if (isBetterAuthPublicRoute(pathname)) {
    if (
      hasSession &&
      pathname.startsWith(APP_ROUTES.LOGIN) &&
      !isPermissionSignIn(req)
    ) {
      const token =
        options.preferredBearerToken ??
        (await getBetterAuthBearerToken(req)).token;
      let response = token
        ? await redirectSignedInUserToDefaultRoute(
            req,
            token,
            sessionCookie,
            options.isDesktopSurface,
          )
        : null;

      if (!response && options.preferredBearerToken) {
        const fallbackToken = (await getBetterAuthBearerToken(req)).token;
        response = fallbackToken
          ? await redirectSignedInUserToDefaultRoute(
              req,
              fallbackToken,
              sessionCookie,
              options.isDesktopSurface,
            )
          : null;
      }

      if (response) {
        return response;
      }
    }

    // `/onboarding/*` skips the bootstrap gate so a half-provisioned signup
    // can reach it, but it still needs a session: the web onboarding layout
    // renders nothing behind its auth gate, so a signed-out visitor (an email
    // CTA opened in another browser) would sit on a blank page forever.
    if (!hasSession && pathname.startsWith(APP_ROUTES.ONBOARDING.ROOT)) {
      return redirectToLoginPreservingDestination(req);
    }

    return NextResponse.next();
  }

  if (!hasSession) {
    // A desktop that holds its token only lacks a browser session: sign-in.
    return !options.preferredBearerToken && isPlainCloudRootVisit(req)
      ? redirectDroppingSearch(req, APP_ROUTES.LOGIN_START)
      : redirectToLoginPreservingDestination(req);
  }

  if (isScopedPageRead(req)) {
    return continueWithCurrentWorkspace(req, sessionCookie);
  }

  let resolvedToken = options.preferredBearerToken ?? null;
  if (!resolvedToken) {
    const tokenResult = await getBetterAuthBearerToken(req);
    resolvedToken = tokenResult.token;
    if (!resolvedToken) {
      // A blip in the API must not sign the user out. The proxy only routes:
      // the token picks the workspace and gates onboarding, and the API still
      // authorises every data request, so continuing on the current path
      // grants nothing. Only a rejected session goes to login.
      return tokenResult.hasTransientFailure
        ? continueWithCurrentWorkspace(req, sessionCookie)
        : redirectToLoginPreservingDestination(req);
    }
  }
  const token: string = resolvedToken;

  // Better Auth always returns browser sign-ins to `/`. A validated product
  // continuation is carried as data on that fixed callback and consumed only
  // after the session token has been confirmed here.
  const callbackPath =
    pathname === APP_ROUTES.ROOT ? getSafeSignedInCallbackPath(req) : null;
  if (callbackPath && !getContinuationWorkspaceSlugs(callbackPath)) {
    return NextResponse.redirect(createSafeRedirectUrl(req, callbackPath));
  }

  // Desktop stays exempt from proxy-driven onboarding redirects: a
  // cloud-connected desktop user is not routed into web onboarding.
  // Onboarding on desktop is reached through `/onboarding`, which the
  // session gate above already protects. Skip the bootstrap fetch entirely
  // on desktop — do not pay it only to ignore shouldRedirect.
  if (options.isDesktopSurface !== true) {
    const onboardingState = await readOnboardingRedirectState(token, req);
    if (onboardingState.shouldRedirect) {
      const expertPath = resolveExpertOnboardingRedirectPath(onboardingState);
      return redirectPreservingSearch(req, expertPath ?? ONBOARDING_PATH);
    }
  }

  const resolveCanonicalPath: CanonicalPathResolver = async (
    canonicalPathname,
    resolutionOptions,
  ) => {
    const resolved = await resolveCanonicalProtectedPath(
      canonicalPathname,
      bootstrapScopeAuthority(token, req),
      sessionCookie,
      req,
      resolutionOptions,
    );
    if (resolved || !options.preferredBearerToken) {
      return resolved;
    }

    const fallbackToken = (await getBetterAuthBearerToken(req)).token;
    return fallbackToken
      ? resolveCanonicalProtectedPath(
          canonicalPathname,
          bootstrapScopeAuthority(fallbackToken, req),
          sessionCookie,
          req,
          resolutionOptions,
        )
      : null;
  };

  return routeWorkspacePath(
    req,
    resolveCanonicalPath,
    sessionCookie,
    async (resolved) => {
      const authorizedCallbackPath = callbackPath
        ? await resolveAuthorizedWorkspaceContinuation(
            callbackPath,
            resolved.path,
            token,
            req,
          )
        : null;
      const response = authorizedCallbackPath
        ? NextResponse.redirect(
            createSafeRedirectUrl(req, authorizedCallbackPath),
          )
        : callbackPath
          ? redirectDroppingSearch(req, resolved.path)
          : redirectPreservingSearch(req, resolved.path);
      if (resolved.cookieValue) {
        setSlugCookie(response, resolved.cookieValue);
      }
      return response;
    },
  );
}

type CanonicalPathResolver = (
  pathname: string,
  options?: WorkspaceSlugResolutionOptions,
) => Promise<CanonicalResolution | null>;

function redirectToCanonicalPath(
  req: NextRequest,
  resolved: CanonicalResolution,
): NextResponse {
  const response = redirectPreservingSearch(req, resolved.path);
  if (resolved.cookieValue) {
    setSlugCookie(response, resolved.cookieValue);
  }
  return response;
}

/**
 * Canonicalizes an authorized request onto its `/:org/:brand` or `/:org/~`
 * workspace path. The Better Auth guard and the Playwright bypass share it so
 * E2E enters protected routes through the same redirects as production; only
 * the scope authority differs.
 */
async function routeWorkspacePath(
  req: NextRequest,
  resolveCanonicalPath: CanonicalPathResolver,
  cacheKey: string | null,
  redirectRoot: (
    resolved: CanonicalResolution,
  ) => Promise<NextResponse> | NextResponse = (resolved) =>
    redirectToCanonicalPath(req, resolved),
): Promise<NextResponse> {
  const { pathname } = req.nextUrl;

  const recoveredProtectedPath = getApiNamespacePoisonedProtectedPath(pathname);
  if (recoveredProtectedPath) {
    const resolved = await resolveCanonicalPath(recoveredProtectedPath, {
      skipSlugCookie: true,
    });

    if (resolved) {
      return redirectToCanonicalPath(req, resolved);
    }
  }

  if (pathname === '/') {
    const resolved = await resolveCanonicalPath(APP_ROUTES.ROOT, {
      preferAvailableBrand: true,
    });

    return resolved ? redirectRoot(resolved) : NextResponse.next();
  }

  if (pathname === APP_ROUTES.SETTINGS.ROOT) {
    return redirectPreservingSearch(req, APP_ROUTES.SETTINGS.PERSONAL);
  }

  if (isBareProtectedPath(pathname)) {
    // Opening a template needs a brand. Resolve it from the authenticated
    // bootstrap, even if the previous page had organization-wide scope.
    const resolved = await resolveCanonicalPath(
      pathname,
      pathname === APP_ROUTES.AUTOMATION.WORKFLOWS_TEMPLATES &&
        req.nextUrl.searchParams.has('template')
        ? { preferAvailableBrand: true }
        : undefined,
    );

    if (resolved) {
      return redirectToCanonicalPath(req, resolved);
    }
  }

  return continueWithCurrentWorkspace(req, cacheKey);
}

/**
 * Isolated Playwright builds replace Better Auth, not workspace routing. The
 * mocked API lives in the browser, out of the proxy's reach, so the fixture
 * declares the scope its bootstrap mock serves (e.g. `/test-org/brand-1`) in
 * this cookie. Without it, bare paths pass through as when production cannot
 * resolve a scope.
 */
const PLAYWRIGHT_WORKSPACE_COOKIE_NAME = '__playwright_workspace';

function routePlaywrightBypassRequest(req: NextRequest): Promise<NextResponse> {
  const declaredScope = req.cookies.get(
    PLAYWRIGHT_WORKSPACE_COOKIE_NAME,
  )?.value;
  const declaredSlugs = declaredScope ? slugsFromPathname(declaredScope) : null;
  const authority: WorkspaceScopeAuthority = async () => declaredSlugs;

  return routeWorkspacePath(
    req,
    (pathname, options) =>
      resolveCanonicalProtectedPath(pathname, authority, null, req, options),
    null,
  );
}

async function routeRequest(req: NextRequest): Promise<NextResponse> {
  // These same-origin API routes must reach their route/rewrite without
  // entering app-page auth or workspace slug routing.
  if (
    ['/api/version', '/api/csp-report', '/api/consent-region', '/v1'].includes(
      req.nextUrl.pathname,
    ) ||
    req.nextUrl.pathname.startsWith('/v1/')
  ) {
    return NextResponse.next();
  }

  const minimumVersionResponse = enforceMinimumDesktopVersion(req);
  if (minimumVersionResponse) {
    return minimumVersionResponse;
  }

  if (req.nextUrl.pathname === '/playwright-ready') {
    return NextResponse.next();
  }

  // Service worker assets and the offline shell must never be auth-gated. The
  // shell is precached at install time, and a redirect to /login would be
  // cached in its place — the offline fallback would then render a login page
  // to a signed-in user with no network.
  if (isServiceWorkerRoute(req.nextUrl.pathname)) {
    return NextResponse.next();
  }

  if (isPlaywrightBypassRequest(req)) {
    return routePlaywrightBypassRequest(req);
  }

  if (isDesktopSurfaceRequest(req)) {
    const desktopToken =
      req.headers.get(DESKTOP_HTTP_HEADERS.token)?.trim() || null;

    return routeBetterAuthRequest(req, {
      isDesktopSurface: true,
      preferredBearerToken: desktopToken,
    });
  }

  if (!isBetterAuthEnabled()) {
    const { pathname } = req.nextUrl;

    if (pathname === '/') {
      return redirectDroppingSearch(req, SEEDED_HOME_PATH);
    }

    if (isSeededWorkspaceEntrypoint(pathname)) {
      return redirectPreservingSearch(req, SEEDED_WORKSPACE_PATH);
    }

    return NextResponse.next();
  }

  if (isBetterAuthEnabled()) {
    return routeBetterAuthRequest(req);
  }

  return NextResponse.next();
}

/**
 * Tells the page which session its document was served for, as a short
 * fingerprint in a readable cookie (see `session-tag.ts`). It is set only when
 * it changes and removed when the request carries no session, so most
 * responses are untouched. No part of the token is in it.
 */
async function applySessionTag(
  req: NextRequest,
  response: NextResponse,
): Promise<NextResponse> {
  const { pathname } = req.nextUrl;
  if (
    req.method !== 'GET' ||
    pathname === '/v1' ||
    pathname.startsWith('/v1/') ||
    pathname.startsWith('/api/')
  ) {
    return response;
  }

  const sessionValue =
    getBetterAuthSessionCookie(req) ??
    // The Playwright build has no Better Auth cookie; its mock session is the
    // `__session` cookie.
    (isPlaywrightBypassRequest(req)
      ? (req.cookies.get('__session')?.value ?? null)
      : null);
  const currentTag = req.cookies.get(SESSION_TAG_COOKIE_NAME)?.value ?? null;

  if (!sessionValue) {
    if (currentTag !== null) {
      response.cookies.delete(SESSION_TAG_COOKIE_NAME);
    }
    return response;
  }

  const tag = await computeSessionTag(sessionValue);
  if (tag !== currentTag) {
    response.cookies.set(SESSION_TAG_COOKIE_NAME, tag, {
      httpOnly: false,
      path: '/',
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    });
  }
  return response;
}

export async function proxy(req: NextRequest): Promise<NextResponse> {
  return applySessionTag(req, await routeRequest(req));
}

export default proxy;

export const config = {
  matcher: [
    {
      source:
        '/((?!_next|serwist(?:/|$)|v1(?:/|$)|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|xml|txt)).*)',
      // Router prefetches fetch the prerendered route shell, which is the same
      // cached file for every visitor and carries no tenant data. Sending them
      // through the proxy turned each one into a function invocation: a page
      // fires dozens on load, they queued for 1-2s on production, and a click
      // waited behind them. Navigations and full loads still run the proxy.
      missing: [{ type: 'header', key: 'next-router-prefetch' }],
    },
    // Prefetches of the paths the proxy redirects (the root, `/settings`,
    // bare module paths and API-namespace-poisoned paths) still run it, so a
    // prefetch never caches a page the click would have been redirected away
    // from. Keep in sync with BRAND_SCOPED_PREFIXES / ORG_SCOPED_PREFIXES;
    // proxy.test.ts checks every one.
    {
      source: '/',
      has: [{ type: 'header', key: 'next-router-prefetch' }],
    },
    {
      source:
        '/(ads|analytics|agent|library|automation|overview|publishing|discovery|playground|storyboard|turbo|motion|clipper|editor|workspace|settings)(.*)',
      has: [{ type: 'header', key: 'next-router-prefetch' }],
    },
    '/(api|trpc)(.*)',
  ],
};
