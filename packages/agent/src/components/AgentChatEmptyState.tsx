import {
  AgentChatInput,
  type ExtractedMention,
} from '@genfeedai/agent/components/AgentChatInput';
import { ComposerDrawer } from '@genfeedai/agent/components/ComposerDrawer';
import { ComposerFollowUpQueue } from '@genfeedai/agent/components/ComposerFollowUpQueue';
import type { ConversationComposerSendOptions } from '@genfeedai/agent/models/conversation-composer.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import type { ComposerFollowUp } from '@genfeedai/agent/utils/composer-follow-up-queue.util';
import type { KnowledgeSelection } from '@genfeedai/contracts/interfaces';
import type {
  AttachmentItem,
  ChatAttachment,
  DragHandlers,
  DragState,
} from '@genfeedai/props/ui/attachments.props';
import { cn } from '@helpers/formatting/cn/cn.util';
import PromptBarContainer from '@ui/layout/prompt-bar-container/PromptBarContainer';
import PromptEmptyState from '@ui/layout/prompt-empty-state/PromptEmptyState';
import type { ReactElement, ReactNode } from 'react';

type AgentChatEmptyStateProps = {
  addFiles: (files: File[]) => void;
  /** Leave out where nobody is signed in: the composer then reads nothing. */
  apiService?: AgentApiService;
  /** Knowledge selection sent with every turn from the composer. */
  knowledgeSelection?: KnowledgeSelection;
  /** Host-provided Knowledge picker rendered inside the composer. */
  knowledgeSection?: ReactNode;
  /** The control for what this conversation makes things with. */
  modelChoices?: ReactNode;
  chatAttachments: AttachmentItem[];
  clearAllAttachments: () => void;
  dragHandlers: DragHandlers;
  dragState: DragState;
  emptyStateTitle: string;
  /** Shown where there is no start screen. */
  emptyStateDescription?: string;
  followUps?: readonly ComposerFollowUp[];
  getCompletedAttachments: () => ChatAttachment[];
  isAttachmentUploading: boolean;
  isBusy: boolean;
  isComposerVisible: boolean;
  composerBanner?: ReactNode;
  isReadOnly: boolean;
  isRunActive: boolean;
  isWideLayout: boolean;
  /** Compact rail layout for the workspace agent dock. */
  variant?: 'default' | 'dock';
  /** Signed out: what needs an account calls this instead. */
  onAccountNeeded?: () => void;
  onMoveFollowUp?: (fromIndex: number, toIndex: number) => void;
  onPromoteQueuedFollowUp?: () => void;
  onRemoveFollowUp?: (id: string) => void;
  onRetryFollowUp?: (id: string) => void;
  onSend: (
    content: string,
    mentions?: ExtractedMention[],
    attachments?: ChatAttachment[],
    options?: ConversationComposerSendOptions,
  ) => boolean | undefined | Promise<boolean | undefined>;
  onPromptTextChange?: (text: string) => void;
  onSendFollowUpNow?: (id: string) => void;
  isInterruptingFollowUps?: boolean;
  onStop: () => void;
  placeholder?: string;
  promptBarSuggestions?: ReactNode;
  /** A host's start screen: the prompt is centred under the title with it below. */
  startScreen?: ReactNode;
  removeAttachment: (id: string) => void;
  creditsAvailable?: number | null;
};

export function AgentChatEmptyState({
  knowledgeSelection,
  knowledgeSection,
  modelChoices,
  addFiles,
  apiService,
  chatAttachments,
  clearAllAttachments,
  dragHandlers,
  dragState,
  emptyStateTitle,
  emptyStateDescription = '',
  followUps = [],
  getCompletedAttachments,
  isAttachmentUploading,
  isBusy,
  isComposerVisible,
  composerBanner,
  isReadOnly,
  isRunActive,
  isWideLayout,
  variant = 'default',
  onAccountNeeded,
  onMoveFollowUp,
  onPromoteQueuedFollowUp,
  onPromptTextChange,
  onSend,
  onSendFollowUpNow,
  onStop,
  onRemoveFollowUp,
  onRetryFollowUp,
  isInterruptingFollowUps = false,
  placeholder,
  promptBarSuggestions,
  startScreen,
  removeAttachment,
  creditsAvailable = null,
}: AgentChatEmptyStateProps): ReactElement {
  const isDock = variant === 'dock';
  const followUpQueue =
    followUps.length > 0 &&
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
    ) : null;
  const composerTopContent =
    composerBanner || followUpQueue ? (
      <>
        {composerBanner}
        {followUpQueue ? (
          <ComposerDrawer>{followUpQueue}</ComposerDrawer>
        ) : null}
      </>
    ) : null;

  if (isDock) {
    return (
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="scroll-fade-bottom flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-6">
          <div className="flex flex-col gap-5">
            <div className="w-full text-left">
              <h2 className="text-lg font-semibold tracking-tight text-foreground">
                {emptyStateTitle}
              </h2>
              <p className="mt-1 break-words text-sm leading-5 text-muted-foreground">
                {emptyStateDescription}
              </p>
            </div>
            {/* Page-contextual action cards (route-aware via pageContext store). */}
            {promptBarSuggestions ? (
              <div className="w-full">{promptBarSuggestions}</div>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const composer = isComposerVisible ? (
    <PromptBarContainer
      className={cn('mx-auto w-full max-w-2xl', isWideLayout && 'md:max-w-3xl')}
      layoutMode="inflow"
      maxWidth="full"
      topContent={composerTopContent}
      zIndex={60}
    >
      <AgentChatInput
        addFiles={addFiles}
        apiService={apiService}
        knowledgeSelection={knowledgeSelection}
        knowledgeSection={knowledgeSection}
        modelChoices={modelChoices}
        attachments={chatAttachments}
        clearAllAttachments={clearAllAttachments}
        disabled={isReadOnly}
        hasQueuedFollowUps={followUps.length > 0}
        onPromoteQueuedFollowUp={onPromoteQueuedFollowUp}
        dragHandlers={dragHandlers}
        dragState={dragState}
        getCompletedAttachments={getCompletedAttachments}
        isUploading={isAttachmentUploading}
        onAccountNeeded={onAccountNeeded}
        onPromptTextChange={onPromptTextChange}
        onSend={onSend}
        onStop={onStop}
        placeholder={placeholder}
        removeAttachment={removeAttachment}
        showStop={isRunActive}
        willQueueFollowUp={isBusy}
        creditsAvailable={creditsAvailable}
      />
    </PromptBarContainer>
  ) : null;

  if (startScreen) {
    return (
      <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 py-10">
          <h1 className="px-4 text-center text-3xl font-semibold tracking-tight text-foreground md:px-6">
            {emptyStateTitle}
          </h1>
          {composer ? <div className="px-4 md:px-6">{composer}</div> : null}
          {startScreen}
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <PromptEmptyState
        description={emptyStateDescription}
        // The composer below takes its own height, so the cards must scroll
        // above it instead of running underneath.
        isInFlow={Boolean(composer)}
        isWide={isWideLayout}
        title={emptyStateTitle}
      >
        {promptBarSuggestions}
      </PromptEmptyState>
      {composer ? (
        <div className="mt-auto shrink-0 px-4 pb-4 md:px-6">{composer}</div>
      ) : null}
    </div>
  );
}
