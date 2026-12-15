'use client';

import {
  hasSingleStepOnboarding,
  isCloudDeployment,
} from '@genfeedai/config/deployment';
import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { getBrandOrganizationAccountType } from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import { useCurrentUser } from '@genfeedai/contexts/user/user-context/user-context';
import { MemberRole } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  getResumeStep,
  ONBOARDING_STEPS,
  resolveForcedOnboardingHref,
} from '@genfeedai/contracts/constants';
import { getPlaywrightAuthState } from '@genfeedai/helpers/auth/auth.helper';
import { useAuthIdentity } from '@genfeedai/hooks/auth/use-auth-identity/use-auth-identity';
import { useMemo } from 'react';

export function useOnboardingRouteAccess(pathname: string) {
  const { isLoaded: isAuthLoaded, isSignedIn } = useAuthIdentity();
  const playwrightAuth = getPlaywrightAuthState();
  const effectiveIsAuthLoaded =
    isAuthLoaded || playwrightAuth?.isLoaded === true;
  const effectiveIsSignedIn = isSignedIn || playwrightAuth?.isSignedIn === true;
  const { currentUser, isLoading: isUserLoading } = useCurrentUser();
  const {
    accessState,
    isLoading: isAccessStateLoading,
    isSubscribed,
    isSuperAdmin,
    needsOnboarding,
  } = useAccessState();
  const { selectedBrand, brands, isBrandScopeResolved } = useBrand();
  const hasNoBrandAccess =
    isCloudDeployment() &&
    isBrandScopeResolved &&
    brands.length === 0 &&
    Boolean(accessState?.memberRole) &&
    accessState?.memberRole !== MemberRole.OWNER &&
    accessState?.memberRole !== MemberRole.ADMIN;
  const brand = selectedBrand ?? brands[0];
  const isOnboardingRoute = pathname.startsWith(APP_ROUTES.ONBOARDING.ROOT);

  const redirectTarget = useMemo(() => {
    if (!effectiveIsAuthLoaded) {
      return null;
    }

    if (!effectiveIsSignedIn) {
      return APP_ROUTES.LOGIN;
    }

    if (isUserLoading || isAccessStateLoading || !currentUser) {
      return null;
    }

    // Single-page onboarding. Waiting on accessState here deadlocks first-login
    // users whose brand context has not resolved an organizationId yet — the
    // access query never enables, this guard spins forever, and the page never
    // mounts.
    if (!accessState) {
      return null;
    }

    if (hasNoBrandAccess) return null;

    if (needsOnboarding) {
      if (currentUser.isOnboardingCompleted === true) {
        return null;
      }

      if (isOnboardingRoute) {
        return null;
      }

      if (hasSingleStepOnboarding()) {
        const href = resolveForcedOnboardingHref({
          accountType: getBrandOrganizationAccountType(brand),
          completedSteps: currentUser.onboardingStepsCompleted,
          hasSingleStepOnboarding: true,
        });
        return pathname === href || pathname.startsWith(`${href}/`)
          ? null
          : href;
      }

      if (isSuperAdmin || isSubscribed) {
        return null;
      }

      const completedSteps = currentUser.onboardingStepsCompleted ?? [];
      const hasCompletedAllOnboardingSteps = ONBOARDING_STEPS.every((step) =>
        completedSteps.includes(step),
      );

      if (hasCompletedAllOnboardingSteps) {
        return APP_ROUTES.ONBOARDING.SUMMARY;
      }

      const resumeStep = getResumeStep(currentUser.onboardingStepsCompleted);
      return `${APP_ROUTES.ONBOARDING.ROOT}/${resumeStep}`;
    }

    // Funnel: signup -> onboarding (above) -> the app. Running out of credits
    // never locks routes: Library, Brand Kit and settings stay readable so the
    // org can see what it made. Credit-spending actions are refused by the API
    // and answered with the credits prompt (ModalEnum.CREDITS_REQUIRED).
    return null;
  }, [
    accessState,
    hasNoBrandAccess,
    brand,
    pathname,
    currentUser,
    effectiveIsAuthLoaded,
    effectiveIsSignedIn,
    isAccessStateLoading,
    isOnboardingRoute,
    isSubscribed,
    isSuperAdmin,
    isUserLoading,
    needsOnboarding,
  ]);

  const canRenderWithoutAccessState = hasSingleStepOnboarding();

  const canRender = !(
    !effectiveIsAuthLoaded ||
    isUserLoading ||
    isAccessStateLoading ||
    !currentUser ||
    redirectTarget ||
    (!accessState && !canRenderWithoutAccessState)
  );

  return { canRender, redirectTarget };
}
