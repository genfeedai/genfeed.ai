'use client';

import { resolveOnboardingExitHref } from '@app/(onboarding)/onboarding/(wizard)/_expert/use-complete-onboarding.hook';
import RoutedOrganizationBoundary from '@app/(protected)/routed-organization-boundary';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { BrandProvider } from '@contexts/user/brand-context/brand-provider';
import {
  RoutedOrganizationProvider,
  useRoutedOrganization,
} from '@contexts/user/organization-context/organization-context';
import { ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  PLANS_ORGANIZATION_PARAM,
} from '@genfeedai/contracts/constants';
import {
  AccessStateProvider,
  useAccessState,
} from '@providers/access-state/access-state.provider';
import { EnvironmentService } from '@services/core/environment.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import Loading from '@ui/loading/default/Loading';
import { Button } from '@ui/primitives/button';
import { Text } from '@ui/typography/text';
import { CreditCard } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type {
  PlanChoice,
  PlanChoiceScreenProps,
} from '@/features/onboarding/props/plan-choice.props';
import { cameraDestination } from '@/lib/onboarding/camera-workflow';
import {
  captureOnboardingStep,
  captureOnboardingStepOnce,
} from '@/lib/onboarding/onboarding-step-analytics';
import {
  PlanChoiceTiles,
  readStoredPlanChoice,
  usePlanChoice,
} from './plan-choice';

const SKILLS_REPOSITORY_URL = 'https://github.com/genfeedai/skills';

/**
 * The plan and credits choice an organization that never paid lands on after
 * the onboarding. Cloud has no free tier: the onboarding drafts stay saved and
 * readable, and publishing starts with the first payment: the $5 start or a
 * plan. The API refuses an unpaid publish on its own, so this page is where
 * the way out is shown, not the gate.
 *
 * A payment link names its organization. The page then works in that one: it
 * switches the session to it first, or refuses when the person is no member.
 */
export default function PlansContent() {
  const searchParams = useSearchParams();
  const linkedOrganizationSlug = searchParams.get(PLANS_ORGANIZATION_PARAM);

  if (!linkedOrganizationSlug) {
    return (
      <AccessStateProvider>
        <SessionOrganizationPlans />
      </AccessStateProvider>
    );
  }

  const createHref = (organizationSlug: string) => {
    const params = new URLSearchParams(searchParams);
    params.set(PLANS_ORGANIZATION_PARAM, organizationSlug);
    return `${APP_ROUTES.ONBOARDING.PLANS}?${params}`;
  };

  // The brands and the access state above this page were read for the
  // organization the session was on, so both are read again once it is
  // confirmed on the linked one.
  return (
    <RoutedOrganizationProvider
      organizationRoute={{ createHref, slug: linkedOrganizationSlug }}
    >
      <RoutedOrganizationBoundary
        createHref={createHref}
        pendingView={<PlansPending />}
      >
        <BrandProvider>
          <AccessStateProvider>
            <LinkedOrganizationPlans />
          </AccessStateProvider>
        </BrandProvider>
      </RoutedOrganizationBoundary>
    </RoutedOrganizationProvider>
  );
}

function PlansPending() {
  return (
    <Loading
      className="min-h-[40vh]"
      layout="block"
      size={ComponentSize.LG}
      tone="foreground"
    />
  );
}

function LinkedOrganizationPlans() {
  const { confirmedOrganizationId, organizations } = useRoutedOrganization();

  return (
    <PlanChoiceScreen
      organization={organizations.find(
        ({ id }) => id === confirmedOrganizationId,
      )}
    />
  );
}

function SessionOrganizationPlans() {
  const { brands, selectedBrand } = useBrand();

  return (
    <PlanChoiceScreen
      organization={(selectedBrand ?? brands[0])?.organization}
    />
  );
}

