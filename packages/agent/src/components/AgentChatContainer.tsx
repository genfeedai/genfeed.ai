import { AgentAcpPermissionStack } from '@genfeedai/agent/components/AgentAcpPermissionCard';
import { AgentArchivedComposerBar } from '@genfeedai/agent/components/AgentArchivedComposerBar';
import {
  AgentChatContainerThreadView,
  selectActiveWorkEvent,
} from '@genfeedai/agent/components/AgentChatContainerThreadView';
import { AgentChatEmptyState } from '@genfeedai/agent/components/AgentChatEmptyState';
import { AgentChatPromptBar } from '@genfeedai/agent/components/AgentChatPromptBar';
import { AgentChatSuggestionsBar } from '@genfeedai/agent/components/AgentChatSuggestionsBar';
import {
  type AgentComposerNotice,
  AgentComposerNotices,
} from '@genfeedai/agent/components/AgentComposerNotices';
import { AgentComposerPicker } from '@genfeedai/agent/components/AgentComposerPicker';
import { AgentConversationSkeleton } from '@genfeedai/agent/components/AgentConversationSkeleton';
import { AgentDesktopThreadStatus } from '@genfeedai/agent/components/AgentDesktopThreadStatus';
import { AgentGenerationReviewDockContext } from '@genfeedai/agent/components/AgentGenerationReviewDockContext';
import { AgentInlineVariationStrip } from '@genfeedai/agent/components/AgentInlineVariationStrip';
import { AgentRemotePermissionStack } from '@genfeedai/agent/components/AgentRemotePermissionStack';
import { AgentThreadUpdateNotice } from '@genfeedai/agent/components/AgentThreadUpdateNotice';
import { AgentWebLocalCliNotice } from '@genfeedai/agent/components/AgentWebLocalCliNotice';
import type { AgentChatContainerProps } from '@genfeedai/agent/components/agent-chat-container.types';
import { useConversationComposerShell } from '@genfeedai/agent/components/ConversationComposerShellContext';
import { AGENT_CONVERSATION_TRACK_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import { useAgentChatContainer } from '@genfeedai/agent/hooks/use-agent-chat-container';
import { useAgentModelChoices } from '@genfeedai/agent/hooks/use-agent-model-choices';
import { useAgentRuntimeSelection } from '@genfeedai/agent/hooks/use-agent-runtime-selection';
import {
  canSendToComputer,
  useAgentThreadComputer,
} from '@genfeedai/agent/hooks/use-agent-thread-computer';
import { useOverlayElementHeight } from '@genfeedai/agent/hooks/use-overlay-element-height';
import { useStableSocketConnectionState } from '@genfeedai/agent/hooks/use-stable-socket-connection-state';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { selectActiveRun } from '@genfeedai/agent/stores/agent-chat.store.run';
import { useDesktopStudioThread } from '@genfeedai/agent/stores/desktop-studio.store';
import { isDesktopCliRuntimeKey } from '@genfeedai/agent/utils/agent-runtime-options.util';
import { isAgentRunActive } from '@genfeedai/agent/utils/agent-thread-snapshot.util';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import { resolveComposerTranscriptPaddingPx } from '@genfeedai/agent/utils/resolve-composer-transcript-padding.util';
import { selectActiveGenerationReviewId } from '@genfeedai/agent/utils/select-active-generation-review.util';
import { useIsChoosingModels } from '@genfeedai/contexts/user/use-is-choosing-models/use-is-choosing-models';
import { readAgentLocalTurnId } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Alert } from '@ui/primitives/alert';
import { useTranslations } from 'next-intl';
import { type ReactElement, useCallback, useMemo, useState } from 'react';

export type { AgentChatContainerProps } from '@genfeedai/agent/components/agent-chat-container.types';

