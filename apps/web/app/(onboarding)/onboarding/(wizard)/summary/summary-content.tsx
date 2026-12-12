'use client';

import CurrentBadge, {
  CURRENT_RING,
} from '@app/(onboarding)/onboarding/components/current-badge';
import { useCurrentUser } from '@contexts/user/user-context/user-context';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  getConnectorsLandingPath,
} from '@genfeedai/contracts/constants';
import type { OnboardingAccessMode } from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useGsapTimeline } from '@hooks/ui/use-gsap-entrance';
import { AuthService } from '@services/auth/auth.service';
import { logger } from '@services/core/logger.service';
import type { InstallReadinessResponse } from '@services/onboarding/onboarding.service';
import { UsersService } from '@services/organization/users.service';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { ArrowLeft, ArrowUpRight, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type MouseEvent, useMemo, useState } from 'react';
import { useInstallReadiness } from '@/hooks/data/onboarding/use-install-readiness/use-install-readiness';
import {
  buildGenfeedCloudSignupUrl,
  buildOnboardingAccessSettingsPatch,
  formatSubscriptionStatusLabel,
  formatSubscriptionTierLabel,
  ONBOARDING_STORAGE_KEYS,
} from '@/lib/onboarding/onboarding-access.util';

const TIMELINE_STEPS = [
  {
    duration: 0.8,
    from: { opacity: 0, y: 20 },
    selector: '.step-badge',
  },
  {
    duration: 1,
    from: { opacity: 0, y: 30 },
    offset: '-=0.4',
    selector: '.step-headline',
  },
  {
    duration: 0.8,
    from: { opacity: 0, y: 20 },
    offset: '-=0.5',
    selector: '.step-description',
  },
  {
    duration: 0.6,
    from: { opacity: 0, y: 30 },
    offset: '-=0.3',
    selector: '.summary-card',
    stagger: 0.08,
  },
];

function formatSelectedAccessLabel(
  readiness: InstallReadinessResponse,
): string {
  if (readiness.access.selectedMode === 'cloud') {
    return 'Genfeed Cloud selected';
  }

  if (readiness.access.selectedMode === 'byok') {
    return 'BYOK selected';
  }

  if (readiness.access.selectedMode === 'server') {
    return 'Server defaults selected';
  }

  if (readiness.access.runtimeMode === 'byok') {
    const configuredProviders =
      readiness.access.byokConfiguredProviders.join(', ');

    return configuredProviders
      ? `BYOK currently active for ${configuredProviders}`
      : 'BYOK currently active';
  }

  return readiness.access.serverDefaultsReady
    ? 'Server defaults first, BYOK optional'
    : 'No server defaults detected yet';
}

