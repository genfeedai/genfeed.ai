'use client';

import { AgentChatMessage } from '@genfeedai/agent/components/AgentChatMessage';
import { AGENT_CONVERSATION_INLINE_ROW_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import { ButtonSize, ButtonVariant, CardPadding } from '@genfeedai/contracts';
import { ONBOARDING_DRAFT_PLATFORMS } from '@genfeedai/contracts/constants';
import type { OnboardingDraftPlatform } from '@genfeedai/contracts/interfaces';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import Spinner from '@ui/primitives/spinner';
import { ArrowRight, Check } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import type { OnboardingDraftsTurnProps } from '@/features/onboarding/props/first-drafts.props';
import DraftCard from './draft-card';
import MissingDraftCard from './missing-draft-card';
import PostSlot from './post-slot';
import UnderstoodLine from './understood-line';

const GALLERY_ORDER: readonly OnboardingDraftPlatform[] =
  ONBOARDING_DRAFT_PLATFORMS;

/**
 * First 3 platform drafts rendered inline inside the onboarding conversation
 * with master campaign image, verdict controls, per-platform rewrite, and
 * Continue/Finish action.
 */
export default function OnboardingDraftsTurn({
  avatarUrl,
  brandName,
  canRetry,
  canRetryMedia,
  canRewrite,
  draftRewritesRemaining,
  hasTrial,
  isContinuing,
  isGenerating,
  isLastStep,
  isPaymentPending,
  maxRounds,
  onAdvance,
  onNotRight,
  onRetryMedia,
  onRetryStart,
  onRewrite,
  onVerdict,
  phase,
  result,
  rewritingPlatform,
  round,
  savingPostIds,
  understood,
  verdicts,
}: OnboardingDraftsTurnProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');

  return (
    <div className="flex flex-col gap-3">
      {phase === 'working' || isGenerating ? (
        <div className={AGENT_CONVERSATION_INLINE_ROW_CLASS} role="status">
          <Spinner />
          <span className="text-xs text-muted-foreground">
            {t('working.drafting')}
          </span>
        </div>
      ) : result ? (
        <div className={AGENT_CONVERSATION_INLINE_ROW_CLASS}>
          <Check
            aria-hidden="true"
            className="size-3.5 shrink-0 text-success"
          />
          <span className="text-xs text-muted-foreground">
            {t('review.title')}
          </span>
        </div>
      ) : null}

      {phase !== 'working' ? (
        <>
          <AgentChatMessage
            isReadOnly
            message={{
              content: t('review.description', { brand: brandName }),
              createdAt: '',
              id: 'onboarding-review-intro',
              role: 'assistant',
              threadId: 'onboarding',
            }}
            showFooter={false}
          />

          {result?.imageUrl ? (
            <Card padding={CardPadding.MD}>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <Image
                  alt={t('masterAlt', { brand: brandName })}
                  className="aspect-square w-full max-w-36 shrink-0 rounded-md object-cover"
                  height={320}
                  src={result.imageUrl}
                  unoptimized
                  width={320}
                />
                <div className="flex flex-col gap-1.5">
                  <h2 className="text-sm font-medium text-foreground">
                    {t('review.masterTitle')}
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    {t('review.masterDescription')}
                  </p>
                </div>
              </div>
            </Card>
          ) : null}

          <UnderstoodLine
            canRedo={canRetry && Boolean(result)}
            isBusy={isGenerating || isContinuing || Boolean(rewritingPlatform)}
            maxRounds={maxRounds}
            onNotRight={onNotRight}
            round={round}
            understood={understood}
          />

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {(result?.drafts ?? [])
              .toSorted(
                (left, right) =>
                  GALLERY_ORDER.indexOf(left.platform) -
                  GALLERY_ORDER.indexOf(right.platform),
              )
              .map((draft) => (
                <DraftCard
                  avatarUrl={avatarUrl}
                  brandName={brandName}
                  draft={draft}
                  images={(result?.campaignImages ?? []).filter(
                    (image) => image.platform === draft.platform,
                  )}
                  isMediaGenerating={isGenerating}
                  isRewriteBusy={isGenerating || Boolean(rewritingPlatform)}
                  isRewriting={rewritingPlatform === draft.platform}
                  isSaving={savingPostIds.includes(draft.postId)}
                  key={draft.postId}
                  masterUrl={result?.imageUrl ?? null}
                  onRetryMedia={canRetryMedia ? onRetryMedia : undefined}
                  onRewrite={canRewrite ? onRewrite : undefined}
                  onVerdict={onVerdict}
                  rewritesRemaining={draftRewritesRemaining[draft.platform]}
                  verdict={verdicts[draft.postId]}
                />
              ))}

            {isGenerating || isPaymentPending || !result
              ? GALLERY_ORDER.filter(
                  (platform) =>
                    !result?.drafts.some(
                      (draft) => draft.platform === platform,
                    ),
                ).map((platform) => (
                  <PostSlot
                    avatarUrl={avatarUrl}
                    brandName={brandName}
                    isFull
                    key={`slot-${platform}`}
                    label={t('review.slotWriting')}
                    platform={platform}
                  />
                ))
              : canRewrite && result.drafts.length > 0
                ? GALLERY_ORDER.filter(
                    (platform) =>
                      !result.drafts.some(
                        (draft) => draft.platform === platform,
                      ),
                  ).map((platform) => (
                    <MissingDraftCard
                      isBusy={Boolean(rewritingPlatform)}
                      isRewriting={rewritingPlatform === platform}
                      key={platform}
                      onRewrite={onRewrite}
                      platform={platform}
                      rewritesRemaining={draftRewritesRemaining[platform]}
                    />
                  ))
                : null}
          </div>

          {!result && !isGenerating && !isPaymentPending && hasTrial ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                label={t('review.tryAgain')}
                onClick={onRetryStart}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              />
            </div>
          ) : null}

          {result && !isGenerating ? (
            <p className="text-xs text-muted-foreground">
              {t(hasTrial ? 'review.trialCredits' : 'review.videoWithCredits')}
            </p>
          ) : null}

          {result &&
          !isGenerating &&
          !result.imageUrl &&
          result.drafts.length > 0 ? (
            <div className="flex flex-wrap items-center gap-3">
              <InlineMessage tone="muted">
                {t('review.imageFailed')}
              </InlineMessage>
              {canRetryMedia ? (
                <Button
                  label={t('review.retryMedia')}
                  onClick={onRetryMedia}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.SECONDARY}
                />
              ) : null}
            </div>
          ) : null}

          {result &&
          !isGenerating &&
          result.drafts.length < ONBOARDING_DRAFT_PLATFORMS.length ? (
            <InlineMessage tone="muted">
              {t(
                result.status === 'unavailable'
                  ? 'review.unavailable'
                  : 'review.partial',
              )}
            </InlineMessage>
          ) : null}

          {phase === 'review' && result ? (
            <div
              aria-label={t('actions.label')}
              className="flex flex-wrap items-center gap-2 pt-1"
              role="toolbar"
            >
              <Button
                isLoading={isContinuing}
                onClick={onAdvance}
                withWrapper={false}
              >
                {t(isLastStep ? 'actions.finish' : 'actions.continue')}
                <ArrowRight aria-hidden="true" className="size-4" />
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
