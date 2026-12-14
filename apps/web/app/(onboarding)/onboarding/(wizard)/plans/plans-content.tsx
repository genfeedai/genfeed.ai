'use client';

import { resolveOnboardingExitHref } from '@app/(onboarding)/onboarding/(wizard)/_expert/use-complete-onboarding.hook';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import {
  AccessStateProvider,
  useAccessState,
} from '@providers/access-state/access-state.provider';
import { EnvironmentService } from '@services/core/environment.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import Loading from '@ui/loading/default/Loading';
import { Button } from '@ui/primitives/button';
import { Text } from '@ui/typography/text';
import { CreditCard } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { PlanChoice } from '@/features/onboarding/props/plan-choice.props';
import { cameraDestination } from '@/lib/onboarding/camera-workflow';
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
 */
export default function PlansContent() {
  return (
    <AccessStateProvider>
      <PlanChoiceScreen />
    </AccessStateProvider>
  );
}

function PlanChoiceScreen() {
  const translate = useTranslations('pages.onboarding.plans');
  const { accessState, isLoading, isSuperAdmin, refreshAccessState } =
    useAccessState();
  const { brands, selectedBrand } = useBrand();
  const { options, startCheckout } = usePlanChoice();
  const [choice, setChoice] = useState<PlanChoice>(readStoredPlanChoice);
  const [isStartingCheckout, setIsStartingCheckout] = useState(false);

  const draftsHref =
    cameraDestination(useSearchParams()) ??
    resolveOnboardingExitHref(selectedBrand ?? brands[0], true);

  if (isLoading) {
    return (
      <Loading
        className="min-h-[40vh]"
        layout="block"
        size={ComponentSize.LG}
        tone="foreground"
      />
    );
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
        successUrl: `${window.location.origin}${draftsHref}`,
      });
    } catch (error) {
      logger.error('Failed to start checkout after onboarding', error);
      NotificationsService.getInstance().error(translate('checkoutFailed'));
      setIsStartingCheckout(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-8 pt-6">
      <div className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold tracking-tight text-foreground md:text-4xl text-balance">
          {translate('title')}
        </h1>
        <Text as="p" color="muted">
          {translate('body')}
        </Text>
      </div>

      <PlanChoiceTiles
        choice={choice}
        onChoiceChange={setChoice}
        options={options}
      />

      <div className="flex flex-col gap-3">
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
