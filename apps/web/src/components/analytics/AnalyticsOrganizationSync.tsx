'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { useAuthUser } from '@/hooks/auth/use-auth-user';
import {
  captureAnalyticsPageview,
  clearAnalyticsOrganization,
  identifyAnalyticsOrganization,
  identifyAnalyticsUser,
  isAnalyticsEnabled,
} from '@/lib/analytics';
import { resolveAnalyticsApp } from '@/lib/analytics/analytics-app';
import { buildAnalyticsIdentity } from '@/lib/analytics/analytics-identity';
import { setSentryAccountContext } from '@/lib/analytics/sentry-context';

function EnabledAnalyticsOrganizationSync() {
  const { isLoaded: isAuthLoaded, user } = useAuthUser();
  const { isBrandScopeResolved, organizationId } = useBrand();
  const pathname = usePathname();
  const pageviewKey = `${user?.id ?? 'anonymous'}:${organizationId || 'no-organization'}:${pathname}`;
  const identityEmail = user?.primaryEmailAddress?.emailAddress ?? null;
  const identityName = user?.fullName ?? null;

  // use-effect-audit: ignore reports to analytics, an external system
  useEffect(() => {
    if (!isAuthLoaded) {
      return;
    }

    if (!user?.id) {
      return;
    }

    identifyAnalyticsUser(
      buildAnalyticsIdentity(
        {
          fullName: identityName,
          id: user.id,
          primaryEmailAddress: { emailAddress: identityEmail },
        },
        organizationId || undefined,
      ),
    );
  }, [identityEmail, identityName, isAuthLoaded, organizationId, user?.id]);

  // use-effect-audit: ignore reports to analytics, an external system
  useEffect(() => {
    if (!(isAuthLoaded && user?.id)) {
      return;
    }

    if (!isBrandScopeResolved) {
      return;
    }

    if (organizationId) {
      identifyAnalyticsOrganization(organizationId);
      return;
    }

    clearAnalyticsOrganization();
  }, [isAuthLoaded, isBrandScopeResolved, organizationId, user?.id]);

  // use-effect-audit: ignore reports to analytics, an external system
  useEffect(() => {
    if (!(isAuthLoaded && user?.id && isBrandScopeResolved)) {
      return;
    }

    captureAnalyticsPageview(pageviewKey, {
      app: resolveAnalyticsApp(pathname),
    });
  }, [isAuthLoaded, isBrandScopeResolved, pageviewKey, pathname, user?.id]);

  // Tag Sentry issues with the same person and organization PostHog sees.
  // use-effect-audit: ignore reports the account scope to Sentry
  useEffect(() => {
    if (!(isAuthLoaded && isBrandScopeResolved)) {
      return;
    }

    setSentryAccountContext({
      organizationId: organizationId || undefined,
      userId: user?.id,
    });
  }, [isAuthLoaded, isBrandScopeResolved, organizationId, user?.id]);

  return null;
}

/** Synchronize authenticated scope before each protected route pageview. */
export default function AnalyticsOrganizationSync() {
  return isAnalyticsEnabled() ? <EnabledAnalyticsOrganizationSync /> : null;
}
