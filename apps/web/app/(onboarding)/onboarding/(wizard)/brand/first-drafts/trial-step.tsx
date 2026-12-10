import {
  PlanChoiceTiles,
  STARTER_CREDITS,
  STARTER_PAY_USD,
  STARTER_VALUE_USD,
} from '@app/(onboarding)/onboarding/(wizard)/plans/plan-choice';
import { ONBOARDING_DRAFT_PLATFORMS } from '@genfeedai/contracts/constants';
import { formatPrice } from '@genfeedai/pricing';
import { EnvironmentService } from '@services/core/environment.service';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Skeleton } from '@ui/primitives/skeleton';
import Spinner from '@ui/primitives/spinner';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { BrandPreviewSurface } from '@/features/brands/components/brand-kit/BrandKitLocalPreview';
import type { FirstDraftsTrialProps } from '@/features/onboarding/props/first-drafts.props';
import PostSlot from './post-slot';
import StepHeader from './step-header';

/**
 * The first payment: $5 buys $10 of credits, paid while the brand kit is read.
 * The plan tiles sit on the left; the kit being read and the three posts the
 * payment makes sit on the right. Pay is the page's action, and there is no
 * Skip: nothing in Genfeed runs without credits.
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
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-medium">{t('kitLabel')}</h2>
            <span
              role="status"
              className="flex items-center gap-2 text-xs text-muted-foreground"
            >
              {isReady ? (
                <Check aria-hidden="true" className="size-3.5 text-success" />
              ) : (
                <Spinner />
              )}
              {kitLine}
            </span>
          </div>
          {isReady && summary ? (
            <BrandPreviewSurface
              colors={[
                ...(summary.primaryColor
                  ? [{ key: 'primary' as const, value: summary.primaryColor }]
                  : []),
                ...(summary.secondaryColor
                  ? [
                      {
                        key: 'secondary' as const,
                        value: summary.secondaryColor,
                      },
                    ]
                  : []),
              ]}
              description={summary.description ?? ''}
              fontFamily="inherit"
              label={summary.name || brandName}
              logoUrl={summary.logoUrl}
              sample={summary.tone ?? ''}
              slug={link}
              socialLinks={[]}
              template="cover"
            />
          ) : (
            <Skeleton className="aspect-video w-full" />
          )}
        </div>
        <div className="flex flex-col gap-3">
          <h2 className="text-sm font-medium">{t('postsLabel')}</h2>
          <div className="grid grid-cols-3 gap-4">
            {ONBOARDING_DRAFT_PLATFORMS.map((platform) => (
              <PostSlot
                avatarUrl={summary?.logoUrl}
                brandName={brandName}
                key={platform}
                label={t('slotPending')}
                platform={platform}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
