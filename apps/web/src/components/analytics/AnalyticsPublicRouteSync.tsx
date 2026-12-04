'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { useAuthUser } from '@/hooks/auth/use-auth-user';
import {
  captureAnalyticsPageview,
  clearAnalyticsOrganization,
  ensureAnalyticsAnonymous,
  identifyAnalyticsUser,
  isAnalyticsEnabled,
} from '@/lib/analytics';
import { ANALYTICS_APP_PUBLIC } from '@/lib/analytics/analytics-app';
import { buildAnalyticsIdentity } from '@/lib/analytics/analytics-identity';
import { setSentryAccountContext } from '@/lib/analytics/sentry-context';

function EnabledAnalyticsPublicRouteSync() {
  const { isLoaded: isAuthLoaded, user } = useAuthUser();
  const pathname = usePathname();
  const isLogoutRoute = pathname === APP_ROUTES.LOGOUT;
  const pageviewKey = `${user?.id ?? 'anonymous'}:public:${pathname}`;
  const identityEmail = user?.primaryEmailAddress?.emailAddress ?? null;
  const identityName = user?.fullName ?? null;

  // use-effect-audit: ignore reports to analytics, an external system
  useEffect(() => {
    if (!isAuthLoaded || isLogoutRoute) {
      return;
    }

    if (user?.id) {
      identifyAnalyticsUser(
        buildAnalyticsIdentity({
          fullName: identityName,
          id: user.id,
          primaryEmailAddress: { emailAddress: identityEmail },
        }),
      );
      clearAnalyticsOrganization();
      return;
    }

    ensureAnalyticsAnonymous();
  }, [identityEmail, identityName, isAuthLoaded, isLogoutRoute, user?.id]);

  // use-effect-audit: ignore reports to analytics, an external system
  useEffect(() => {
    if (!isAuthLoaded || isLogoutRoute) {
      return;
    }

    captureAnalyticsPageview(pageviewKey, { app: ANALYTICS_APP_PUBLIC });
  }, [isAuthLoaded, isLogoutRoute, pageviewKey]);

  // use-effect-audit: ignore reports the account scope to Sentry
  useEffect(() => {
    if (isAuthLoaded && !isLogoutRoute) {
      setSentryAccountContext({ userId: user?.id });
    }
  }, [isAuthLoaded, isLogoutRoute, user?.id]);

  return null;
}

/** Synchronize account scope before pageviews on public auth/callback routes. */
export default function AnalyticsPublicRouteSync() {
  return isAnalyticsEnabled() ? <EnabledAnalyticsPublicRouteSync /> : null;
}
