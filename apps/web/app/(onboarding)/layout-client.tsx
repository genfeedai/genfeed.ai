'use client';

import { BrandProvider } from '@contexts/user/brand-context/brand-provider';
import { UserProvider } from '@contexts/user/user-context/user-context';
import { claimSignedOutMessage } from '@genfeedai/agent/stores/signed-out-message.store';
import type { LayoutProps } from '@props/layout/layout.props';
import ApiStatusProvider from '@providers/api-status/api-status.provider';
import ThemePreferenceSync from '@providers/theme-sync/theme-preference-sync';
import { ErrorBoundary } from '@ui/display/error-boundary/ErrorBoundary';
import { ErrorFallback } from '@ui/error/ErrorFallback';
import { useTranslations } from 'next-intl';
import { Suspense, useLayoutEffect } from 'react';
import AnalyticsOrganizationSync from '@/components/analytics/AnalyticsOrganizationSync';
import ConsentSlot from '@/components/consent/ConsentSlot';
import ImpersonationBanner from '@/components/layouts/protected/impersonation-banner';
import { FeatureFlagProvider } from '@/hooks/feature-flags/provider';
import { notifyPlatformFlagsChanged } from '@/lib/platform-flags/platform-flags-sync';
import { usePlatformFlags } from '@/lib/platform-flags/use-platform-flags';
import { ProtectedAuthGate } from '@/providers/protected-providers/protected-providers';
import OnboardingShellFallback from './onboarding/components/onboarding-shell-fallback';
import OnboardingFunnelAnalytics from './onboarding-funnel-analytics';

export default function OnboardingSetupLayout({ children }: LayoutProps) {
  const translate = useTranslations('common.onboarding.error');
  const translateUnavailable = useTranslations(
    'pages.platformFlags.unavailable',
  );
  // Admin flags (#5468): onboarding routes by the `agent` module flag, so it
  // waits for the first read rather than routing on the all-on default.
  const {
    flags: platformFlags,
    isReady: isPlatformFlagsReady,
    isUnavailable: isPlatformFlagsUnavailable,
  } = usePlatformFlags();

  // Before the composer opens or onboarding replaces the address.
  useLayoutEffect(() => {
    claimSignedOutMessage(window.location.search);
  }, []);

  const content = !isPlatformFlagsReady ? (
    isPlatformFlagsUnavailable ? (
      <main className="flex min-h-full w-full items-center justify-center bg-background px-4 py-10 sm:px-6">
        <ErrorFallback
          title={translateUnavailable('title')}
          description={translateUnavailable('description')}
          resetErrorBoundary={notifyPlatformFlagsChanged}
          data-testid="platform-flags-unavailable"
        />
      </main>
    ) : (
      <OnboardingShellFallback />
    )
  ) : (
    <FeatureFlagProvider defaults={platformFlags}>
      <ApiStatusProvider>
        <UserProvider>
          <BrandProvider>
            <ThemePreferenceSync />
            <ErrorBoundary
              presentation="inline"
              title={translate('title')}
              description={translate('description')}
            >
              <Suspense fallback={null}>
                <AnalyticsOrganizationSync />
                <OnboardingFunnelAnalytics />
              </Suspense>
              {children}
            </ErrorBoundary>
          </BrandProvider>
        </UserProvider>
      </ApiStatusProvider>
    </FeatureFlagProvider>
  );

  return (
    <div className="flex h-dvh flex-col">
      {/* An operator impersonating a member who has not finished onboarding
          lands here, so the exit must exist on these routes too. The page
          scrolls inside the frame so the banner never pushes it off screen. */}
      <ImpersonationBanner />
      <ConsentSlot />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ProtectedAuthGate fallback={<OnboardingShellFallback />}>
          {content}
        </ProtectedAuthGate>
      </div>
    </div>
  );
}
