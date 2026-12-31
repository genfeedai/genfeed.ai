import {
  AgentChatInput,
  type ExtractedMention,
} from '@genfeedai/agent/components/AgentChatInput';
import type { AgentComposerNotice } from '@genfeedai/agent/components/AgentComposerNotices';
import {
  AgentComposerStatusStack,
  hasRenderableComposerTasks,
} from '@genfeedai/agent/components/AgentComposerStatusStack';
import { useAgentGenerationReviewDock } from '@genfeedai/agent/components/AgentGenerationReviewDockContext';
import {
  COMPOSER_DRAWER_SECTIONS,
  ComposerDrawer,
} from '@genfeedai/agent/components/ComposerDrawer';
import { ComposerFollowUpQueue } from '@genfeedai/agent/components/ComposerFollowUpQueue';
import { useConversationComposerShell } from '@genfeedai/agent/components/ConversationComposerShellContext';
import { usePendingInputRequestDraft } from '@genfeedai/agent/components/usePendingInputRequestDraft';
import { AGENT_CONVERSATION_COMPOSER_FOOTER_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import type {
  AgentInputRequest,
  AgentProposedPlan,
  AgentWorkEvent,
} from '@genfeedai/agent/models/agent-chat.model';
import type { ConversationComposerSendOptions } from '@genfeedai/agent/models/conversation-composer.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import type { AgentSocketConnectionState } from '@genfeedai/agent/stores/agent-chat.store';
import type { ComposerFollowUp } from '@genfeedai/agent/utils/composer-follow-up-queue.util';
import { isProposedPlanAwaitingApproval } from '@genfeedai/agent/utils/proposed-plan.util';
import type { KnowledgeSelection } from '@genfeedai/contracts/interfaces';
import type {
  AttachmentItem,
  ChatAttachment,
  DragHandlers,
  DragState,
} from '@genfeedai/props/ui/attachments.props';
import { cn } from '@helpers/formatting/cn/cn.util';
import PromptBarContainer from '@ui/layout/prompt-bar-container/PromptBarContainer';
import type { ReactElement, ReactNode } from 'react';
import { createPortal } from 'react-dom';

const TOP_CONTENT_CAP =
  'max-h-[min(30dvh,12rem)] overflow-y-auto overscroll-contain';

type AgentChatPromptBarProps = {
  apiService: AgentApiService;
  /** Knowledge selection sent with every turn from the composer. */
  knowledgeSelection?: KnowledgeSelection;
  /** Host-provided Knowledge picker rendered inside the composer. */
  knowledgeSection?: ReactNode;
  /** The control for what this conversation makes things with. */
  modelChoices?: ReactNode;
  /** Quiet context of the thread, such as the way back to its parent. */
  threadStatus?: ReactNode;
  notices?: readonly AgentComposerNotice[];
  layoutMode: 'fixed' | 'surface-fixed';
  followUps?: readonly ComposerFollowUp[];
  isBusy: boolean;
  isComposerUnavailable?: boolean;
  isReadOnly: boolean;
  isRunActive: boolean;
  isTurnStalled?: boolean;
  onKeepWaiting?: () => void;
  onStopAndRetry?: () => void | Promise<void>;
  placeholder?: string;
  showSuggestedActionsWhenNotEmpty: boolean;
  promptBarSuggestions: ReactNode;
  chatAttachments: AttachmentItem[];
  isAttachmentUploading: boolean;
  dragState: DragState;
  dragHandlers: DragHandlers;
  addFiles: (files: File[]) => void;
  removeAttachment: (id: string) => void;
  getCompletedAttachments: () => ChatAttachment[];
  clearAllAttachments: () => void;
  onSend: (
    content: string,
    mentions?: ExtractedMention[],
    attachments?: ChatAttachment[],
    options?: ConversationComposerSendOptions,
  ) => boolean | undefined | Promise<boolean | undefined>;
  onStop: () => void;
  onMoveFollowUp?: (fromIndex: number, toIndex: number) => void;
  onPromoteQueuedFollowUp?: () => void;
  onRemoveFollowUp?: (id: string) => void;
  onRetryFollowUp?: (id: string) => void;
  onSendFollowUpNow?: (id: string) => void;
  isInterruptingFollowUps?: boolean;
  activeWorkEvent: AgentWorkEvent | null;
  workEvents: readonly AgentWorkEvent[];
  error: string | null;
  isSubmittingInputRequest: boolean;
  latestProposedPlan: AgentProposedPlan | null;
  onClearError: () => void;
  onDismissInputRequest?: (inputRequestId: string) => void;
  onSubmitInputRequest: (
    answer: string,
    optionIds?: string[],
  ) => void | Promise<void>;
  pendingInputRequest: AgentInputRequest | null;
  socketConnectionState: AgentSocketConnectionState;
  creditsAvailable?: number | null;
  onOverlayElement?: (node: HTMLElement | null) => void;
  /** The slot a waiting generation review renders into above the prompt. */
  onReviewDockElement?: (node: HTMLElement | null) => void;
};

export function AgentChatPromptBar({
  knowledgeSelection,
  knowledgeSection,
  modelChoices,
  threadStatus,
  notices,
  apiService,
  layoutMode,
  followUps = [],
  isBusy,
  isComposerUnavailable = false,
  isReadOnly,
  isRunActive,
  isTurnStalled = false,
  onKeepWaiting,
  onStopAndRetry,
  placeholder,
  showSuggestedActionsWhenNotEmpty,
  promptBarSuggestions,
  chatAttachments,
  isAttachmentUploading,
  dragState,
  dragHandlers,
  addFiles,
  removeAttachment,
  getCompletedAttachments,
  clearAllAttachments,
  onSend,
  onStop,
  onMoveFollowUp,
  onPromoteQueuedFollowUp,
  onRemoveFollowUp,
  onRetryFollowUp,
  onSendFollowUpNow,
  isInterruptingFollowUps = false,
  activeWorkEvent,
  workEvents,
  error,
  isSubmittingInputRequest,
  latestProposedPlan,
  onClearError,
  onDismissInputRequest,
  onSubmitInputRequest,
  pendingInputRequest,
  socketConnectionState,
  creditsAvailable = null,
  onOverlayElement,
  onReviewDockElement,
}: AgentChatPromptBarProps): ReactElement {
  const composerShell = useConversationComposerShell();
  const reviewDock = useAgentGenerationReviewDock();
  const isDockComposer = composerShell?.placement === 'dock';
  const isPortaled = Boolean(composerShell?.portalTarget);
  // Full-page agent threads render the bar as a column footer. Absolute
  // positioning inside the overflow-hidden shell clips it on reload, before
  // the portal target exists and again when the viewport height settles.
  const isSurfaceColumn = composerShell?.placement === 'surface' && !isPortaled;
  const resolvedLayoutMode =
    isPortaled || isSurfaceColumn ? 'inflow' : layoutMode;
  const pendingInputDraft = usePendingInputRequestDraft({
    isSubmitting: isSubmittingInputRequest,
    onSubmitInputRequest,
    pendingInputRequest,
  });
  const statusStack = (
    <AgentComposerStatusStack
      activeWorkEvent={activeWorkEvent}
      error={error}
      hasExternalInputSubmit={pendingInputDraft.useComposerSubmit}
      inputDraftAnswers={pendingInputDraft.answers}
      inputQuestionIndex={pendingInputDraft.questionIndex}
      inputSubmissionError={pendingInputDraft.submissionError}
      isRunActive={isRunActive}
      isSubmittingInputRequest={isSubmittingInputRequest}
      isTurnStalled={isTurnStalled}
      latestProposedPlan={latestProposedPlan}
      notices={notices}
      onAdvanceInputQuestion={pendingInputDraft.onAdvance}
      onClearError={onClearError}
      onDismissInputRequest={onDismissInputRequest}
      onKeepWaiting={onKeepWaiting}
      onStopAndRetry={onStopAndRetry}
      onSubmitInputRequest={onSubmitInputRequest}
      onToggleInputOption={pendingInputDraft.onToggleOption}
      pendingInputRequest={pendingInputRequest}
      socketConnectionState={socketConnectionState}
      workEvents={workEvents}
    />
  );
  const hasRunningTasks = hasRenderableComposerTasks({
    isRunActive,
    latestProposedPlan,
    workEvents,
  });
  // Follow-up chips belong to a settled turn. While the task panel, a plan
  // review, or an input request owns the slot above the composer, chips would
  // wedge between that panel and the prompt it attaches to.
  const hasComposerStatusPanel =
    hasRunningTasks ||
    isProposedPlanAwaitingApproval(latestProposedPlan) ||
    (isTurnStalled && isRunActive) ||
    Boolean(pendingInputRequest) ||
    Boolean(reviewDock.activeActionId && reviewDock.dockElement);
  const hasFollowUpChips =
    showSuggestedActionsWhenNotEmpty &&
    Boolean(promptBarSuggestions) &&
    !hasComposerStatusPanel;
  // The dock composer caps what sits above the prompt so the transcript keeps
  // its room. A plan awaiting review scrolls its own body, so then only the
  // sections above the plan keep the cap: capping the plan too would nest a
  // second scroll.
  const isTopContentCapped = isDockComposer && !pendingInputRequest;
  const isPlanDocked =
    isProposedPlanAwaitingApproval(latestProposedPlan) &&
    Boolean(reviewDock.dockElement);
  const isDrawerCapped = isTopContentCapped && !isPlanDocked;
  const areSectionsCapped = isTopContentCapped && isPlanDocked;
  // The sections wrapper stays mounted whichever element holds the cap, so the
  // queue keeps its open or folded state when a plan docks.
  const topContent = (
    <div>
      {threadStatus ? <div className="pb-3">{threadStatus}</div> : null}
      {hasFollowUpChips ? (
        // The row owns no surface or shadow. Each action button owns its own
        // elevation, and the padding keeps it visually separate from composer.
        <div className="relative z-10 bg-transparent pb-3 shadow-none">
          {promptBarSuggestions}
        </div>
      ) : null}
      <ComposerDrawer
        className={cn(isDrawerCapped && TOP_CONTENT_CAP)}
        data-composer-top-scroll={isDrawerCapped ? '' : undefined}
      >
        <div
          className={cn(
            COMPOSER_DRAWER_SECTIONS,
            areSectionsCapped && TOP_CONTENT_CAP,
          )}
          data-composer-top-scroll={areSectionsCapped ? '' : undefined}
        >
          {followUps.length > 0 &&
          onMoveFollowUp &&
          onRemoveFollowUp &&
          onSendFollowUpNow ? (
            <ComposerFollowUpQueue
              isBusy={isBusy}
              isInterrupting={isInterruptingFollowUps}
              onMove={onMoveFollowUp}
              onRemove={onRemoveFollowUp}
              onRetry={onRetryFollowUp}
              onSendNow={onSendFollowUpNow}
              queue={followUps}
            />
          ) : null}
          {statusStack}
        </div>
        {/* A plan or generation awaiting review renders here (see
            AgentChatTimeline and GenerationActionCard). */}
        <div
          className="empty:hidden"
          data-testid="generation-review-dock-slot"
          ref={onReviewDockElement}
        />
      </ComposerDrawer>
    </div>
  );
  // A portal already owns the track width. The surface column matches the
  // transcript's max-w-3xl itself. Never re-center with a second max-w.
  const promptBar = (
    <PromptBarContainer
      layoutMode={resolvedLayoutMode}
      maxWidth={isPortaled || isSurfaceColumn ? 'full' : '4xl'}
      // Elevation belongs to the input. A stack-wide fade darkens the
      // transcript above warnings and errors instead of lifting the prompt.
      topContent={topContent}
      zIndex={40}
      containerRef={onOverlayElement}
      className={cn(
        'w-full min-w-0 max-w-full',
        isPortaled && 'pointer-events-auto',
        isSurfaceColumn && AGENT_CONVERSATION_COMPOSER_FOOTER_CLASS,
        resolvedLayoutMode === 'fixed' && 'bottom-2 md:bottom-4',
        resolvedLayoutMode === 'surface-fixed' && 'bottom-0',
      )}
    >
      <AgentChatInput
        onSend={onSend}
        onPromptTextChange={
          pendingInputRequest
            ? pendingInputDraft.onComposerTextChange
            : undefined
        }
        pendingInputAction={pendingInputDraft.composerAction}
        prefill={pendingInputDraft.composerDraftSync}
        hasQueuedFollowUps={followUps.length > 0}
        onPromoteQueuedFollowUp={onPromoteQueuedFollowUp}
        disabled={
          isReadOnly ||
          isComposerUnavailable ||
          composerShell?.isConsequentiallyBlocked
        }
        placeholder={
          isReadOnly
            ? 'Archived threads are read-only'
            : composerShell?.isConsequentiallyBlocked
              ? 'Synchronize the conversation scope before continuing'
              : placeholder
        }
        onStop={onStop}
        apiService={apiService}
        knowledgeSelection={knowledgeSelection}
        knowledgeSection={knowledgeSection}
        modelChoices={modelChoices}
        // Error ends the turn from the operator's POV — show Send again, not Stop.
        showStop={isRunActive && !error}
        willQueueFollowUp={isBusy}
        density={isDockComposer ? 'dock' : 'default'}
        attachments={chatAttachments}
        isUploading={isAttachmentUploading}
        dragState={dragState}
        dragHandlers={dragHandlers}
        addFiles={addFiles}
        removeAttachment={removeAttachment}
        getCompletedAttachments={getCompletedAttachments}
        clearAllAttachments={clearAllAttachments}
        creditsAvailable={creditsAvailable}
      />
    </PromptBarContainer>
  );

  return isPortaled && composerShell?.portalTarget
    ? createPortal(promptBar, composerShell.portalTarget)
    : promptBar;
}