function PlanChoiceScreen({ organization }: PlanChoiceScreenProps) {
  const translate = useTranslations('pages.onboarding.plans');
  const { accessState, isLoading, isSuperAdmin, refreshAccessState } =
    useAccessState();
  const { brands, selectedBrand } = useBrand();
  const { options, startCheckout } = usePlanChoice();
  const [choice, setChoice] = useState<PlanChoice>(readStoredPlanChoice);
  const [isStartingCheckout, setIsStartingCheckout] = useState(false);
  const organizationId = organization?.id ?? '';
  const reportShown = useCallback(
    (node: HTMLElement | null) => {
      if (node) captureOnboardingStepOnce('plans', 'entered', organizationId);
    },
    [organizationId],
  );

  const draftsHref =
    cameraDestination(useSearchParams()) ??
    resolveOnboardingExitHref(selectedBrand ?? brands[0], true);

  if (isLoading) {
    return <PlansPending />;
  }

  // The access read failed: offer a retry, and the drafts stay reachable.
  if (!accessState) {
    return (
      <div className="mx-auto flex max-w-lg flex-col gap-4 pt-12">
        <Text as="p" color="muted">
          {translate('loadFailed')}
        </Text>
        <div className="flex flex-wrap gap-3">
          <Button
            onClick={() => void refreshAccessState()}
            variant={ButtonVariant.DEFAULT}
          >
            {translate('retry')}
          </Button>
          <Button asChild variant={ButtonVariant.SECONDARY}>
            <Link href={draftsHref}>{translate('draftsLink')}</Link>
          </Button>
        </div>
      </div>
    );
  }

  // Paid, comped or a platform admin: nothing to choose here.
  if (accessState.isNeverPaid !== true || isSuperAdmin) {
    return (
      <div className="mx-auto flex max-w-lg flex-col gap-4 pt-12">
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">
          {translate('paidTitle')}
        </h1>
        <Text as="p" color="muted">
          {translate('paidBody')}
        </Text>
        <div>
          <Button asChild variant={ButtonVariant.DEFAULT}>
            <Link href={draftsHref}>{translate('openWorkspace')}</Link>
          </Button>
        </div>
      </div>
    );
  }

  const selected =
    options.find((option) => option.value === choice) ?? options[0];

  const handleContinue = async () => {
    setIsStartingCheckout(true);
    try {
      await startCheckout(choice, {
        organizationId: organization?.id,
        successUrl: `${window.location.origin}${draftsHref}`,
      });
    } catch (error) {
      logger.error('Failed to start checkout after onboarding', error);
      captureOnboardingStep('plans', 'failed');
      NotificationsService.getInstance().error(translate('checkoutFailed'));
      setIsStartingCheckout(false);
    }
  };

  return (
    <div
      className="mx-auto flex max-w-2xl flex-col gap-8 pt-6"
      ref={reportShown}
    >
      <div className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold tracking-tight text-foreground md:text-4xl text-balance">
          {translate('title')}
        </h1>
        <Text as="p" color="muted">
          {translate('body')}
        </Text>
        {organization?.label ? (
          <Text as="p" color="muted">
            {translate('payingFor', { organization: organization.label })}
          </Text>
        ) : null}
      </div>

      <PlanChoiceTiles
        choice={choice}
        onChoiceChange={setChoice}
        options={options}
      />

      <div className="flex flex-col gap-3">
        <BuyerOnly>
          <Button
            className="w-full sm:w-fit"
            icon={<CreditCard className="size-4" />}
            isDisabled={selected.isUnavailable || isStartingCheckout}
            isLoading={isStartingCheckout}
            onClick={() => void handleContinue()}
            variant={ButtonVariant.DEFAULT}
          >
            {selected.cta}
          </Button>
        </BuyerOnly>
        <Text as="p" size="xs" color="muted">
          {translate('stripeNote')}
        </Text>
      </div>

      <div className="flex flex-col gap-2 border-t border-border pt-6 text-sm text-muted-foreground">
        <p>
          {translate('draftsPrompt')}{' '}
          <Link
            className="text-foreground underline underline-offset-4"
            href={draftsHref}
            onClick={() => captureOnboardingStep('plans', 'skipped')}
          >
            {translate('draftsLink')}
          </Link>
        </p>
        <p>
          {translate('doneWithYouPrompt')}{' '}
          <a
            className="text-foreground underline underline-offset-4"
            href={`${EnvironmentService.apps.website}/done-with-you#book`}
          >
            {translate('doneWithYouLink')}
          </a>
        </p>
        <p>
          {translate('skillsPrompt')}{' '}
          <a
            className="text-foreground underline underline-offset-4"
            href={SKILLS_REPOSITORY_URL}
            rel="noreferrer"
            target="_blank"
          >
            {translate('skillsLink')}
          </a>
        </p>
      </div>
    </div>
  );
}