export default function SummaryContent() {
  const translate = useTranslations('pages.onboarding');

  const sectionRef = useGsapTimeline<HTMLDivElement>({ steps: TIMELINE_STEPS });
  const { currentUser } = useCurrentUser();
  const getUsersService = useAuthedService((token: string) =>
    UsersService.getInstance(token),
  );
  const { push } = useRouter();
  const [pendingMode, setPendingMode] = useState<OnboardingAccessMode | null>(
    null,
  );
  const {
    isLoading: isLoadingReadiness,
    markAccessModeSaved,
    readiness,
  } = useInstallReadiness();
  // In billing-enabled (cloud/SaaS) deployments, surface the user's real
  // subscription tier and credit balance so a replayed summary reflects what
  // they already have instead of a blank or OSS-only view.
  const isBillingShown = readiness.ui.showBilling;
  const billingQuery = useAuthedQuery({
    enabled: isBillingShown,
    queryFn: async (service) => {
      try {
        const bootstrap = await service.getBootstrap();
        return bootstrap.access;
      } catch (billingError) {
        logger.error(
          'Failed to load billing state for onboarding summary',
          billingError,
        );
        throw billingError;
      }
    },
    queryKey: ['onboarding-summary-billing'],
    service: (token: string) => AuthService.getInstance(token),
  });
  const billingState = billingQuery.data ?? null;
  const isLoadingBilling = isBillingShown && billingQuery.isLoading;
  const loading = isLoadingReadiness || isLoadingBilling;
  // A failed read with nothing cached must not pass for a free account; a
  // failed background refresh keeps the cached plan.
  const isBillingUnavailable = billingState === null && billingQuery.isError;
  const billingValue = (value: () => string) =>
    loading ? 'Checking...' : isBillingUnavailable ? 'Unavailable' : value();

  const workspaceStatus = useMemo(() => {
    if (readiness.workspace.hasOrganization && readiness.workspace.hasBrand) {
      return 'Ready';
    }

    return 'Still bootstrapping';
  }, [readiness.workspace.hasBrand, readiness.workspace.hasOrganization]);

  // The install labels wait on readiness only: a cached readiness stays on
  // screen while just the plan is loading.
  const localToolsLabel = useMemo(() => {
    if (isLoadingReadiness) {
      return 'Checking...';
    }

    if (readiness.localTools.anyDetected) {
      return readiness.localTools.detected.join(', ');
    }

    return 'None detected';
  }, [isLoadingReadiness, readiness.localTools]);

  const providersLabel = useMemo(() => {
    if (isLoadingReadiness) {
      return 'Checking...';
    }

    if (readiness.providers.anyConfigured) {
      return readiness.providers.configured.join(', ');
    }

    return 'None configured';
  }, [isLoadingReadiness, readiness.providers]);

  const accessModeLabel = useMemo(() => {
    if (isLoadingReadiness) {
      return 'Checking...';
    }

    return formatSelectedAccessLabel(readiness);
  }, [isLoadingReadiness, readiness]);

  const persistAccessMode = async (accessMode: OnboardingAccessMode) => {
    if (!currentUser) {
      return;
    }

    try {
      const service = await getUsersService();
      const patch = buildOnboardingAccessSettingsPatch({
        accessMode,
        currentSettings: currentUser.settings,
      });

      await service.patchSettings(currentUser.id, patch);
      await markAccessModeSaved(accessMode);
    } catch (error) {
      logger.error('Failed to persist onboarding access mode', error);
    }
  };

  const handleByokClick = async (
    event: MouseEvent<HTMLAnchorElement>,
  ): Promise<void> => {
    event.preventDefault();

    if (pendingMode || loading) {
      return;
    }

    setPendingMode('byok');
    await persistAccessMode('byok');
    push(getConnectorsLandingPath('api-keys'));
  };

  const handleContinueSelfHosted = async () => {
    setPendingMode('server');
    await persistAccessMode('server');
    push(APP_ROUTES.ONBOARDING.SUCCESS);
  };

  const handleCloudContinue = async () => {
    setPendingMode('cloud');
    await persistAccessMode('cloud');

    const cloudSignupUrl = buildGenfeedCloudSignupUrl({
      accessMode: 'cloud',
      brandDomain: localStorage.getItem(ONBOARDING_STORAGE_KEYS.brandDomain),
      brandName: localStorage.getItem(ONBOARDING_STORAGE_KEYS.brandName),
    });

    window.location.assign(cloudSignupUrl);
  };

  return (
    <div ref={sectionRef}>
      <h1 className="step-headline opacity-0 mb-4 text-4xl font-semibold leading-none tracking-tight text-foreground md:text-5xl text-balance">
        {translate('finishWithTheSetupThat')}
      </h1>

      <p className="step-description opacity-0 mb-10 max-w-2xl text-lg text-muted-foreground">
        {translate('yourSelfHostedInstallIs')}
      </p>

      <div className="space-y-5">
        {readiness.ui.showBilling ? (
          <Card
            className="summary-card opacity-0"
            gap={CardGap.NONE}
            padding={CardPadding.XL}
            variant={CardVariant.BORDERED}
          >
            <h2 className="text-lg font-semibold text-foreground">
              {translate('yourPlan')}
            </h2>
            <div className="mt-5 space-y-3 text-sm">
              <div className="flex items-start justify-between gap-4 border-t border-border pt-3 first:border-t-0 first:pt-0">
                <span className="text-muted-foreground">
                  {translate('subscription')}
                </span>
                <span className="text-right text-foreground">
                  {billingValue(() =>
                    formatSubscriptionTierLabel(billingState?.subscriptionTier),
                  )}
                </span>
              </div>
              <div className="flex items-start justify-between gap-4 border-t border-border pt-3">
                <span className="text-muted-foreground">
                  {translate('status')}
                </span>
                <span className="text-right text-foreground">
                  {billingValue(() =>
                    formatSubscriptionStatusLabel(
                      billingState?.subscriptionStatus,
                    ),
                  )}
                </span>
              </div>
              <div className="flex items-start justify-between gap-4 border-t border-border pt-3">
                <span className="text-muted-foreground">
                  {translate('creditsBalance')}
                </span>
                <span className="text-right text-foreground">
                  {billingValue(() =>
                    (billingState?.creditsBalance ?? 0).toLocaleString(),
                  )}
                </span>
              </div>
            </div>
          </Card>
        ) : null}

        <Card
          className="summary-card opacity-0"
          gap={CardGap.NONE}
          padding={CardPadding.XL}
          variant={CardVariant.BORDERED}
        >
          <h2 className="text-lg font-semibold text-foreground">
            {translate('installSummary')}
          </h2>
          <div className="mt-5 space-y-3 text-sm">
            <div className="flex items-start justify-between gap-4 border-t border-border pt-3 first:border-t-0 first:pt-0">
              <span className="text-muted-foreground">{translate('auth')}</span>
              <span className="text-foreground">{readiness.authMode}</span>
            </div>
            <div className="flex items-start justify-between gap-4 border-t border-border pt-3">
              <span className="text-muted-foreground">
                {translate('workspace')}
              </span>
              <span className="text-foreground">{workspaceStatus}</span>
            </div>
            <div className="flex items-start justify-between gap-4 border-t border-border pt-3">
              <span className="text-muted-foreground">
                {translate('localTools')}
              </span>
              <span className="text-right text-foreground">
                {localToolsLabel}
              </span>
            </div>
            <div className="flex items-start justify-between gap-4 border-t border-border pt-3">
              <span className="text-muted-foreground">
                {translate('defaultAccess')}
              </span>
              <span className="text-right text-foreground">
                {accessModeLabel}
              </span>
            </div>
            <div className="flex items-start justify-between gap-4 border-t border-border pt-3">
              <span className="text-muted-foreground">
                {translate('hostedProviders')}
              </span>
              <span className="text-right text-foreground">
                {providersLabel}
              </span>
            </div>
          </div>

          <Card variant={CardVariant.INSET} className="mt-5">
            <div className="text-sm text-muted-foreground">
              {translate.rich('defaultBehavior', {
                path: (chunks) => (
                  <span className="text-foreground">{chunks}</span>
                ),
              })}
            </div>
          </Card>

          <div className="mt-5 flex flex-col gap-3 md:flex-row">
            <div className="relative w-full md:w-auto">
              {readiness.access.selectedMode === 'byok' ? (
                <CurrentBadge />
              ) : null}
              <Link
                href={getConnectorsLandingPath('api-keys')}
                onClick={(event) => {
                  void handleByokClick(event);
                }}
                className={`inline-flex w-full items-center justify-center rounded-full border border-border bg-muted px-4 py-2.5 text-sm font-medium text-foreground/80 transition hover:border-border-strong hover:bg-hover hover:text-foreground md:w-auto ${
                  readiness.access.selectedMode === 'byok' ? CURRENT_RING : ''
                }`}
              >
                {translate('addMyOwnApiKeys')}
              </Link>
            </div>

            <div className="relative w-full md:w-auto">
              {readiness.access.selectedMode === 'server' ? (
                <CurrentBadge />
              ) : null}
              <Button
                variant={ButtonVariant.DEFAULT}
                size={ButtonSize.SM}
                onClick={() => {
                  void handleContinueSelfHosted();
                }}
                label={
                  pendingMode === 'server'
                    ? 'Saving self-hosted mode...'
                    : 'Continue with self-hosted'
                }
                disabled={loading || pendingMode !== null}
                className={`w-full md:w-auto ${
                  readiness.access.selectedMode === 'server' ? CURRENT_RING : ''
                }`}
              />
            </div>
          </div>
        </Card>

        <Card
          bodyClassName="md:flex-row md:items-center md:justify-between"
          className="summary-card opacity-0"
          gap={CardGap.LG}
          padding={CardPadding.XL}
          variant={CardVariant.BORDERED}
        >
          <div className="max-w-2xl text-sm leading-6 text-muted-foreground">
            {translate('wantGenfeedCloudToManage')}
          </div>

          <div className="relative w-full md:w-auto">
            {readiness.access.selectedMode === 'cloud' ? (
              <CurrentBadge />
            ) : null}
            <Button
              variant={ButtonVariant.SECONDARY}
              size={ButtonSize.SM}
              onClick={() => {
                void handleCloudContinue();
              }}
              label={
                pendingMode === 'cloud'
                  ? 'Opening Genfeed Cloud...'
                  : 'Continue to Genfeed Cloud'
              }
              icon={<ArrowUpRight className="size-4" />}
              disabled={loading || pendingMode !== null}
              className={`w-full md:w-auto ${
                readiness.access.selectedMode === 'cloud' ? CURRENT_RING : ''
              }`}
            />
          </div>
        </Card>

        <div className="summary-card opacity-0 flex items-center justify-between gap-4 pt-2">
          <Button
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.SM}
            withWrapper={false}
            onClick={() => push(APP_ROUTES.ONBOARDING.PROVIDERS)}
            icon={<ArrowLeft className="size-4" />}
          >
            {translate('back')}
          </Button>

          <Badge
            className="step-badge shrink-0"
            icon={<Sparkles />}
            shape="pill"
            size="xl"
            variant="outline"
          >
            {translate('step3Of3')}
          </Badge>
        </div>
      </div>
    </div>
  );
}
