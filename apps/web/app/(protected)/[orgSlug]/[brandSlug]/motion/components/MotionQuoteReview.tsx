'use client';

import UsageCostNote from '@ui/feedback/usage-cost-note/UsageCostNote';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { Label } from '@ui/primitives/label';
import { MetaLine } from '@ui/typography/meta-line';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import type { MotionQuoteReviewProps } from '@/features/motion/props/motion-composer.props';
import { useTopbarBalances } from '@/hooks/data/billing/use-topbar-balances/use-topbar-balances';

/**
 * The cost approval. It renders as the prompt bar's banner, so the
 * quote the creator confirms stays inside the bar they asked it from.
 */
export default function MotionQuoteReview({
  isAcknowledged,
  isBusy,
  isVisionUnverified,
  onAcknowledgedChange,
  onConfirm,
  review,
}: MotionQuoteReviewProps): ReactElement {
  const t = useTranslations('pages.studioMotion');
  const { quote } = review;
  const { genfeedBalance } = useTopbarBalances();

  return (
    <section
      aria-label={t('reviewQuote')}
      className="grid gap-3 text-sm"
      data-testid="motion-quote-review"
    >
      <p className="font-medium">{t('reviewQuote')}</p>
      <MetaLine
        as="p"
        isInline
        items={[
          quote.isByok ? 'BYOK' : null,
          <>
            {quote.settings.width}×{quote.settings.height}
          </>,
          quote.outputRequests
            .map(
              (output) =>
                `${output.format}${output.frame === undefined ? '' : ` @${output.frame}`}`,
            )
            .join(', '),
        ]}
      />
      <UsageCostNote
        credits={quote.maximumCredits}
        remaining={genfeedBalance}
      />
      <p className="text-muted-foreground">{t('billingHint')}</p>
      {isVisionUnverified ? <p>{t('unverifiedVision')}</p> : null}
      <Label className="flex items-start gap-2 font-normal leading-normal">
        <Checkbox
          aria-label={t('acknowledge')}
          checked={isAcknowledged}
          onCheckedChange={(isChecked) =>
            onAcknowledgedChange(isChecked === true)
          }
        />
        {t('acknowledge')}
      </Label>
      <div>
        <Button isDisabled={!isAcknowledged || isBusy} onClick={onConfirm}>
          {isBusy ? t('submitting') : t('confirm')}
        </Button>
      </div>
    </section>
  );
}
