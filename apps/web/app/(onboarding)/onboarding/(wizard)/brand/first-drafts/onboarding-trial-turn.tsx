'use client';

import {
  PlanChoiceTiles,
  STARTER_CREDITS,
  STARTER_PAY_USD,
  STARTER_VALUE_USD,
} from '@app/(onboarding)/onboarding/(wizard)/plans/plan-choice';
import { ButtonVariant, CardPadding } from '@genfeedai/contracts';
import { formatPrice } from '@genfeedai/pricing';
import { EnvironmentService } from '@services/core/environment.service';
import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import Card from '@ui/card/Card';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { OnboardingTrialTurnProps } from '@/features/onboarding/props/first-drafts.props';

/**
 * Paid $5 trial rendered inline inside the onboarding conversation (2026-12-09).
 * Reuses the real `PlanChoiceTiles` with no Skip: payment immediately starts
 * the fixed first run of 1 X, 1 Instagram and 1 LinkedIn draft with images.
 */
export default function OnboardingTrialTurn({
  checkout,
  choice,
  isPaid,
  isStartingCheckout,
  onCheckout,
  onChoiceChange,
  options,
  pickedChoice,
}: OnboardingTrialTurnProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const plans = useTranslations('pages.onboarding.plans');
  const selected =
    options.find((option) => option.value === choice) ?? options[0];

  if (isPaid) {
    return (
      <div className="mt-2 w-full">
        <Alert variant="success">
          <AlertTitle>{t('trial.paidLabel')}</AlertTitle>
          <AlertDescription>
            {t('trial.paidBody', {
              credits: STARTER_CREDITS.toLocaleString('en-US'),
            })}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="mt-2 flex w-full flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {t('trial.title')}
        </span>
        <span className="text-xs text-muted-foreground">
          {t('trial.description', {
            pay: formatPrice(STARTER_PAY_USD),
            value: formatPrice(STARTER_VALUE_USD),
          })}
        </span>
      </div>

      <Card padding={CardPadding.MD}>
        <div className="flex flex-col gap-4">
          <PlanChoiceTiles
            choice={choice}
            onChoiceChange={onChoiceChange}
            options={options}
            pickedChoice={pickedChoice}
          />

          {checkout === 'cancelled' ? (
            <InlineMessage size="xs" tone="muted">
              {t('trial.cancelled')}
            </InlineMessage>
          ) : null}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>{plans('stripeNote')}</span>
              <span>
                {plans('doneWithYouPrompt')}{' '}
                <a
                  className="text-foreground underline underline-offset-4"
                  href={`${EnvironmentService.apps.website}/done-with-you#book`}
                >
                  {plans('doneWithYouLink')}
                </a>
              </span>
            </div>

            {selected ? (
              <BuyerOnly>
                <Button
                  className="w-full shrink-0 sm:w-auto"
                  data-testid="onboarding-trial-pay"
                  isDisabled={selected.isUnavailable}
                  isLoading={isStartingCheckout}
                  onClick={onCheckout}
                  variant={ButtonVariant.DEFAULT}
                  withWrapper={false}
                >
                  {selected.cta}
                  <ArrowRight aria-hidden="true" className="size-4" />
                </Button>
              </BuyerOnly>
            ) : null}
          </div>
        </div>
      </Card>
    </div>
  );
}
