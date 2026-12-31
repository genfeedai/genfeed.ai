import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  ComponentSize,
} from '@genfeedai/contracts';
import type {
  HookClipApprovalAction,
  HookClipApprovalStatus,
} from '@genfeedai/contracts/interfaces';
import {
  CLIPPER_SOURCE_NO_SPEECH_FAILURE,
  CLIPPER_SOURCE_TOO_LONG_CODE,
} from '@genfeedai/contracts/interfaces';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import Card from '@ui/card/Card';
import CollectionGrid from '@ui/collection/CollectionGrid';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Progress } from '@ui/primitives/progress';
import Spinner from '@ui/primitives/spinner';
import { Textarea } from '@ui/primitives/textarea';
import { Check, Film, Scissors, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ClipperProgressViewProps } from '@/props/studio/clipper.props';
import ClipperResultCard from './ClipperResultCard';
import ClipperSourceFailureActions from './ClipperSourceFailureActions';

export default function ClipperProgressView({
  clipsService,
  error,
  isSubmitting,
  onRetryFailedClips,
  onRetrySource,
  onUploadInstead,
  project,
  selectedCount,
  uploadProgress,
}: ClipperProgressViewProps) {
  const t = useTranslations('pages.studioClipper');
  const [feedback, setFeedback] = useState('');
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [isDecisionSubmitting, setIsDecisionSubmitting] = useState(false);
  const [submittedApproval, setSubmittedApproval] = useState<{
    sourceAttempt?: number;
    sourceState?: HookClipApprovalStatus['state'];
    status: HookClipApprovalStatus;
  } | null>(null);
  const serverApproval = project.hookApproval;
  const approval =
    submittedApproval &&
    submittedApproval.sourceAttempt === serverApproval?.attempt &&
    submittedApproval.sourceState === serverApproval?.state
      ? submittedApproval.status
      : serverApproval;

  const submitDecision = async (action: HookClipApprovalAction) => {
    setDecisionError(null);
    setIsDecisionSubmitting(true);
    try {
      const result = await clipsService.submitHookApproval(project.projectId, {
        action,
        ...(feedback.trim() ? { feedback: feedback.trim() } : {}),
      });
      setSubmittedApproval({
        sourceAttempt: serverApproval?.attempt,
        sourceState: serverApproval?.state,
        status: result,
      });
      if (action !== 'approve') {
        setFeedback('');
      }
    } catch (error: unknown) {
      setDecisionError(getJsonApiErrorMessage(error, t('hookDecisionFailed')));
    } finally {
      setIsDecisionSubmitting(false);
    }
  };

  // The source never became usable, so no clip was attempted.
  const isSourceFailed =
    project.status === 'failed' && project.source?.status === 'failed';
  const isAwaitingHookApproval = approval?.state === 'awaiting_confirmation';
  const isGeneratingHook = approval?.state === 'generating_hook';
  const pendingDescription =
    selectedCount > 0
      ? project.mode === 'raw-cut'
        ? t('cuttingSelectedHighlights', { count: selectedCount })
        : t('generatingAvatarClips', { count: selectedCount })
      : project.mode === 'raw-cut'
        ? t('processingRawCuts')
        : t('processingAvatarClips');
  const statusHeading = isAwaitingHookApproval
    ? t('reviewHookClip')
    : isGeneratingHook
      ? approval?.lastAction === 'request_changes'
        ? t('regeneratingHookClip')
        : t('generatingHookClip')
      : approval?.state === 'resuming' || approval?.state === 'approved'
        ? t('generatingRemainingClips')
        : approval?.state === 'rejected'
          ? t('hookClipRejected')
          : project.status === 'completed'
            ? t('clipsReady')
            : project.status === 'partially-completed'
              ? t('someClipsAreReady')
              : isSourceFailed
                ? t('sourceFailedHeading')
                : project.status === 'failed'
                  ? t('clipperGenerationFailed')
                  : t('generatingClips');
  const canRetryFailedClips =
    project.status === 'partially-completed' ||
    (project.status === 'failed' &&
      project.source?.status !== 'failed' &&
      project.clips.some(
        (clip) => clip.status === 'failed' || clip.status === 'degraded',
      ));

  return (
    <div>
      <div className="mb-8">
        <div className="flex items-center gap-3">
          <Film className="size-5 text-primary" />
          <h2 className="text-2xl font-semibold text-foreground">
            {statusHeading}
          </h2>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          {isAwaitingHookApproval
            ? t('remainingClipsAfterApproval', {
                count: approval.remainingClipCount,
              })
            : isGeneratingHook
              ? t('hookOnlyGenerating')
              : approval?.state === 'resuming' || approval?.state === 'approved'
                ? t('hookApprovedReuse')
                : approval?.state === 'rejected'
                  ? (approval.feedback ?? t('runStoppedBeforeRemaining'))
                  : project.status === 'completed' ||
                      project.status === 'partially-completed'
                    ? t('doneClipCount', { count: project.clips.length })
                    : isSourceFailed
                      ? project.source?.failure?.retryable
                        ? t('sourceFailedDescription')
                        : t('sourceFailedNoClips')
                      : project.status === 'failed'
                        ? canRetryFailedClips
                          ? t('pipelineFailed')
                          : t('pipelineFailedNoRetry')
                        : pendingDescription}
        </p>

        {project.status === 'failed' && !isSourceFailed && project.error ? (
          <Alert className="mt-4" role="status" variant="destructive">
            {project.error}
          </Alert>
        ) : null}

        {project.status !== 'completed' &&
          project.status !== 'partially-completed' &&
          project.status !== 'failed' && (
            <div className="mt-4 flex items-center gap-3">
              <Progress
                isIndeterminate
                aria-label={project.status}
                className="flex-1"
                size="sm"
              />
              <span className="text-xs capitalize text-muted-foreground">
                {project.status}
              </span>
            </div>
          )}
      </div>

      {project.source?.status === 'failed' && project.source.failure ? (
        <Card padding={CardPadding.LG} className="mb-6">
          <div>
            <h3 className="text-sm font-medium text-foreground">
              {t('sourceProcessingFailed')}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {project.source.kind === 'youtube' &&
              project.source.failure?.code !== CLIPPER_SOURCE_TOO_LONG_CODE &&
              project.source.failure?.code !==
                CLIPPER_SOURCE_NO_SPEECH_FAILURE.code
                ? t('youtubeSourceUnsupported')
                : project.source.failure.message}
            </p>
          </div>
          <ClipperSourceFailureActions
            error={error}
            isSubmitting={isSubmitting}
            mode={project.mode}
            onRetrySource={onRetrySource}
            onUploadInstead={onUploadInstead}
            source={project.source}
            uploadProgress={uploadProgress}
          />
        </Card>
      ) : null}

      {canRetryFailedClips ? (
        <Card padding={CardPadding.LG} className="mb-6">
          <div>
            <h3 className="text-sm font-medium text-foreground">
              {t('someClipsFailed')}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('retryFailedClipsHint')}
            </p>
          </div>
          <Button
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
            isDisabled={isSubmitting}
            onClick={onRetryFailedClips}
          >
            {t('retryFailedClips')}
          </Button>
        </Card>
      ) : null}

      {isAwaitingHookApproval ? (
        <Card padding={CardPadding.LG} gap={CardGap.LG} className="mb-6">
          <div>
            <h3 className="text-sm font-medium text-foreground">
              {t('hookApproval')}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('hookApprovalDescription')}
            </p>
          </div>
          <Textarea
            aria-label={t('hookReviewFeedbackAria')}
            className="min-h-20"
            placeholder={t('hookReviewPlaceholder')}
            value={feedback}
            onChange={(event) => setFeedback(event.target.value)}
          />
          {decisionError ? (
            <InlineMessage tone="error">{decisionError}</InlineMessage>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
              isDisabled={isDecisionSubmitting || feedback.trim().length === 0}
              isLoading={isDecisionSubmitting}
              onClick={() => void submitDecision('request_changes')}
              icon={<Scissors className="size-3.5" />}
            >
              {t('requestChanges')}
            </Button>
            <Button
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
              withWrapper={false}
              isDisabled={isDecisionSubmitting}
              isLoading={isDecisionSubmitting}
              onClick={() => void submitDecision('approve')}
              icon={<Check className="size-3.5" />}
            >
              {t('approveHook')}
            </Button>
            <Button
              size={ButtonSize.SM}
              variant={ButtonVariant.DESTRUCTIVE}
              withWrapper={false}
              isDisabled={isDecisionSubmitting || feedback.trim().length === 0}
              isLoading={isDecisionSubmitting}
              onClick={() => void submitDecision('reject')}
              icon={<X className="size-3.5" />}
            >
              {t('rejectRun')}
            </Button>
          </div>
        </Card>
      ) : null}

      {project.clips.length > 0 ? (
        <CollectionGrid maxColumns={3}>
          {project.clips.map((clip) => (
            <ClipperResultCard
              key={clip.id}
              clip={clip}
              clipsService={clipsService}
              mode={project.mode}
              projectId={project.projectId}
            />
          ))}
        </CollectionGrid>
      ) : (
        project.status !== 'completed' &&
        project.status !== 'partially-completed' &&
        project.status !== 'failed' && (
          <Card
            padding={CardPadding.XL}
            bodyClassName="min-h-48 items-center justify-center"
          >
            <Spinner className="mb-4" size={ComponentSize.LG} tone="primary" />
            <p className="text-sm text-muted-foreground">
              {project.mode === 'raw-cut'
                ? t('processingCaptionedRawCuts')
                : t('processingAvatarClipsEllipsis')}
            </p>
          </Card>
        )
      )}
    </div>
  );
}
