import {
  PlanChoiceTiles,
  STARTER_PAY_USD,
  STARTER_VALUE_USD,
} from '@app/(onboarding)/onboarding/(wizard)/plans/plan-choice';
import { CardPadding } from '@genfeedai/contracts';
import { formatPrice } from '@genfeedai/pricing';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import type { FirstDraftsInterviewCheckoutProps } from '@/features/onboarding/props/first-drafts.props';
import BrandInterviewTranscript from './brand-interview-transcript';
import BrandKitCard from './brand-kit-card';
import StepHeader from './step-header';

export default function BrandInterviewCheckout({
  answers,
  brandName,
  checkout,
  choice,
  isStartingCheckout,
  onCheckout,
  onChoiceChange,
  options,
  pickedChoice,
  summary,
}: FirstDraftsInterviewCheckoutProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const plans = useTranslations('pages.onboarding.plans');
  const selected = options.find((option) => option.value === choice);
  return (
    <section
      className="mx-auto flex max-w-3xl flex-col gap-6"
      aria-label={t('interview.title')}
    >
      <BrandInterviewTranscript answers={answers} />
      <StepHeader
        title={t('interview.kitTitle')}
        description={t('interview.kitDescription')}
      />
      <BrandKitCard
        brandName={brandName}
        summary={summary}
        tone={summary.tone}
      />
      <Card padding={CardPadding.MD}>
        <div className="flex flex-col gap-5">
          <StepHeader
            title={t('trial.title')}
            description={t('trial.description', {
              pay: formatPrice(STARTER_PAY_USD),
              value: formatPrice(STARTER_VALUE_USD),
            })}
          />
          <PlanChoiceTiles
            choice={choice}
            onChoiceChange={onChoiceChange}
            options={options}
            pickedChoice={pickedChoice}
          />
          {checkout === 'cancelled' && (
            <InlineMessage tone="muted">{t('trial.cancelled')}</InlineMessage>
          )}
          <Button
            isDisabled={selected?.isUnavailable ?? true}
            isLoading={isStartingCheckout}
            onClick={onCheckout}
            label={selected?.cta}
          />
          <p className="text-xs text-muted-foreground">{plans('stripeNote')}</p>
        </div>
      </Card>
    </section>
  );
}
