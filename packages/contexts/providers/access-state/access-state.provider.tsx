'use client';

import { isSaaS } from '@genfeedai/config/deployment';
import { hasOrganizationBillingHint } from '@genfeedai/config/license';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { SubscriptionStatus } from '@genfeedai/contracts';
import { getPlaywrightAuthState } from '@genfeedai/helpers/auth/auth.helper';
import { useAuthIdentity } from '@genfeedai/hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import type { LayoutProps } from '@genfeedai/props/layout/layout.props';
import {
  type AccessBootstrapState,
  AuthService,
} from '@genfeedai/services/auth/auth.service';
import { UsersService } from '@genfeedai/services/organization/users.service';
import {
  buildProtectedBootstrapCacheKey,
  clearClientProtectedBootstrapCache,
  loadClientProtectedBootstrap,
} from '@providers/protected-bootstrap/client-protected-bootstrap';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, use, useCallback, useMemo } from 'react';

export interface AccessStateContextValue {
  accessState: AccessBootstrapState | null;
  isLoading: boolean;
  refreshAccessState: () => Promise<void>;
  isSuperAdmin: boolean;
  isSubscribed: boolean;
  hasPaygCredits: boolean;
  canAccessApp: boolean;
  needsOnboarding: boolean;
  /**
   * Trial used up: billing on, no subscription, not a super admin, onboarding
   * done, and either the balance cannot pay for one default image
   * (`accessState.canAffordDefaultGeneration === false`) or the 3-day free
   * trial is over for an organization that never paid
   * (`accessState.isTrialExpired`, see `trialEndsAt`). Routes stay reachable;
   * the shell shows the upgrade state, and a generation is refused by the API
   * and answered with the credits prompt.
   */
  isTrialUsedUp: boolean;
  /**
   * First-asset unlock gate (cloud SaaS only). True while the org has not yet
   * generated its first asset and this user has not dismissed the gate — the
   * signal the nav/overlay use to render the locked/teaser state.
   */
  isAssetGateLocked: boolean;
  /** Persist the per-user "explore anyway" escape hatch and unlock immediately. */
  dismissAssetGate: () => Promise<void>;
}

const AccessStateContext = createContext<AccessStateContextValue | undefined>(
  undefined,
);

const ACCESS_STATE_CACHE_TTL_MS = 60_000;

interface AccessStateProviderProps extends LayoutProps {
  hasInitialBootstrap?: boolean;
  initialAccessState?: AccessBootstrapState | null;
}

