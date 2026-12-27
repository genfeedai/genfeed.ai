// @vitest-environment jsdom

import { MemberRole } from '@genfeedai/contracts';
import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Loading = 'access' | 'brands';

/** What the browser has loaded, for a member who was just invited. */
const state = vi.hoisted(() => ({
  hasFailedAccess: false,
  isOnboardingCompleted: false,
  loading: new Set<string>(),
  pathname: '/',
  role: 'user' as string,
  visited: [] as string[],
}));

const brandContext = vi.hoisted(() => () => ({
  useBrand: () => ({
    brands: [],
    isBrandScopeResolved: !state.loading.has('brands'),
    isReady: true,
    organizationId: 'org-1',
    refreshBrands: vi.fn(),
    selectedBrand: undefined,
  }),
}));
const userContext = vi.hoisted(() => () => ({
  useCurrentUser: () => ({
    currentUser: {
      id: 'user-1',
      isOnboardingCompleted: state.isOnboardingCompleted,
      onboardingStepsCompleted: [],
    },
    isLoading: false,
  }),
}));
const accessContext = vi.hoisted(() => () => ({
  useAccessState: () => {
    const isLoading = state.loading.has('access');
    return {
      accessState:
        isLoading || state.hasFailedAccess
          ? null
          : { memberRole: state.role, organizationId: 'org-1' },
      isLoading,
      isSubscribed: false,
      isSuperAdmin: false,
      needsOnboarding: !state.isOnboardingCompleted,
    };
  },
}));

vi.mock('@contexts/user/brand-context/brand-context', brandContext);
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', brandContext);
vi.mock('@contexts/user/user-context/user-context', userContext);
vi.mock('@genfeedai/contexts/user/user-context/user-context', userContext);
vi.mock('@providers/access-state/access-state.provider', accessContext);
vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  accessContext,
);
vi.mock('@genfeedai/helpers/auth/auth.helper', () => ({
  getPlaywrightAuthState: () => null,
}));
vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ isLoaded: true, isSignedIn: true }),
}));
vi.mock('@/hooks/ui/use-is-desktop-client/use-is-desktop-client', () => ({
  useIsDesktopClient: () => false,
}));
vi.mock('@/components/shell/use-home-app', () => ({
  useHomeApp: () => ({
    appId: 'agent',
    isResolved: true,
    resolveHref: (orgSlug: string) => `/${orgSlug}/~/agent`,
  }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgHref: (path: string) => path, orgSlug: 'acme' }),
}));
vi.mock('@hooks/navigation/use-settings-href', () => ({
  useSettingsHref: () => () => '/acme?settings=1',
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('next/navigation', () => {
  const router = {
    push: vi.fn(),
    replace: (href: string) => {
      state.visited.push(href);
    },
  };
  return {
    usePathname: () => state.pathname,
    useRouter: () => router,
    useSearchParams: () => new URLSearchParams(),
  };
});

const { default: OnboardingGuard } = await import(
  '@/components/guards/onboarding/OnboardingGuard'
);
const { default: NoAssignedBrandState } = await import(
  '@/components/states/NoAssignedBrandState'
);
const { useHasNoAssignedBrand } = await import(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand'
);
const { isProtectedBrandContentRoute } = await import(
  '@/components/layouts/protected/protected-route-kind'
);
const { default: ProtectedRootResolver } = await import(
  './root-resolver-client'
);
const { default: OrgLandingContent } = await import(
  './[orgSlug]/org-landing-content'
);

/** The page slot of the app layout: the notice, or the guarded page. */
function PageSlot({ children }: { children: ReactNode }) {
  return useHasNoAssignedBrand() &&
    isProtectedBrandContentRoute(state.pathname) ? (
    <NoAssignedBrandState />
  ) : (
    <OnboardingGuard>{children}</OnboardingGuard>
  );
}

const page = () => (
  <PageSlot>
    {state.pathname === '/' ? <ProtectedRootResolver /> : <OrgLandingContent />}
  </PageSlot>
);

/** Opens `path` and lets the data arrive in the given order. */
async function open(path: string, order: Loading[] = []) {
  state.pathname = path;
  state.loading = new Set(order);
  const view = render(page());
  for (const loaded of order) {
    state.loading.delete(loaded);
    await act(async () => view.rerender(page()));
  }
}

describe('the start pages for a member without a brand', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', 'true');
    vi.stubEnv('NEXT_PUBLIC_DESKTOP_SHELL', undefined);
    state.hasFailedAccess = false;
    state.isOnboardingCompleted = false;
    state.role = MemberRole.USER;
    state.visited = [];
  });

  const orders: Loading[][] = [[], ['brands', 'access'], ['access', 'brands']];
  it.each(
    ['/', '/acme'].flatMap((path) =>
      [false, true].flatMap((isOnboarded) =>
        orders.map((order) => ({
          isOnboarded,
          order,
          path,
          title: order.length > 0 ? order.join(' then ') : 'at once',
        })),
      ),
    ),
  )(
    'end on the notice from $path (onboarded: $isOnboarded, loaded: $title)',
    async ({ isOnboarded, order, path }) => {
      state.isOnboardingCompleted = isOnboarded;

      await open(path, order);

      expect(screen.getByText('No brand is assigned to you')).toBeTruthy();
      expect(state.visited).toEqual([]);
    },
  );

  it.each(['/', '/acme'])(
    'send nobody from %s to brand setup when the role could not be loaded',
    async (path) => {
      state.hasFailedAccess = true;

      await open(path, ['brands']);

      expect(state.visited).toEqual([]);
    },
  );

  it.each(
    ['/', '/acme'].flatMap((path) =>
      [MemberRole.OWNER, MemberRole.ADMIN].map((role) => ({ path, role })),
    ),
  )('still send an $role from $path to brand setup', async ({ path, role }) => {
    state.role = role;

    await open(path, ['brands', 'access']);

    expect(state.visited.at(-1)).toBe('/onboarding/brand');
  });
});
