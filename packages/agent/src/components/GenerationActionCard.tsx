import { useAgentGenerationReviewDock } from '@genfeedai/agent/components/AgentGenerationReviewDockContext';
import { AgentThreadUpdateNotice } from '@genfeedai/agent/components/AgentThreadUpdateNotice';
import type {
  AgentUiActionHandler,
  AgentUiActionOf,
} from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import type { ThreadAsset } from '@genfeedai/agent/utils/extract-thread-assets';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { buildGenerationEtaSnapshot } from '@helpers/generation-eta.helper';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import GenerationHarnessReceipt from '@ui/ingredients/tabs/prompts/GenerationHarnessReceipt';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { Image, ImagePlus, Video } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';

import { GenerationActionCanvas } from './GenerationActionCanvas';
import { GenerationActionCardControls } from './GenerationActionCardControls';
import { GenerationActionCardHeader } from './GenerationActionCardHeader';
import { GenerationActionCardStatusPanel } from './GenerationActionCardStatusPanel';
import { GenerationReviewDock } from './GenerationReviewDock';
import { useGenerationActionCard } from './useGenerationActionCard';

interface GenerationActionCardProps {
  action: AgentUiActionOf<'generation_action_card'>;
  apiService: AgentApiService;
  defaultCollapsed?: boolean;
  /** Another action holds the thread, so the docked review waits. */
  isInert?: boolean;
  qualityScore?: number;
  qualityFeedback?: string[];
  onRegenerate?: () => void;
  onUiAction?: AgentUiActionHandler;
  /**
   * #4670 Open in Studio: called with a ready-to-navigate Studio generate
   * URL once the handoff is created. Renders the control beside Generate/
   * Decline (and on the completed result) only when provided — inert until
   * a host (e.g. the Agent page) wires actual navigation.
   */
  onOpenInStudio?: (studioUrl: string) => void;
  className?: string;
}

function statusLabelFor(
  status:
    | 'idle'
    | 'generating'
    | 'done'
    | 'error'
    | 'declined'
    | 'pilot_review',
): string | null {
  switch (status) {
    case 'generating':
      return 'Generating…';
    case 'done':
      return 'Done';
    case 'error':
      return 'Failed';
    case 'declined':
      return 'Declined';
    case 'pilot_review':
      return 'Pilot ready';
    default:
      return null;
  }
}

