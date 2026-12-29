'use client';

import { shouldShowCreditsNav } from '@genfeedai/config/license';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { AgentGenerationQuoteUnavailableReason } from '@genfeedai/contracts/interfaces';
import {
  canSubmitStudioGeneration,
  getDesktopCreditsVisibility,
} from '@genfeedai/services/core/desktop-runtime.service';
import UsageCostNote from '@ui/feedback/usage-cost-note/UsageCostNote';
import { InlineMessage } from '@ui/primitives/inline-message';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@ui/primitives/tooltip';
import { useTranslations } from 'next-intl';
import type { StudioGenerationSummaryProps } from '@/features/studio/props/studio-playground.props';
import { useTopbarBalances } from '@/hooks/data/billing/use-topbar-balances/use-topbar-balances';
import { useDesktopRuntimeContext } from '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context';

export default function StudioGenerationSummary({
  children,
  isDisabled = false,
  isEstimateHidden = false,
  label,
  estimate,
  crunQuote,
  model,
  onOpen,
  retryCreditBackCredits = 0,
  savedModelSource,
  type,
}: StudioGenerationSummaryProps) {
  const translate = useTranslations('pages.studioPlayground');
  const { genfeedBalance, isLoaded } = useTopbarBalances();
  const runtime = useDesktopRuntimeContext();
  const showCredits = shouldShowCreditsNav(
    getDesktopCreditsVisibility(runtime),
  );
  const balance =
    isLoaded &&
    typeof genfeedBalance === 'number' &&
    Number.isFinite(genfeedBalance)
      ? genfeedBalance
      : null;
  const isByok =
    model?.provider === 'crun'
      ? crunQuote?.quote?.billingMode === 'byok'
      : estimate.billingMode === 'byok';
  const quotedCredits = isByok
    ? null
    : model?.provider === 'crun'
      ? crunQuote?.quote?.isAvailable
        ? crunQuote.quote.credits
        : null
      : estimate.status === 'estimated'
        ? estimate.credits
        : null;

  // What a person needs before they press Generate: how long it takes, whose
  // key pays, or why it cannot run. An ordinary quote has nothing to add.
  const getStatusText = (): string | null => {
    if (model?.provider === 'crun') {
      if (crunQuote?.quote?.isAvailable) {
        return isByok ? translate('crun.byok') : null;
      }
      if (crunQuote?.status === 'pending') {
        return translate('crun.quoteLoading');
      }
      if (crunQuote?.reasonCode) {
        return translate(
          `crun.${type === 'video' ? 'videoReasons' : 'reasons'}.${crunQuote.reasonCode}`,
        );
      }
      return translate(
        type === 'video'
          ? 'crun.videoQuoteUnavailable'
          : 'crun.quoteUnavailable',
      );
    }
    if (!canSubmitStudioGeneration(runtime)) {
      return translate(
        runtime.status === 'loading' || runtime.status === 'switching'
          ? 'summary.costContextLoading'
          : 'summary.costContextUnavailable',
      );
    }
    if (estimate.status === 'auto' || estimate.status === 'loading') {
      return null;
    }
    if (estimate.status === 'estimated' && isByok) {
      return translate('summary.byokEstimate');
    }
    if (estimate.status === 'estimated' && estimate.credits !== null) {
      return estimate.estimatedSeconds === undefined
        ? null
        : translate('summary.estimatedSeconds', {
            seconds: estimate.estimatedSeconds,
          });
    }
    if (
      type === 'avatar' &&
      estimate.unavailableReason ===
        AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT
    ) {
      return translate('summary.avatarEstimateNeedsInput');
    }
    if (estimate.unavailableDetail) return estimate.unavailableDetail;
    return estimate.unavailableReason
      ? translate(`summary.estimateReasons.${estimate.unavailableReason}`)
      : translate('summary.estimateUnavailable');
  };
  const statusText = showCredits && !isEstimateHidden ? getStatusText() : null;

  return (
    <TooltipProvider>
      {showCredits &&
      !isByok &&
      model?.key === MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B &&
      (quotedCredits !== null || estimate.unavailableDetail) ? (
        <InlineMessage
          as="span"
          size="xs"
          tone={quotedCredits === null ? 'error' : 'muted'}
        >
          {quotedCredits === null
            ? estimate.unavailableDetail
            : translate('summary.imageCredits', { count: quotedCredits })}
        </InlineMessage>
      ) : null}
      <Tooltip onOpenChange={(isOpen) => (isOpen ? onOpen?.() : undefined)}>
        <TooltipTrigger asChild>
          {isDisabled ? (
            <span
              role="group"
              aria-label={label}
              className="inline-flex rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              // The disabled submit button cannot take focus. This group is the
              // tab stop that reveals the estimate.
              // biome-ignore lint/a11y/noNoninteractiveTabindex: disabled control's reason needs a focusable wrapper
              tabIndex={0}
            >
              {children}
            </span>
          ) : (
            children
          )}
        </TooltipTrigger>
        <TooltipContent
          side="top"
          align="end"
          avoidCollisions={false}
          className="flex flex-col gap-1.5"
        >
          <span>{label}</span>
          {model && savedModelSource ? (
            <InlineMessage
              as="span"
              data-testid="studio-saved-model"
              size="xs"
              tone="muted"
            >
              {translate(`summary.savedModel.${savedModelSource}`, {
                model: model.label,
              })}
            </InlineMessage>
          ) : null}
          <div
            className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1 text-xs text-muted-foreground empty:hidden"
            data-testid="studio-generation-summary"
          >
            {statusText ? (
              <InlineMessage as="span" size="xs" tone="muted">
                {statusText}
              </InlineMessage>
            ) : null}
            {showCredits && !isEstimateHidden ? (
              <UsageCostNote credits={quotedCredits} remaining={balance} />
            ) : null}
            {!showCredits && runtime.status !== 'web' ? (
              <InlineMessage as="span" size="xs" tone="muted">
                {runtime.status === 'loading' || runtime.status === 'switching'
                  ? translate('summary.costContextLoading')
                  : translate('summary.costContextUnavailable')}
              </InlineMessage>
            ) : null}
            {showCredits && !isEstimateHidden && retryCreditBackCredits > 0 ? (
              <InlineMessage
                as="span"
                data-testid="studio-retry-credit-back"
                size="xs"
                tone="muted"
              >
                {translate('summary.retryCreditBack')}
              </InlineMessage>
            ) : null}
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
