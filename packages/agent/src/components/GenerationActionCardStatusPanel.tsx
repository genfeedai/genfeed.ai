import { AgentMediaArtifactPreview } from '@genfeedai/agent/components/AgentMediaArtifactPreview';
import type { GenerationActionCardStatus } from '@genfeedai/agent/components/useGenerationActionCard';
import type { GenerationHdOffer } from '@genfeedai/agent/hooks/use-generation-hd-offer';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  ButtonSize,
  ButtonVariant,
  IngredientCategory,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createLibraryAssetRoute,
} from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import GenerationPlaceholder from '@ui/feedback/generation-placeholder/GenerationPlaceholder';
import GenerationStatus from '@ui/feedback/generation-status/GenerationStatus';
import UsageCostNote from '@ui/feedback/usage-cost-note/UsageCostNote';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import {
  ArrowUp,
  Check,
  ExternalLink,
  ImagePlus,
  Paintbrush,
  RefreshCw,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

import { AgentRunFailureCard } from './AgentRunFailureCard';
import { GenerationActionCardQualityBadge } from './GenerationActionCardQualityBadge';

type GenerationActionCardStatusPanelProps = {
  status: GenerationActionCardStatus;
  startedAt?: number;
  /** Selected ratio as `W:H`; the pending tile takes the media's shape. */
  aspectRatio?: string;
  /** Estimated run time for the selected model and settings. */
  estimatedDurationMs?: number;
  isImage: boolean;
  resultUrl: string | null;
  resultId: string | null;
  error: string | null;
  generationType: string;
  qualityScore: number | undefined;
  qualityFeedback: string[] | undefined;
  onRetry: () => void;
  onRegenerateProp: (() => void) | undefined;
  onUseAsReference?: () => void;
  /** #4670 — creates a Studio handoff for this result and opens it. Renders
   * the control only when provided. */
  onOpenInStudio?: () => void;
  onAcceptPilot?: () => void;
  onRejectPilot?: () => void;
  pilotDurationSeconds?: number | null;
  isPilotCeilingReached?: boolean;
  paidRejectedCount?: number;
  /** Set while a finished draft can be made again in HD, with its price. */
  hdOffer?: GenerationHdOffer | null;
  onMakeHd?: () => void;
};

export function GenerationActionCardStatusPanel({
  status,
  startedAt,
  aspectRatio,
  estimatedDurationMs,
  isImage,
  resultUrl,
  resultId,
  error,
  generationType,
  qualityScore,
  qualityFeedback,
  onRetry,
  onRegenerateProp,
  onUseAsReference,
  onOpenInStudio,
  onAcceptPilot,
  onRejectPilot,
  pilotDurationSeconds,
  isPilotCeilingReached,
  paidRejectedCount,
  hdOffer,
  onMakeHd,
}: GenerationActionCardStatusPanelProps): ReactElement | null {
  const translate = useTranslations('agent.generationActionCard');
  const translateStatus = useTranslations('ui.generationStatus');
  const { href } = useOrgUrl();
  const creditsRemaining = useAgentChatStore((s) => s.creditsRemaining);

  if (status === 'idle') return null;

  if (status === 'generating') {
    return (
      <GenerationPlaceholder
        label={translateStatus('generating', { asset: generationType })}
        startedAt={startedAt}
        estimatedDurationMs={estimatedDurationMs}
        aspectRatio={aspectRatio?.replace(':', ' / ')}
      >
        <GenerationStatus
          status="generating"
          startedAt={startedAt}
          assetLabel={generationType}
          compact
          isStacked
        />
      </GenerationPlaceholder>
    );
  }

  if (status === 'error') {
    return (
      <AgentRunFailureCard
        className="mb-0"
        onRetry={isPilotCeilingReached ? undefined : onRetry}
        error={
          isPilotCeilingReached
            ? translate('pilotCeilingReached', {
                count: paidRejectedCount ?? 3,
              })
            : (error ?? 'Generation failed')
        }
      />
    );
  }

  if (status === 'declined') {
    return <InlineMessage tone="muted">{translate('declined')}</InlineMessage>;
  }

  if (status === 'pilot_review') {
    return (
      <div className="space-y-2">
        {resultUrl ? (
          <AgentMediaArtifactPreview
            assets={[{ kind: 'video', title: 'Pilot preview', url: resultUrl }]}
            displayMode="featured"
          />
        ) : null}
        <p className="text-sm text-muted-foreground">
          {translate('pilotReviewTitle', {
            seconds: pilotDurationSeconds ?? 0,
          })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant={ButtonVariant.DEFAULT}
            size={ButtonSize.SM}
            onClick={onAcceptPilot}
            ariaLabel={translate('acceptFullRunAria')}
            className="flex-1"
          >
            <Check className="size-3.5" />
            {translate('acceptFullRun')}
          </Button>
          <Button
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.SM}
            onClick={onRejectPilot}
            ariaLabel={translate('rejectPilotAria')}
            className="flex-1"
          >
            <X className="size-3.5" />
            {translate('rejectPilot')}
          </Button>
        </div>
      </div>
    );
  }

  const makeHdButton =
    status === 'done' && hdOffer ? (
      <div className="space-y-1">
        <Button
          variant={ButtonVariant.DEFAULT}
          size={ButtonSize.SM}
          onClick={onMakeHd}
          className="w-full"
        >
          <ArrowUp className="size-3.5" />
          {generationType === 'video'
            ? translate('makeHdVideo', { seconds: hdOffer.duration })
            : translate('makeHd')}
        </Button>
        <UsageCostNote
          credits={hdOffer.estimatedCredits}
          maximumCredits={hdOffer.maximumCredits}
          remaining={creditsRemaining}
        />
      </div>
    ) : null;

  if (status === 'done' && resultUrl) {
    const libraryHref = href(
      createLibraryAssetRoute(
        generationType === 'video'
          ? IngredientCategory.VIDEO
          : IngredientCategory.IMAGE,
        resultId ?? '',
      ),
    );
    // Only the video editor accepts a source asset by id
    // (`/editor?video=`); no Studio route consumes an image id, so
    // the edit control is offered for video results only.
    const editorHref =
      generationType === 'video' && resultId
        ? href(
            `${APP_ROUTES.STUDIO.EDITOR}?video=${encodeURIComponent(resultId)}`,
          )
        : undefined;

    return (
      <div className="space-y-2">
        <AgentMediaArtifactPreview
          assets={[
            {
              kind: isImage ? 'image' : 'video',
              title: 'Generated result',
              url: resultUrl,
            },
          ]}
          displayMode="featured"
        />
        {qualityScore !== undefined && (
          <GenerationActionCardQualityBadge
            score={qualityScore}
            feedback={qualityFeedback}
            onRegenerate={onRegenerateProp ?? onRetry}
          />
        )}
        {makeHdButton}
        <div className="flex flex-wrap gap-2">
          {onUseAsReference ? (
            <Button
              variant={ButtonVariant.SECONDARY}
              size={ButtonSize.SM}
              onClick={onUseAsReference}
              className="flex-1"
            >
              <ImagePlus className="size-3.5" />
              Use as input
            </Button>
          ) : null}
          {editorHref ? (
            <Button
              asChild
              variant={
                makeHdButton ? ButtonVariant.SECONDARY : ButtonVariant.DEFAULT
              }
              size={ButtonSize.SM}
              className="flex-1"
              withWrapper={false}
            >
              <Link href={editorHref}>
                <Paintbrush className="size-3.5" />
                {translate('editResult')}
              </Link>
            </Button>
          ) : null}
          {onOpenInStudio ? (
            <Button
              variant={ButtonVariant.SECONDARY}
              size={ButtonSize.SM}
              onClick={onOpenInStudio}
              className="flex-1"
            >
              <ExternalLink className="size-3.5" />
              {translate('reuseSettings')}
            </Button>
          ) : null}
          <Button
            asChild
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.SM}
            className="flex-1"
            withWrapper={false}
          >
            <Link href={libraryHref}>{translate('viewInLibrary')}</Link>
          </Button>
          <Button
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.SM}
            onClick={onRetry}
            className="flex-1"
          >
            <RefreshCw className="size-3.5" />
            Regenerate
          </Button>
        </div>
      </div>
    );
  }

  // The result itself is in the conversation, so only the next step is here.
  return makeHdButton;
}