export function GenerationActionCard({
  action,
  apiService,
  defaultCollapsed = false,
  isInert = false,
  qualityScore,
  qualityFeedback,
  onRegenerate,
  onUiAction,
  onOpenInStudio,
  className,
}: GenerationActionCardProps): ReactElement {
  const translate = useTranslations('agent.generationActionCard');
  const dock = useAgentGenerationReviewDock();
  const {
    generationType,
    generationStartedAt,
    prompt,
    setPrompt,
    aspectRatio,
    duration,
    outputs,
    maxOutputs,
    status,
    resultUrl,
    resultId,
    generationHarness,
    error,
    modelsLoading,
    modelsError,
    isAllowlistEmpty,
    isReviewBlocked,
    retryLoadModels,
    filteredModels,
    hasImageInput,
    modelChoiceFailure,
    modelSelection,
    availableAspectRatios,
    showDuration,
    durationOptions,
    estimatedCredits,
    maximumCredits,
    isEstimateAvailable,
    isEstimatePending,
    estimateUnavailableReason,
    resolvedModelKey,
    endFrameId,
    textareaRef,
    onRegenerateProp,
    handleRetryVoid,
    handleGenerateVoid,
    handleMakeHd,
    hdOffer,
    handleAcceptPilotVoid,
    handleRejectPilot,
    handleDecline,
    canDecline,
    hasStarted,
    isDeclineInFlight,
    canOpenInStudio,
    handleOpenInStudioVoid,
    handleStop,
    isPilotCeilingReached,
    paidRejectedCount,
    pilotDurationSeconds,
    handleToggleReference,
    handleUseResultAsReference,
    handleModelChange,
    handleAspectRatioChange,
    handleDurationChange,
    handleOutputsChange,
    referenceIds,
    referenceNotice,
    resolution,
    resolutionOptions,
    startFrameId,
    supportsEndFrame,
    supportsInterpolation,
    supportsVideoReferences,
    videoReferenceIds,
    handleResolutionChange,
    handleToggleEndFrame,
    handleToggleStartFrame,
    handleToggleVideoReference,
  } = useGenerationActionCard({
    action,
    apiService,
    onRegenerate,
    onUiAction,
    onOpenInStudio,
  });

  // Docked generation starts as a compact inferred-mode strip; settings open
  // on demand. Errors and pilot review expand automatically because they need
  // a decision, while ordinary idle cards can still default open elsewhere.
  const needsDecision =
    status === 'error' || status === 'pilot_review' || status === 'declined';
  const [isCollapsed, setIsCollapsed] = useState(
    defaultCollapsed && !needsDecision,
  );
  const [videoReferenceMode, setVideoReferenceMode] = useState<
    'startFrame' | 'endFrame' | 'videoReference'
  >('startFrame');
  const [isReferencesOpen, setIsReferencesOpen] = useState(false);

  useResetOnChange([status], () => {
    if (needsDecision) {
      setIsCollapsed(false);
    }
  });

  if (
    (videoReferenceMode === 'endFrame' && !supportsEndFrame) ||
    (videoReferenceMode === 'videoReference' && !supportsVideoReferences)
  ) {
    setVideoReferenceMode('startFrame');
  }

  const handleToggleAssetReference = useCallback(
    (asset: ThreadAsset) => {
      if (generationType === 'image') {
        handleToggleReference(asset.id);
        return;
      }
      if (videoReferenceMode === 'endFrame') {
        handleToggleEndFrame(asset.id);
        return;
      }
      if (videoReferenceMode === 'videoReference') {
        handleToggleVideoReference(asset.id);
        return;
      }
      handleToggleStartFrame(asset.id);
    },
    [
      generationType,
      handleToggleEndFrame,
      handleToggleReference,
      handleToggleStartFrame,
      handleToggleVideoReference,
      videoReferenceMode,
    ],
  );

  const handleUseAsReference = useCallback(() => {
    handleUseResultAsReference();
    setIsCollapsed(false);
  }, [handleUseResultAsReference]);

  const isImage = generationType === 'image';
  const estimatedDurationMs = buildGenerationEtaSnapshot({
    type: isImage ? 'image' : 'video',
    model: resolvedModelKey ?? undefined,
    resolution: resolution || undefined,
    durationSeconds: isImage ? undefined : duration,
    outputCount: isImage ? (outputs ?? undefined) : undefined,
  })?.estimatedDurationMs;
  const Icon = isImage ? Image : Video;

  const controlProps = {
    prompt,
    onPromptChange: setPrompt,
    textareaRef,
    isDisabled: status === 'generating',
    modelsLoading,
    modelsError,
    isAllowlistEmpty,
    onRetryLoadModels: retryLoadModels,
    filteredModels,
    hasImageInput,
    modelSelection,
    onModelChange: handleModelChange,
    outputs,
    maxOutputs,
    onOutputsChange: handleOutputsChange,
    aspectRatio,
    availableAspectRatios,
    onAspectRatioChange: handleAspectRatioChange,
    showDuration,
    duration,
    durationOptions,
    estimatedCredits,
    maximumCredits,
    isEstimateAvailable,
    isEstimatePending,
    estimateUnavailableReason,
    resolvedModelKey,
    onDurationChange: handleDurationChange,
    resolution,
    resolutionOptions,
    onResolutionChange: handleResolutionChange,
    isImage,
    isPromptEmpty: !prompt.trim() || isReviewBlocked,
    showGenerate:
      (status === 'idle' || status === 'error') && !isPilotCeilingReached,
    showDecline: canDecline,
    showStop: status === 'generating',
    onGenerate: handleGenerateVoid,
    onDecline: handleDecline,
    onOpenInStudio: canOpenInStudio ? handleOpenInStudioVoid : undefined,
    onStop: handleStop,
  };

  const referenceRoleControl = !isImage ? (
    <SegmentedControl
      ariaLabel={translate('videoReferenceRoleAria')}
      onValueChange={setVideoReferenceMode}
      options={[
        { label: translate('startFrame'), value: 'startFrame' },
        ...(supportsEndFrame
          ? [
              {
                isDisabled: supportsInterpolation && !startFrameId,
                label: translate('endFrame'),
                value: 'endFrame' as const,
              },
            ]
          : []),
        ...(supportsVideoReferences
          ? [
              {
                label: translate('videoReference'),
                value: 'videoReference' as const,
              },
            ]
          : []),
      ]}
      size="sm"
      value={videoReferenceMode}
    />
  ) : null;
  const noticeLines = (
    <>
      <AgentThreadUpdateNotice failure={modelChoiceFailure} />
      {referenceNotice ? (
        <InlineMessage size="xs" tone="warning">
          {referenceNotice}
        </InlineMessage>
      ) : null}
    </>
  );
  const referenceCanvas = (
    <GenerationActionCanvas
      assetType={
        !isImage && videoReferenceMode === 'videoReference' ? 'video' : 'image'
      }
      generationType={generationType}
      currentResult={
        resultId && resultUrl ? { id: resultId, url: resultUrl } : null
      }
      isDisabled={status === 'generating'}
      referenceIds={
        isImage
          ? referenceIds
          : videoReferenceMode === 'endFrame'
            ? endFrameId
              ? [endFrameId]
              : []
            : videoReferenceMode === 'videoReference'
              ? videoReferenceIds
              : startFrameId
                ? [startFrameId]
                : []
      }
      selectionLabel={
        isImage
          ? translate('generationReference')
          : videoReferenceMode === 'endFrame'
            ? translate('endFrame')
            : videoReferenceMode === 'videoReference'
              ? translate('videoReference')
              : translate('startFrame')
      }
      onToggleReference={handleToggleAssetReference}
    />
  );

  const needsPromptBarWait =
    !hasStarted &&
    !isDeclineInFlight &&
    (status === 'idle' || status === 'error');

  if (
    needsPromptBarWait &&
    dock.dockElement &&
    dock.activeActionId === action.id
  ) {
    return createPortal(
      <GenerationReviewDock
        Icon={Icon}
        error={error}
        isUpdating={isInert}
        title={action.title}
      >
        <GenerationActionCardControls
          {...controlProps}
          isDisabled={isInert}
          isPromptEmpty={controlProps.isPromptEmpty || isInert}
          variant="docked"
        />
        {referenceRoleControl}
        {noticeLines}
        <div>
          <Button
            ariaLabel={translate('referencesAria')}
            aria-expanded={isReferencesOpen}
            icon={<ImagePlus className="size-3.5" />}
            isDisabled={isInert}
            label={translate('references')}
            onClick={() => setIsReferencesOpen((current) => !current)}
            size={ButtonSize.XS}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        </div>
        {isReferencesOpen ? referenceCanvas : null}
      </GenerationReviewDock>,
      dock.dockElement,
    );
  }

  if (
    dock.activeActionId !== null &&
    dock.activeActionId !== action.id &&
    needsPromptBarWait &&
    status === 'idle'
  ) {
    return (
      <div
        className={cn(
          'group/card relative mt-2 overflow-hidden border border-border bg-background/70',
          className,
        )}
      >
        <GenerationActionCardHeader
          Icon={Icon}
          isCollapsed
          statusLabel={translate('replaced')}
          title={action.title}
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        'group/card relative mt-2 overflow-hidden border border-border bg-background/70 backdrop-blur-xl backdrop-saturate-150',
        className,
      )}
    >
      <GenerationActionCardHeader
        Icon={Icon}
        title={action.title}
        isCollapsed={isCollapsed}
        statusLabel={statusLabelFor(status)}
        startedAt={generationStartedAt}
        onStop={status === 'generating' ? handleStop : undefined}
        onToggleCollapsed={() => setIsCollapsed((current) => !current)}
      />

      {generationHarness ? (
        <div className="p-3">
          <GenerationHarnessReceipt receipt={generationHarness} />
        </div>
      ) : null}

      {isCollapsed ? (
        status === 'done' ||
        status === 'pilot_review' ||
        status === 'declined' ? (
          <div className="border-t border-border p-3">
            <GenerationActionCardStatusPanel
              status={status}
              startedAt={generationStartedAt}
              aspectRatio={aspectRatio}
              estimatedDurationMs={estimatedDurationMs}
              isImage={isImage}
              resultUrl={resultUrl}
              resultId={resultId}
              error={error}
              generationType={generationType}
              qualityScore={qualityScore}
              qualityFeedback={qualityFeedback}
              onRetry={handleRetryVoid}
              onRegenerateProp={onRegenerateProp}
              onUseAsReference={handleUseAsReference}
              onOpenInStudio={
                canOpenInStudio ? handleOpenInStudioVoid : undefined
              }
              onAcceptPilot={handleAcceptPilotVoid}
              onRejectPilot={handleRejectPilot}
              pilotDurationSeconds={pilotDurationSeconds}
              isPilotCeilingReached={isPilotCeilingReached}
              paidRejectedCount={paidRejectedCount}
              hdOffer={hdOffer}
              onMakeHd={handleMakeHd}
            />
          </div>
        ) : null
      ) : (
        <div className="space-y-2 p-3">
          <GenerationActionCardControls {...controlProps} />

          {referenceRoleControl}

          {noticeLines}

          {status === 'error' ? (
            <GenerationActionCardStatusPanel
              status={status}
              startedAt={generationStartedAt}
              aspectRatio={aspectRatio}
              estimatedDurationMs={estimatedDurationMs}
              isImage={isImage}
              resultUrl={resultUrl}
              resultId={resultId}
              error={error}
              generationType={generationType}
              qualityScore={qualityScore}
              qualityFeedback={qualityFeedback}
              onRetry={handleRetryVoid}
              onRegenerateProp={onRegenerateProp}
              onUseAsReference={handleUseAsReference}
              onAcceptPilot={handleAcceptPilotVoid}
              onRejectPilot={handleRejectPilot}
              pilotDurationSeconds={pilotDurationSeconds}
              isPilotCeilingReached={isPilotCeilingReached}
              paidRejectedCount={paidRejectedCount}
            />
          ) : null}

          {referenceCanvas}

          {status !== 'error' ? (
            <GenerationActionCardStatusPanel
              status={status}
              startedAt={generationStartedAt}
              aspectRatio={aspectRatio}
              estimatedDurationMs={estimatedDurationMs}
              isImage={isImage}
              resultUrl={resultUrl}
              resultId={resultId}
              error={error}
              generationType={generationType}
              qualityScore={qualityScore}
              qualityFeedback={qualityFeedback}
              onRetry={handleRetryVoid}
              onRegenerateProp={onRegenerateProp}
              onUseAsReference={handleUseAsReference}
              onOpenInStudio={
                canOpenInStudio ? handleOpenInStudioVoid : undefined
              }
              onAcceptPilot={handleAcceptPilotVoid}
              onRejectPilot={handleRejectPilot}
              pilotDurationSeconds={pilotDurationSeconds}
              isPilotCeilingReached={isPilotCeilingReached}
              paidRejectedCount={paidRejectedCount}
              hdOffer={hdOffer}
              onMakeHd={handleMakeHd}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}
