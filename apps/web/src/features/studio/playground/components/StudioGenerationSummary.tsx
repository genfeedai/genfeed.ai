'use client';

import { shouldShowCreditsNav } from '@genfeedai/config/license';
import { formatCreditBalanceExact } from '@genfeedai/contracts/constants';
import { AgentGenerationQuoteUnavailableReason } from '@genfeedai/contracts/interfaces';
import {
  canSubmitStudioGeneration,
  getDesktopCreditsVisibility,
} from '@genfeedai/services/core/desktop-runtime.service';
import { InlineMessage } from '@ui/primitives/inline-message';
import {
  SimpleTooltip,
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
  const { genfeedBalance, isLoaded, isLoading } = useTopbarBalances();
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
  const balanceLabel =
    balance !== null
      ? translate('summary.availableCredits', {
          credits: formatCreditBalanceExact(balance),
        })
      : isLoading
        ? translate('summary.balanceLoading')
        : translate('summary.balanceUnavailable');
  const estimateLabel =
    model?.provider === 'crun'
      ? crunQuote?.quote?.isAvailable
        ? crunQuote.quote.billingMode === 'byok'
          ? translate('crun.byok')
          : translate('crun.credits', { credits: crunQuote.quote.credits })
        : crunQuote?.status === 'pending'
          ? translate('crun.quoteLoading')
          : crunQuote?.reasonCode
            ? translate(
                `crun.${type === 'video' ? 'videoReasons' : 'reasons'}.${crunQuote.reasonCode}`,
              )
            : translate(
                type === 'video'
                  ? 'crun.videoQuoteUnavailable'
                  : 'crun.quoteUnavailable',
              )
      : !canSubmitStudioGeneration(runtime)
        ? translate(
            runtime.status === 'loading' || runtime.status === 'switching'
              ? 'summary.costContextLoading'
              : 'summary.costContextUnavailable',
          )
        : estimate.status === 'estimated' && estimate.billingMode === 'byok'
          ? translate('summary.byokEstimate')
          : estimate.status === 'estimated' &&
              estimate.credits !== null &&
              canSubmitStudioGeneration(runtime)
            ? estimate.estimatedSeconds !== undefined
              ? translate('estimatedCreditsForSeconds', {
                  credits: formatCreditBalanceExact(estimate.credits),
                  seconds: estimate.estimatedSeconds,
                })
              : translate('estimatedCredits', {
                  credits: formatCreditBalanceExact(estimate.credits),
                })
            : estimate.status === 'auto'
              ? translate('summary.estimateAfterSelection')
              : estimate.status === 'loading'
                ? translate('summary.estimateLoading')
                : type === 'avatar' &&
                    estimate.unavailableReason ===
                      AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT
                  ? translate('summary.avatarEstimateNeedsInput')
                  : estimate.unavailableReason
                    ? translate(
                        `summary.estimateReasons.${estimate.unavailableReason}`,
                      )
                    : translate('summary.estimateUnavailable');

  const quotedCredits =
    model?.provider === 'crun' && crunQuote?.quote?.isAvailable
      ? crunQuote.quote.billingMode === 'byok'
        ? null
        : crunQuote.quote.credits
      : estimate.status === 'estimated'
        ? estimate.credits
        : null;
  const compactEstimate =
    model?.provider === 'crun' &&
    crunQuote?.quote?.isAvailable &&
    crunQuote.quote.billingMode === 'byok'
      ? translate('crun.byok')
      : estimate.status === 'estimated' && estimate.billingMode === 'byok'
        ? translate('summary.byokEstimate')
        : canSubmitStudioGeneration(runtime) &&
            quotedCredits !== null &&
            quotedCredits !== undefined
          ? estimate.estimatedSeconds !== undefined
            ? `~${formatCreditBalanceExact(quotedCredits)} · ${translate(
                'summary.estimatedSeconds',
                { seconds: estimate.estimatedSeconds },
              )}`
            : `~${formatCreditBalanceExact(quotedCredits)}`
          : estimate.status === 'loading' || crunQuote?.status === 'pending'
            ? '…'
            : estimate.status === 'auto'
              ? translate('inspector.autoModel')
              : '—';
  const compactBalance =
    balance !== null
      ? formatCreditBalanceExact(balance)
      : isLoading
        ? '…'
        : '—';

  return (
    <TooltipProvider>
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
            className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1 text-xs text-muted-foreground"
            data-testid="studio-generation-summary"
          >
            {showCredits ? (
              <div className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums">
                {isEstimateHidden ? null : (
                  <>
                    <SimpleTooltip label={estimateLabel}>
                      <InlineMessage
                        as="span"
                        aria-label={estimateLabel}
                        size="xs"
                        tone="muted"
                      >
                        {compactEstimate === '…' || compactEstimate === '—'
                          ? estimateLabel
                          : compactEstimate}
                      </InlineMessage>
                    </SimpleTooltip>
                    <span aria-hidden="true">/</span>
                  </>
                )}
                <SimpleTooltip label={balanceLabel}>
                  <InlineMessage
                    as="span"
                    aria-label={balanceLabel}
                    size="xs"
                    tone="muted"
                  >
                    {compactBalance}
                  </InlineMessage>
                </SimpleTooltip>
              </div>
            ) : runtime.status !== 'web' ? (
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
                {translate('summary.retryCreditBack', {
                  credits: formatCreditBalanceExact(retryCreditBackCredits),
                })}
              </InlineMessage>
            ) : null}
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
