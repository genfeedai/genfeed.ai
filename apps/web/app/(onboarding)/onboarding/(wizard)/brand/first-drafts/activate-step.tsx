import {
  PlanChoiceTiles,
  STARTER_CREDITS,
} from '@app/(onboarding)/onboarding/(wizard)/plans/plan-choice';
import { EnvironmentService } from '@services/core/environment.service';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { useTranslations } from 'next-intl';
import type { FirstDraftsActivateProps } from '@/features/onboarding/props/first-drafts.props';
import StepHeader from './step-header';

/**
 * The first payment, offered to an organization that never paid: the $5 start
 * or a plan. Pay sits in the page's action bar next to Back and Skip, and
 * skipping keeps publishing and scheduling locked until a payment.
 */
export default function ActivateStep({
  checkout,
  choice,
  onChoiceChange,
  options,
}: FirstDraftsActivateProps) {
  const t = useTranslations('pages.onboarding.firstDrafts.activate');
  const plans = useTranslations('pages.onboarding.plans');
  if (checkout === 'success')
    return (
      <section className="mx-auto flex w-full max-w-2xl flex-col gap-6">
        <StepHeader title={t('paidTitle')} />
        <Alert variant="success">
          <AlertTitle>{t('paidLabel')}</AlertTitle>
          <AlertDescription>{t('paidBody')}</AlertDescription>
        </Alert>
      </section>
    );
  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <StepHeader
        description={t('description', {
          credits: STARTER_CREDITS.toLocaleString('en-US'),
        })}
        title={t('title')}
      />
      <PlanChoiceTiles
        choice={choice}
        onChoiceChange={onChoiceChange}
        options={options}
      />
      {checkout === 'cancelled' && (
        <p role="status" className="text-xs text-muted-foreground">
          {t('cancelled')}
        </p>
      )}
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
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
    </section>
  );
}