export function AccessStateProvider({
  children,
  hasInitialBootstrap = false,
  initialAccessState = null,
}: AccessStateProviderProps) {
  const {
    isLoaded: isAuthLoaded,
    isSignedIn,
    orgId,
    userId,
  } = useAuthIdentity();
  const { brandId, organizationId } = useBrand();
  const playwrightAuth = getPlaywrightAuthState();
  const effectiveIsAuthLoaded =
    isAuthLoaded || playwrightAuth?.isLoaded === true;
  const effectiveIsSignedIn = isSignedIn || playwrightAuth?.isSignedIn === true;
  const effectiveUserId = userId ?? playwrightAuth?.userId ?? null;

  const getAuthService = useAuthedService((token: string) =>
    AuthService.getInstance(token),
  );
  const getUsersService = useAuthedService((token: string) =>
    UsersService.getInstance(token),
  );
  const queryClient = useQueryClient();
  const initialDataUpdatedAt = useMemo(() => Date.now(), []);

  const shouldFetch =
    effectiveIsAuthLoaded && effectiveIsSignedIn && !!effectiveUserId;
  const effectiveOrgId = orgId ?? playwrightAuth?.orgId ?? null;
  const clientBootstrapCacheKey =
    shouldFetch && effectiveUserId
      ? buildProtectedBootstrapCacheKey({
          organizationId: effectiveOrgId,
          userId: effectiveUserId,
        })
      : undefined;

  const accessStateQueryKey = useMemo(
    () => [
      'access-state',
      brandId,
      organizationId,
      effectiveUserId,
      effectiveOrgId,
    ],
    [brandId, organizationId, effectiveUserId, effectiveOrgId],
  );

  const {
    data: accessState = null,
    isLoading,
    refetch,
  } = useQuery<AccessBootstrapState | null>({
    enabled: shouldFetch,
    initialData: hasInitialBootstrap ? initialAccessState : undefined,
    initialDataUpdatedAt: hasInitialBootstrap
      ? initialDataUpdatedAt
      : undefined,
    // The brand and organization ids resolve after the first render, and each
    // one changes the key. The bootstrap itself is cached per user and
    // organization (`clientBootstrapCacheKey`), so keep what is on screen for
    // the same user and organization instead of dropping to "no access state"
    // (Admin leaving the rail, then returning) until the refetch answers.
    placeholderData: (previousData, previousQuery) => {
      const previousKey = previousQuery?.queryKey;

      return previousKey?.[3] === effectiveUserId &&
        previousKey?.[4] === effectiveOrgId
        ? previousData
        : undefined;
    },
    queryFn: async () => {
      if (!shouldFetch) {
        return null;
      }

      const bootstrap = await loadClientProtectedBootstrap(
        clientBootstrapCacheKey,
        getAuthService,
      );

      return bootstrap?.accessState ?? null;
    },
    queryKey: accessStateQueryKey,
    staleTime: ACCESS_STATE_CACHE_TTL_MS,
  });

  const isSuperAdmin = accessState?.isSuperAdmin === true;
  const isSubscribed =
    accessState?.subscriptionStatus === SubscriptionStatus.ACTIVE ||
    accessState?.subscriptionStatus === SubscriptionStatus.TRIALING;
  const hasPaygCredits =
    (accessState?.creditsBalance ?? 0) > 0 ||
    accessState?.hasEverHadCredits === true;
  const needsOnboarding = accessState?.isOnboardingCompleted !== true;
  const canAccessApp = isSuperAdmin || isSubscribed;
  const isTrialUsedUp =
    hasOrganizationBillingHint() &&
    !isSuperAdmin &&
    !isSubscribed &&
    !needsOnboarding &&
    (accessState?.canAffordDefaultGeneration === false ||
      accessState?.isTrialExpired === true);

  // First-asset unlock gate. SaaS-only (isSaaS excludes cloud-connected Desktop);
  // super-admins bypass. Fail-open: locked ONLY when both flags are explicitly
  // false and access state is loaded — a still-loading or older cached payload
  // missing these keys must render children, never flash the locked overlay.
  const isAssetGateLocked =
    isSaaS() &&
    !isSuperAdmin &&
    !isLoading &&
    accessState != null &&
    accessState.hasGeneratedFirstAsset === false &&
    accessState.hasDismissedAssetGate === false;

  const refreshAccessState = useCallback(async () => {
    await refetch();
  }, [refetch]);

  const dismissAssetGate = useCallback(async () => {
    // Unlock the UI immediately, independent of the ~60s client bootstrap cache
    // and the API's Redis cache TTL.
    queryClient.setQueryData<AccessBootstrapState | null>(
      accessStateQueryKey,
      (previous) =>
        previous ? { ...previous, hasDismissedAssetGate: true } : previous,
    );

    try {
      const usersService = await getUsersService();
      await usersService.dismissAssetGate();
    } finally {
      // Bust the stale client bootstrap snapshot so the reconciling refetch
      // reads the server's now-updated (and Redis-invalidated) payload rather
      // than re-serving the old locked one and clobbering the optimistic update.
      clearClientProtectedBootstrapCache();
      await refetch();
    }
  }, [accessStateQueryKey, getUsersService, queryClient, refetch]);

  const value = useMemo<AccessStateContextValue>(
    () => ({
      accessState,
      canAccessApp,
      dismissAssetGate,
      hasPaygCredits,
      isAssetGateLocked,
      isLoading,
      isSubscribed,
      isSuperAdmin,
      isTrialUsedUp,
      needsOnboarding,
      refreshAccessState,
    }),
    [
      accessState,
      canAccessApp,
      dismissAssetGate,
      hasPaygCredits,
      isAssetGateLocked,
      isLoading,
      isSubscribed,
      isSuperAdmin,
      isTrialUsedUp,
      needsOnboarding,
      refreshAccessState,
    ],
  );

  return (
    <AccessStateContext.Provider value={value}>
      {children}
    </AccessStateContext.Provider>
  );
}

export function useAccessState(): AccessStateContextValue {
  const context = use(AccessStateContext);

  if (!context) {
    throw new Error(
      'useAccessState must be used within an AccessStateProvider.',
    );
  }

  return context;
}
