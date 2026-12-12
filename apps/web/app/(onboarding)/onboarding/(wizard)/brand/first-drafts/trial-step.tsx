import {
  PlanChoiceTiles,
  STARTER_CREDITS,
  STARTER_PAY_USD,
  STARTER_VALUE_USD,
} from '@app/(onboarding)/onboarding/(wizard)/plans/plan-choice';
import { formatPrice } from '@genfeedai/pricing';
import { EnvironmentService } from '@services/core/environment.service';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Skeleton } from '@ui/primitives/skeleton';
import Spinner from '@ui/primitives/spinner';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { FirstDraftsTrialProps } from '@/features/onboarding/props/first-drafts.props';
import BrandKitCard from './brand-kit-card';
import StepHeader from './step-header';

/**
 * The first payment: $5 buys $10 of credits, paid while the brand kit is read.
 * The plan tiles sit on the left and the kit being read sits on the right. The
 * posts are not drawn here: they are written, and shown, only after the payment. Pay sits at the end of the page, after everything the member
 * reads, and there is no Skip: nothing in Genfeed runs without credits. The kit shows what the link
 * says; the tone line is written from the scan's voice read and stays blank
 * until the first payment.
 */
export default function TrialStep({
  brandName,
  checkout,
  choice,
  isPaid,
  isScanning,
  link,
  onChoiceChange,
  options,
  pickedChoice,
  scan,
}: FirstDraftsTrialProps) {
  const t = useTranslations('pages.onboarding.firstDrafts.trial');
  const plans = useTranslations('pages.onboarding.plans');
  if (isPaid)
    return (
      <section className="mx-auto flex w-full max-w-2xl flex-col gap-6">
        <StepHeader title={t('paidTitle')} />
        <Alert variant="success">
          <AlertTitle>{t('paidLabel')}</AlertTitle>
          <AlertDescription>
            {t('paidBody', {
              credits: STARTER_CREDITS.toLocaleString('en-US'),
            })}
          </AlertDescription>
        </Alert>
      </section>
    );
  const summary = scan?.status === 'scanned' ? scan.summary : undefined;
  const hasLink = link.trim().length > 0;
  const isReady = !isScanning;
  const kitLine = isReady
    ? hasLink && summary
      ? t('kitRead', { link })
      : t('kitManual')
    : hasLink
      ? t('kitReading', { link })
      : t('kitReadingManual');
  return (
    <section className="mx-auto grid w-full max-w-5xl items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-5">
        <StepHeader
          description={t('description', {
            pay: formatPrice(STARTER_PAY_USD),
            value: formatPrice(STARTER_VALUE_USD),
          })}
          title={t('title')}
        />
        <PlanChoiceTiles
          choice={choice}
          onChoiceChange={onChoiceChange}
          options={options}
          pickedChoice={pickedChoice}
        />
        {checkout === 'cancelled' && (
          <InlineMessage size="xs" tone="muted">
            {t('cancelled')}
          </InlineMessage>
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
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-medium">{t('kitLabel')}</h2>
            <InlineMessage
              as="span"
              className="flex items-center gap-2"
              size="xs"
              tone="muted"
            >
              {isReady ? (
                <Check aria-hidden="true" className="size-3.5 text-success" />
              ) : (
                <Spinner />
              )}
              {kitLine}
            </InlineMessage>
          </div>
          {isReady && summary ? (
            <BrandKitCard brandName={brandName} link={link} summary={summary} />
          ) : (
            <Skeleton className="aspect-video w-full" />
          )}
        </div>
      </div>
    </section>
  );
}