export function AgentChatContainer({
  knowledgeSelection,
  knowledgeSection,
  apiService,
  composerAction,
  readOnlyNotice,
  isLoadingThread = false,
  isReadOnly = false,
  placeholder,
  emptyStateTitle = 'Start a thread',
  emptyStateDescription = 'Ask me to generate images, create posts, check analytics, and more',
  suggestedActions,
  renderStartScreen,
  showSuggestedActionsWhenNotEmpty = false,
  onCopy,
  onRegenerate,
  onOAuthConnect,
  onBrandCreate,
  onOpenInStudio,
  onCreateFollowUpTasks,
  onSelectIngredient,
  onUnarchive,
  isStreaming = false,
  promptBarLayoutMode = 'fixed',
  isWideLayout = false,
  workspacePlanningTaskId = null,
}: AgentChatContainerProps): ReactElement {
  const translateReviewDock = useTranslations(
    'agent.generationActionCard.dock',
  );
  const translateInputRequest = useTranslations('agent.inputRequest');
  const composerShell = useConversationComposerShell();
  const [reviewDockElement, setReviewDockElement] =
    useState<HTMLElement | null>(null);
  const [composerOverlayElement, setComposerOverlayElement] =
    useState<HTMLElement | null>(null);
  // The surface portal target contains the prompt stack, while its parent owns
  // the dock's bottom inset. Measure the whole dock so the final timeline row
  // can scroll clear of it instead of stopping flush against its top edge.
  const measuredComposerOverlayElement =
    composerShell?.placement === 'surface' && composerShell.portalTarget
      ? composerShell.portalTarget.parentElement
      : (composerShell?.portalTarget ?? composerOverlayElement);
  const composerOverlayHeightPx = useOverlayElementHeight(
    measuredComposerOverlayElement,
  );
  const creditsRemaining = useAgentChatStore((state) => state.creditsRemaining);
  // Desktop only: pick Claude Code / Codex (user's own subscription) or a
  // hosted Genfeed runtime for this thread.
  const runtimeSelection = useAgentRuntimeSelection({
    apiService,
    isActive: getGenfeedDesktopBridge() !== null,
  });
  const { modelChoices, onModelChoiceChange, updateFailure } =
    useAgentModelChoices({ apiService });
  const isChoosingModels = useIsChoosingModels();
  const activeThreadId = useAgentChatStore((state) => state.activeThreadId);
  const threadComputer = useAgentThreadComputer(
    apiService,
    !isReadOnly && runtimeSelection.webBlockedRuntime ? activeThreadId : null,
  );
  const canPickRuntime =
    !runtimeSelection.webBlockedRuntime &&
    (runtimeSelection.hasDesktopCliRuntimes ||
      runtimeSelection.runtimeNotice !== null);
  const composerPicker =
    isReadOnly || !(canPickRuntime || isChoosingModels) ? null : (
      <>
        <AgentComposerPicker
          apiService={apiService}
          creditsAvailable={creditsRemaining}
          isChoosingModels={isChoosingModels}
          modelChoices={modelChoices}
          onModelChoiceChange={onModelChoiceChange}
          runtimeSelection={canPickRuntime ? runtimeSelection : undefined}
        />
        {composerAction}
      </>
    );
  const setActiveThread = useAgentChatStore((state) => state.setActiveThread);
  const startupPhase = useAgentChatStore((state) => state.desktopStartupPhase);
  const parentThreadId =
    useDesktopStudioThread(activeThreadId).lineage?.parentThreadId ?? null;
  const startingPhase =
    startupPhase && startupPhase !== 'ready' ? startupPhase : null;
  // A turn running on a computer is followed and stopped from here. Switching
  // the thread away would end it, so that is offered once it is over.
  const isLocalRunLive = useAgentChatStore((state) => {
    const run = selectActiveRun(state);
    return (
      readAgentLocalTurnId(run.runId) !== null && isAgentRunActive(run.status)
    );
  });
  // In the plain web app a thread bound to a local CLI cannot send: the
  // notice offers the two ways forward. Desktop shows why a CLI is not ready.
  // The composer shows these one at a time, with its own notices.
  const threadUpdateFailure =
    [updateFailure, runtimeSelection.updateFailure].find(
      (failure) => failure === 'missing-thread',
    ) ??
    updateFailure ??
    runtimeSelection.updateFailure;
  const notices: AgentComposerNotice[] = [];
  if (threadUpdateFailure) {
    notices.push({
      content: (
        <AgentThreadUpdateNotice
          failure={threadUpdateFailure}
          placement="drawer"
        />
      ),
      id: 'thread-update',
    });
  }
  if (!isReadOnly && runtimeSelection.webBlockedRuntime && !isLocalRunLive) {
    notices.push({
      content: (
        <AgentWebLocalCliNotice
          onSwitchToHosted={runtimeSelection.switchToHosted}
          runtime={runtimeSelection.webBlockedRuntime}
          threadComputer={threadComputer}
          threadId={activeThreadId}
        />
      ),
      id: canSendToComputer(threadComputer) ? 'runtime' : 'runtime-blocked',
    });
  } else if (
    !isReadOnly &&
    !runtimeSelection.webBlockedRuntime &&
    runtimeSelection.runtimeNotice
  ) {
    notices.push({
      content: (
        <Alert
          data-testid="agent-desktop-runtime-notice"
          placement="drawer"
          size="sm"
          variant="warning"
        >
          {runtimeSelection.runtimeNotice}
        </Alert>
      ),
      id: 'runtime-blocked',
    });
  }

  const threadStatus =
    startingPhase || parentThreadId ? (
      <AgentDesktopThreadStatus
        onOpenParent={setActiveThread}
        parentThreadId={parentThreadId}
        startupPhase={startingPhase}
      />
    ) : null;

  const container = useAgentChatContainer({
    apiService,
    isLoadingThread,
    isReadOnly,
    isStreaming,
    onCopy,
    onRegenerate,
    onCreateFollowUpTasks,
    onSelectIngredient,
    threadComputer,
    workspacePlanningTaskId,
  });
  // Debounce non-connected chrome so nest-fast-dev / Next HMR restarts do not
  // thrash the composer status stack into overflow-hidden parents.
  const stableSocketConnectionState = useStableSocketConnectionState(
    container.socketConnectionState,
  );

  // Local CLI turns run over Electron IPC rather than the hosted socket, so a
  // disconnected hosted socket must not disable or warn on a local CLI thread.
  const isLocalDesktopCliActive =
    getGenfeedDesktopBridge() !== null &&
    isDesktopCliRuntimeKey(runtimeSelection.selectedRuntime.key);
  const effectiveSocketConnectionState = isLocalDesktopCliActive
    ? 'connected'
    : stableSocketConnectionState;

  const highlightedMessageId: string | null = null;
  const handleRetryLastFailedRun = useCallback(async () => {
    const lastUser = [...container.timeline]
      .reverse()
      .find((entry) => entry.kind === 'user-message');
    if (lastUser?.kind !== 'user-message') {
      return;
    }
    await container.handleRetry(lastUser.message);
  }, [container.handleRetry, container.timeline]);

  // Full-width pane so the transcript scrollbar sits on the window edge
  // (Codex-style). Content + composer share AGENT_CONVERSATION_TRACK_CLASS.
  // min-w-0 stops flex min-content from blowing past the shell width.
  const conversationColumnClass =
    'relative flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-x-clip';
  const activeWorkEvent = useMemo(
    () =>
      selectActiveWorkEvent(container.workEvents, {
        isStreamActive: container.isBusy,
      }),
    [container.isBusy, container.workEvents],
  );
  // A generation review card (Manual mode, #4672) owns the failure/retry
  // chrome for its turn — the generic AgentRunFailureCard must not stack
  // beneath it.
  const hasDockedGenerationCard = container.streamState.pendingUiActions.some(
    (action) => action.type === 'generation_action_card',
  );

  const uiActionStates = useAgentChatStore((state) =>
    state.activeThreadId
      ? state.uiActionStatesByThread[state.activeThreadId]
      : undefined,
  );
  // The latest generation review waits on the prompt bar, which is its
  // comment field; the card renders there for as long as nothing has acted on
  // it.
  const activeReviewActionId = useMemo(
    () =>
      isReadOnly
        ? null
        : selectActiveGenerationReviewId({
            pendingUiActions: container.streamState.pendingUiActions,
            timeline: container.timeline,
            uiActionStates,
          }),
    [
      container.streamState.pendingUiActions,
      container.timeline,
      isReadOnly,
      uiActionStates,
    ],
  );
  const reviewDock = useMemo(
    () => ({
      activeActionId: activeReviewActionId,
      dockElement: reviewDockElement,
    }),
    [activeReviewActionId, reviewDockElement],
  );
  const sendConversationMessage = useCallback(
    (
      content: string,
      mentions?: Parameters<typeof container.handleSend>[1],
      attachments?: Parameters<typeof container.handleSend>[2],
      options?: Parameters<typeof container.handleSend>[3],
    ) => {
      composerShell?.onSendMessage?.();
      return container.handleSend(content, mentions, attachments, options);
    },
    [composerShell?.onSendMessage, container.handleSend],
  );
  const handleSuggestionSend = useCallback(
    (prompt: string) => {
      sendConversationMessage(prompt, undefined, undefined, {
        ...(composerShell?.artifactReferences?.length
          ? {
              artifactReferences: composerShell.artifactReferences.map(
                (item) => ('reference' in item ? item.reference : item),
              ),
            }
          : {}),
        ...(composerShell?.brandId ? { brandId: composerShell.brandId } : {}),
      });
    },
    [
      composerShell?.artifactReferences,
      composerShell?.brandId,
      sendConversationMessage,
    ],
  );

  const promptBarSuggestions = suggestedActions?.length ? (
    <AgentChatSuggestionsBar
      suggestedActions={suggestedActions}
      isReadOnly={isReadOnly}
      onSend={handleSuggestionSend}
    />
  ) : null;
  const emptyStatePromptBarSuggestions = suggestedActions?.length ? (
    <AgentChatSuggestionsBar
      suggestedActions={suggestedActions}
      isReadOnly={isReadOnly}
      layout={composerShell?.placement === 'dock' ? 'dock' : 'equal'}
      onSend={handleSuggestionSend}
    />
  ) : null;
  // The dock hosts the prompt bar in a shell slot even for an empty
  // conversation; only the full page keeps it inline under the hero.
  const isShellHostedComposer = composerShell?.placement === 'dock';
  // When the docked composer is visible, status/errors live above the glass
  // bar (Claude/T3 pattern) — not as sticky timeline chrome.
  const isComposerDocked =
    (composerShell?.isComposerVisible ?? true) &&
    (!container.isEmpty || isShellHostedComposer);
  const shouldRenderInlineComposerFeedback = !isComposerDocked;
  // The prompt bar answers a question that offers options and takes free text,
  // and comments on a waiting review. A question with no options is a plain
  // text request and keeps its own prompt as the placeholder.
  const pendingRequest = container.pendingInputRequest;
  const hasPendingOptions = Boolean(
    pendingRequest?.options?.length ||
      pendingRequest?.questions?.some((question) => question.options?.length),
  );
  const composerPlaceholder = pendingRequest
    ? pendingRequest.allowFreeText !== false && hasPendingOptions
      ? translateInputRequest('answerPlaceholder')
      : (pendingRequest.prompt ?? placeholder)
    : activeReviewActionId && reviewDockElement
      ? translateReviewDock('commentPlaceholder')
      : placeholder;
  // An archived or view-only thread replaces the prompt bar with its notice.
  // Always dock it, so an empty one says why instead of showing a dead input.
  const hasReadOnlyNotice = Boolean(isReadOnly && readOnlyNotice);
  const shouldShowDockedComposer = isComposerDocked || hasReadOnlyNotice;
  const hasEmptyComposer =
    container.isEmpty &&
    !isLoadingThread &&
    !hasReadOnlyNotice &&
    !isShellHostedComposer;
  // Surface placement without a portal means the prompt bar is the column
  // footer. It does not cover the transcript, so the transcript does not
  // reserve overlay height.
  const isColumnComposer =
    composerShell?.placement === 'surface' && !composerShell.portalTarget;
  const composerTranscriptPaddingPx = resolveComposerTranscriptPaddingPx({
    hasFollowUpChips:
      showSuggestedActionsWhenNotEmpty && Boolean(promptBarSuggestions),
    isComposerVisible:
      !isColumnComposer &&
      composerShell?.isComposerVisible !== false &&
      composerShell?.placement !== 'dock',
    overlayHeightPx: composerOverlayHeightPx,
  });
  const planDecision = {
    isBusy: container.isBusy,
    onApprove: container.handleApprovePlan,
    onRequestChanges: container.handleRequestPlanChanges,
  };
  const placeComposerInColumn = isColumnComposer && !container.isEmpty;
  const dockedComposer = shouldShowDockedComposer ? (
    hasReadOnlyNotice ? (
      <AgentArchivedComposerBar
        error={container.error}
        layoutMode={promptBarLayoutMode}
        onClearError={() => container.setError(null)}
        message={readOnlyNotice ?? undefined}
        onUnarchive={onUnarchive}
      />
    ) : (
      <AgentChatPromptBar
        notices={notices}
        threadStatus={threadStatus}
        activeWorkEvent={activeWorkEvent}
        workEvents={container.workEvents}
        addFiles={container.addFiles}
        apiService={apiService}
        knowledgeSelection={knowledgeSelection}
        knowledgeSection={knowledgeSection}
        modelChoices={composerPicker}
        chatAttachments={container.chatAttachments}
        clearAllAttachments={container.clearAllAttachments}
        dragHandlers={container.dragHandlers}
        dragState={container.dragState}
        // Pass the raw error through. AgentComposerStatusStack runs
        // formatAgentError itself; pre-formatting here produced
        // "Title: Summary", which no longer matched any classifier
        // pattern on the second pass, so a real provider 401 degraded
        // into the generic "Run failed / The agent hit an error".
        error={isComposerDocked ? container.error : null}
        getCompletedAttachments={container.getCompletedAttachments}
        isAttachmentUploading={container.isAttachmentUploading}
        isBusy={container.isBusy}
        isComposerUnavailable={
          isLoadingThread || effectiveSocketConnectionState !== 'connected'
        }
        followUps={container.followUpQueue.queue}
        isReadOnly={isReadOnly}
        isRunActive={container.isRunActive}
        isSubmittingInputRequest={container.isSubmittingInputRequest}
        isTurnStalled={container.isTurnStalled}
        latestProposedPlan={container.latestProposedPlan}
        layoutMode={promptBarLayoutMode}
        onClearError={() => container.setError(null)}
        onDismissInputRequest={(inputRequestId) => {
          useAgentChatStore.getState().clearPendingInputRequest(inputRequestId);
        }}
        onKeepWaiting={container.handleKeepWaiting}
        onStopAndRetry={container.handleStopAndRetry}
        onOverlayElement={setComposerOverlayElement}
        creditsAvailable={creditsRemaining}
        onMoveFollowUp={container.followUpQueue.move}
        onPromoteQueuedFollowUp={container.promoteQueuedFollowUp}
        onRemoveFollowUp={container.followUpQueue.remove}
        onRetryFollowUp={container.retryFollowUp}
        onSend={sendConversationMessage}
        onSendFollowUpNow={container.sendFollowUpNow}
        isInterruptingFollowUps={container.followUpQueue.isInterrupting}
        onStop={container.handleStopRun}
        onSubmitInputRequest={container.handleSubmitInputRequest}
        pendingInputRequest={container.pendingInputRequest}
        placeholder={composerPlaceholder}
        onReviewDockElement={setReviewDockElement}
        promptBarSuggestions={promptBarSuggestions}
        removeAttachment={container.removeAttachment}
        showSuggestedActionsWhenNotEmpty={showSuggestedActionsWhenNotEmpty}
        socketConnectionState={effectiveSocketConnectionState}
      />
    )
  ) : null;
  // Right above the message box: what the agent waits for comes first.
  const footer = (
    <>
      <AgentAcpPermissionStack />
      <AgentRemotePermissionStack
        apiService={apiService}
        threadComputer={threadComputer}
        threadId={activeThreadId}
      />
      {dockedComposer}
    </>
  );

  return (
    <AgentGenerationReviewDockContext.Provider value={reviewDock}>
      <div className="relative flex h-full min-h-0 min-w-0 flex-col">
        {/*
        One column: the transcript scrolls, and the prompt bar is its footer,
        outside the scroll, so it never moves with the messages.
        A shell portal (dock or overlay) is the only case that lifts the bar
        out of this column.
      */}
        <div
          className={conversationColumnClass}
          data-testid="agent-conversation-column"
        >
          {/* No composer on screen to carry the error, so the column does. */}
          {container.error && !shouldShowDockedComposer && !hasEmptyComposer ? (
            <div className={cn(AGENT_CONVERSATION_TRACK_CLASS, 'mt-3')}>
              <AgentComposerNotices
                error={container.error}
                onClearError={() => container.setError(null)}
              />
            </div>
          ) : null}

          {isLoadingThread && container.isEmpty ? (
            <div className="relative flex min-h-0 flex-1 overflow-hidden">
              <AgentConversationSkeleton
                isWideLayout={isWideLayout}
                title={container.activeThreadTitle}
              />
            </div>
          ) : container.isEmpty ? (
            <AgentChatEmptyState
              addFiles={container.addFiles}
              apiService={apiService}
              knowledgeSelection={knowledgeSelection}
              knowledgeSection={knowledgeSection}
              modelChoices={composerPicker}
              chatAttachments={container.chatAttachments}
              clearAllAttachments={container.clearAllAttachments}
              error={container.error}
              notices={notices}
              onClearError={() => container.setError(null)}
              threadStatus={threadStatus}
              dragHandlers={container.dragHandlers}
              dragState={container.dragState}
              emptyStateTitle={emptyStateTitle}
              emptyStateDescription={emptyStateDescription}
              followUps={container.followUpQueue.queue}
              getCompletedAttachments={container.getCompletedAttachments}
              isAttachmentUploading={container.isAttachmentUploading}
              isBusy={container.isBusy}
              // The dock and overlays host the composer in a shell slot;
              // full-page empty keeps it inline and centered under the hero.
              // A read-only thread shows its docked notice instead of a dead
              // input.
              isComposerVisible={hasEmptyComposer}
              isReadOnly={isReadOnly}
              isRunActive={container.isRunActive}
              isWideLayout={isWideLayout}
              variant={composerShell?.placement === 'dock' ? 'dock' : 'default'}
              onMoveFollowUp={container.followUpQueue.move}
              onPromoteQueuedFollowUp={container.promoteQueuedFollowUp}
              onRemoveFollowUp={container.followUpQueue.remove}
              onRetryFollowUp={container.retryFollowUp}
              onSend={sendConversationMessage}
              onSendFollowUpNow={container.sendFollowUpNow}
              isInterruptingFollowUps={container.followUpQueue.isInterrupting}
              onStop={container.handleStopRun}
              placeholder={container.pendingInputRequest?.prompt ?? placeholder}
              promptBarSuggestions={emptyStatePromptBarSuggestions}
              startScreen={
                renderStartScreen && !isReadOnly
                  ? renderStartScreen({ send: handleSuggestionSend })
                  : undefined
              }
              removeAttachment={container.removeAttachment}
              creditsAvailable={creditsRemaining}
            />
          ) : (
            <AgentChatContainerThreadView
              activeThreadTitle={container.activeThreadTitle}
              activeUiAction={container.activeUiAction}
              apiService={apiService}
              followUpTaskMessage={container.followUpTaskMessage}
              highlightedMessageId={highlightedMessageId}
              isAtBottom={container.isAtBottom}
              isBusy={container.isBusy}
              isCreatingFollowUpTasks={container.isCreatingFollowUpTasks}
              isGenerating={container.isGenerating}
              // Only a thread put aside is dimmed; a viewer reads this one.
              isDimmed={Boolean(isReadOnly && onUnarchive)}
              isReadOnly={isReadOnly}
              isStreamingActive={container.isStreamingActive}
              isSubmittingInputRequest={container.isSubmittingInputRequest}
              latestProposedPlan={container.latestProposedPlan}
              messagesEndRef={container.messagesEndRef}
              onBrandCreate={onBrandCreate}
              onCopy={container.handleCopy}
              onCreateFollowUpTasks={container.handleCreateFollowUpTasks}
              onIngredientSelect={container.handleIngredientSelect}
              onOAuthConnect={onOAuthConnect}
              onOpenInStudio={onOpenInStudio}
              planDecision={planDecision}
              onRegenerate={onRegenerate}
              onRetry={container.handleRetry}
              onRetryLastFailedRun={handleRetryLastFailedRun}
              onSubmitInputRequest={container.handleSubmitInputRequest}
              onUiAction={container.handleUiAction}
              composerTranscriptPaddingPx={composerTranscriptPaddingPx}
              pendingInputRequest={container.pendingInputRequest}
              pendingUiActions={container.streamState.pendingUiActions}
              hasDockedGenerationCard={hasDockedGenerationCard}
              scrollContainerRef={container.scrollContainerRef}
              scrollToBottom={container.scrollToBottom}
              shouldShowInputRequestOverlay={shouldRenderInlineComposerFeedback}
              showFollowUpButton={
                Boolean(workspacePlanningTaskId) &&
                Boolean(onCreateFollowUpTasks) &&
                container.latestProposedPlan?.status === 'approved'
              }
              timeline={container.timeline}
              columnFooter={placeComposerInColumn ? footer : undefined}
            />
          )}

          <AgentInlineVariationStrip />
          {placeComposerInColumn ? null : footer}
        </div>
      </div>
    </AgentGenerationReviewDockContext.Provider>
  );
}
