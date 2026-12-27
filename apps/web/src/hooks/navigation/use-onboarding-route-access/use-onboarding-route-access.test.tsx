// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useOnboardingRouteAccess } from './use-onboarding-route-access';

const state = vi.hoisted(() => ({
  isSingleStep: true,
  accountType: 'CREATOR',
  steps: [] as string[],
  hasBilling: false,
  needsOnboarding: true,
  isOnboardingCompleted: false,
  isTrialUsedUp: false,
  isSubscribed: false,
  isSuperAdmin: false,
  hasBrand: true,
  hasNoAssignedBrand: false,
}));
vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({
    useHasNoAssignedBrand: () => state.hasNoAssignedBrand,
    useIsBrandAssignmentPending: () => false,
  }),
);
vi.mock('@genfeedai/config/deployment', () => ({
  hasSingleStepOnboarding: () => state.isSingleStep,
}));
vi.mock('@genfeedai/config/license', () => ({
  hasOrganizationBillingHint: () => state.hasBilling,
}));
vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  () => ({
    useAccessState: () => ({
      accessState: {},
      needsOnboarding: state.needsOnboarding,
      isLoading: false,
      isSubscribed: state.isSubscribed,
      isSuperAdmin: state.isSuperAdmin,
      isTrialUsedUp: state.isTrialUsedUp,
    }),
  }),
);
vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useCurrentUser: () => ({
    currentUser: {
      id: 'user-1',
      isOnboardingCompleted: state.isOnboardingCompleted,
      onboardingStepsCompleted: state.steps,
    },
    isLoading: false,
  }),
}));
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    selectedBrand: state.hasBrand
      ? { organization: { slug: 'acme', accountType: state.accountType } }
      : undefined,
    brands: [],
  }),
}));
vi.mock('@genfeedai/helpers/auth/auth.helper', () => ({
  getPlaywrightAuthState: () => null,
}));
vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ isLoaded: true, isSignedIn: true }),
}));
describe('onboarding route access', () => {
  beforeEach(() => {
    state.isSingleStep = true;
    state.accountType = 'CREATOR';
    state.steps = [];
    state.hasBilling = false;
    state.needsOnboarding = true;
    state.isOnboardingCompleted = false;
    state.isTrialUsedUp = false;
    state.isSubscribed = false;
    state.isSuperAdmin = false;
    state.hasBrand = true;
    state.hasNoAssignedBrand = false;
  });
  it('allows the onboarding page before the brand step is complete', () => {
    const { result } = renderHook(() =>
      useOnboardingRouteAccess('/onboarding/brand'),
    );
    expect(result.current).toEqual({ canRender: true, redirectTarget: null });
  });
  it('sends first-run workspace access to the onboarding page', () => {
    const { result } = renderHook(() =>
      useOnboardingRouteAccess('/acme/brand/workspace'),
    );
    expect(result.current.redirectTarget).toBe('/onboarding/brand');
  });
  it('lets a member without a brand in instead of sending them to brand setup', () => {
    state.hasNoAssignedBrand = true;
    for (const path of ['/acme/~/settings/members', '/acme/~/agent']) {
      const { result } = renderHook(() => useOnboardingRouteAccess(path));
      expect(result.current).toEqual({ canRender: true, redirectTarget: null });
    }
  });
  it('resumes experts at positioning after the brand step', () => {
    state.accountType = 'EXPERT';
    state.steps = ['brand'];
    const { result } = renderHook(() =>
      useOnboardingRouteAccess('/acme/brand/workspace'),
    );
    expect(result.current.redirectTarget).toBe('/onboarding/positioning');
  });
  it('preserves the classic wizard on Desktop', () => {
    state.isSingleStep = false;
    const { result } = renderHook(() =>
      useOnboardingRouteAccess('/acme/brand/workspace'),
    );
    expect(result.current.redirectTarget).toBe('/onboarding/brand');
  });
  describe('unsubscribed org with billing on, onboarding done and no generating credits left', () => {
    beforeEach(() => {
      state.hasBilling = true;
      state.needsOnboarding = false;
      state.isOnboardingCompleted = true;
      state.isTrialUsedUp = true;
    });
    const readablePaths = [
      '/acme/brand/library/assets',
      '/acme/brand/studio/generate',
      '/acme/~/library/assets',
    ];
    it('keeps every route reachable on the single-step surface', () => {
      for (const path of readablePaths) {
        const { result } = renderHook(() => useOnboardingRouteAccess(path));
        expect(result.current).toEqual({
          canRender: true,
          redirectTarget: null,
        });
      }
    });
    it('keeps every route reachable on Desktop too', () => {
      state.isSingleStep = false;
      for (const path of readablePaths) {
        const { result } = renderHook(() => useOnboardingRouteAccess(path));
        expect(result.current).toEqual({
          canRender: true,
          redirectTarget: null,
        });
      }
    });
    it('keeps every route reachable for an org without brands', () => {
      state.hasBrand = false;
      const { result } = renderHook(() =>
        useOnboardingRouteAccess('/acme/~/library/assets'),
      );
      expect(result.current.redirectTarget).toBeNull();
    });
  });
  it('never paywalls mid-onboarding, even with no credits and billing on', () => {
    state.hasBilling = true;
    const onboarding = renderHook(() =>
      useOnboardingRouteAccess('/onboarding/brand'),
    );
    expect(onboarding.result.current).toEqual({
      canRender: true,
      redirectTarget: null,
    });
    const workspace = renderHook(() =>
      useOnboardingRouteAccess('/acme/brand/workspace'),
    );
    expect(workspace.result.current.redirectTarget).toBe('/onboarding/brand');
  });
});
