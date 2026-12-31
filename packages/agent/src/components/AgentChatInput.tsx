import { AgentChatInputAttachmentTray } from '@genfeedai/agent/components/AgentChatInputAttachmentTray';
import { AgentChatInputStyles } from '@genfeedai/agent/components/AgentChatInputStyles';
import { AgentChatInputToolbar } from '@genfeedai/agent/components/AgentChatInputToolbar';
import type { PendingInputComposerAction } from '@genfeedai/agent/components/agent-input-request-overlay.types';
import {
  type AgentChatInputPrefill,
  useAgentChatInput,
} from '@genfeedai/agent/components/useAgentChatInput';
import type {
  ConversationComposerGenerationMode,
  ConversationComposerSendOptions,
} from '@genfeedai/agent/models/conversation-composer.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import {
  AgentGenerationMode,
  ButtonSize,
  ButtonVariant,
} from '@genfeedai/contracts';
import type { KnowledgeSelection } from '@genfeedai/contracts/interfaces';
import type { PromptBarAttachedAsset } from '@genfeedai/props/studio/prompt-bar.props';
import type {
  AttachmentItem,
  ChatAttachment,
  DragHandlers,
  DragState,
} from '@genfeedai/props/ui/attachments.props';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import PromptBarComposer from '@ui/prompt-bars/components/shell/PromptBarComposer';
import PromptEditorField from '@ui/prompt-editor/PromptEditorField';
import { BookOpen } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useMemo,
  useState,
} from 'react';

// The prompt bar is on the page first; it takes text while this loads.
const AgentChatEditor = dynamic(
  () => import('@genfeedai/agent/components/AgentChatEditor'),
  { ssr: false },
);

const ContentLibraryPicker = dynamic(
  () =>
    import('@genfeedai/agent/components/ContentLibraryPicker').then(
      (module) => module.ContentLibraryPicker,
    ),
  { ssr: false },
);

// Stable default so memoized children do not see a new [] every render.
const EMPTY_CHAT_ATTACHMENTS: AttachmentItem[] = [];

export type ExtractedMention =
  | { type: 'brand'; id: string; brandName: string; brandSlug: string }
  | {
      type: 'team';
      id: string;
      displayName: string;
      role: string;
      isAgent: boolean;
    }
  | { type: 'credential'; id: string; handle: string; platform: string }
  | { type: 'content'; id: string; contentTitle: string; contentType: string }
  | { type: 'character'; id: string; handle: string; label: string };

interface AgentChatInputProps {
  /**
   * Hosts that are not an Agent conversation (the storyboard prompt bar) hide
   * the controls that only make sense there: the Library reference picker. Send, voice and the editor stay the same.
   */
  isAgentControlsHidden?: boolean;
  /**
   * Signed out: what needs an account calls this instead, and session
   * recordings never see what is typed.
   */
  onAccountNeeded?: () => void;
  onSend: (
    content: string,
    mentions?: ExtractedMention[],
    attachments?: ChatAttachment[],
    options?: ConversationComposerSendOptions,
  ) => boolean | undefined | Promise<boolean | undefined>;
  onPromoteQueuedFollowUp?: () => void;
  onPromptTextChange?: (text: string) => void;
  hasQueuedFollowUps?: boolean;
  onStop?: () => void | Promise<void>;
  pendingInputAction?: PendingInputComposerAction | null;
  disabled?: boolean;
  placeholder?: string;
  /** Fills the draft and focuses the editor without sending (starter cards). */
  prefill?: AgentChatInputPrefill;
  apiService?: AgentApiService;
  showStop?: boolean;
  attachments?: AttachmentItem[];
  isUploading?: boolean;
  dragState?: DragState;
  dragHandlers?: DragHandlers;
  addFiles?: (files: File[]) => void;
  removeAttachment?: (id: string) => void;
  getCompletedAttachments?: () => ChatAttachment[];
  clearAllAttachments?: () => void;
  density?: 'compact' | 'default' | 'dock';
  /** Unused by this component directly; forwarded by some hosts for parity. */
  creditsAvailable?: number | null;
  willQueueFollowUp?: boolean;
  /** Knowledge selection sent with every turn from this composer. */
  knowledgeSelection?: KnowledgeSelection;
  /** Host-provided picker rendered above the attachment tray. */
  knowledgeSection?: ReactNode;
  /** The control for what this conversation makes things with. */
  modelChoices?: ReactNode;
}

function mapAttachmentToTrayAsset(
  item: AttachmentItem,
): PromptBarAttachedAsset {
  return {
    id: item.id,
    kind: item.kind,
    name: item.name,
    previewUrl: item.previewUrl,
    role: 'input',
    source: 'upload',
  };
}

export function AgentChatInput({
  isAgentControlsHidden = false,
  onAccountNeeded,
  onSend,
  onPromoteQueuedFollowUp,
  onPromptTextChange,
  hasQueuedFollowUps = false,
  onStop,
  pendingInputAction = null,
  disabled,
  placeholder,
  prefill,
  apiService,
  showStop = false,
  attachments = EMPTY_CHAT_ATTACHMENTS,
  isUploading = false,
  dragState,
  dragHandlers,
  addFiles,
  removeAttachment,
  getCompletedAttachments,
  clearAllAttachments,
  density = 'default',
  willQueueFollowUp = false,
  knowledgeSelection,
  knowledgeSection,
  modelChoices,
}: AgentChatInputProps): ReactElement {
  const isCompact = density === 'compact';
  const _isDock = density === 'dock';
  const [generationMode, setGenerationMode] =
    useState<ConversationComposerGenerationMode>(AgentGenerationMode.AUTO);
  const {
    actionFeedback,
    canSendMessage,
    contentLibraryItems,
    editor,
    editorProps,
    handlePasteImages,
    handleRemoveAttachment,
    handleRemoveReference,
    handleInsertReference,
    handleSelectContentReference,
    handleEarlyText,
    handleEditorFilled,
    handleSend,
    handleShellPointerDown,
    hasAttachments,
    isContentLibraryLoading,
    isContentPickerOpen,
    isDragActive,
    isEmptyComposer,
    isSendWaiting,
    isListening,
    isTranscribing,
    composerPlaceholder,
    promptText,
    references,
    selectedContentIds,
    setEditor,
    setIsContentPickerOpen,
    canUseVoiceInput,
    startListening,
    stopListening,
  } = useAgentChatInput({
    onAccountNeeded,
    addFiles,
    apiService,
    attachments,
    clearAllAttachments,
    disabled,
    dragState,
    getCompletedAttachments,
    generationMode,
    hasQueuedFollowUps,
    knowledgeSelection,
    isUploading,
    onPromoteQueuedFollowUp,
    onPromptTextChange,
    onSend,
    onStop,
    pendingInputAction,
    placeholder,
    prefill,
    removeAttachment,
  });

  const translate = useTranslations('common.agent.composer');
  const knowledgeSelectionCount =
    (knowledgeSelection?.sourceIds?.length ?? 0) +
    (knowledgeSelection?.spaceIds?.length ?? 0) +
    (knowledgeSelection?.purposes?.length ?? 0);
  const trayAssets: PromptBarAttachedAsset[] = useMemo(
    () => attachments.map(mapAttachmentToTrayAsset),
    [attachments],
  );
  const attachmentStatusById = useMemo(
    () =>
      Object.fromEntries(
        attachments.map((attachment) => [attachment.id, attachment.status]),
      ),
    [attachments],
  );
  // Its code loads with the first opening; it then stays to animate closing.
  const [hasOpenedPicker, setHasOpenedPicker] = useState(false);
  if (isContentPickerOpen && !hasOpenedPicker) {
    setHasOpenedPicker(true);
  }
  const handleToolbarSend = useCallback(() => {
    void handleSend();
  }, [handleSend]);
  return (
    <div
      className="relative w-full min-w-0 max-w-full"
      data-density={density}
      onPaste={handlePasteImages}
      {...dragHandlers}
    >
      <AgentChatInputStyles />

      {actionFeedback ? (
        <InlineMessage className="mb-2 px-3" size="xs" tone="muted">
          {actionFeedback}
        </InlineMessage>
      ) : null}

      <PromptBarComposer
        beforeBody={
          knowledgeSelectionCount > 0 ||
          hasAttachments ||
          references.length > 0 ? (
            <>
              {knowledgeSelectionCount > 0 ? (
                <div className="px-2 pt-2">
                  <Button
                    icon={<BookOpen className="size-4" />}
                    label={translate('knowledgeSelected', {
                      count: knowledgeSelectionCount,
                    })}
                    onClick={handleInsertReference}
                    size={ButtonSize.SM}
                    variant={ButtonVariant.SECONDARY}
                  />
                </div>
              ) : null}
              {hasAttachments || references.length > 0 ? (
                <AgentChatInputAttachmentTray
                  assets={trayAssets}
                  attachmentStatusById={attachmentStatusById}
                  isDisabled={disabled}
                  onRemoveAttachedAsset={handleRemoveAttachment}
                  onRemoveReference={handleRemoveReference}
                  references={references}
                />
              ) : null}
            </>
          ) : null
        }
        className={cn(
          'relative z-10',
          density === 'dock' && 'focus-within:border-foreground/50',
          isDragActive && 'ring-1 ring-primary/40',
        )}
        data-testid="agent-chat-input-shell"
        density={isCompact ? 'compact' : 'default'}
        onPointerDown={handleShellPointerDown}
      >
        <PromptEditorField
          ariaLabel="Conversation prompt"
          className={cn('flex-1', onAccountNeeded && 'ph-no-capture ph-mask')}
          isDisabled={disabled}
          isSendWaiting={isSendWaiting}
          onEarlySend={handleToolbarSend}
          onEarlyText={handleEarlyText}
          onEditor={setEditor}
          onEditorFilled={handleEditorFilled}
          placeholder={composerPlaceholder}
          renderEditor={(field) => (
            <AgentChatEditor {...editorProps} {...field} />
          )}
        />

        <AgentChatInputToolbar
          canSendMessage={canSendMessage}
          canUseVoiceInput={canUseVoiceInput}
          disabled={disabled}
          hasEditor={Boolean(editor)}
          isAgentControlsHidden={isAgentControlsHidden}
          isEmptyComposer={isEmptyComposer}
          isListening={isListening}
          isSendWaiting={isSendWaiting}
          isTranscribing={isTranscribing}
          isUploading={isUploading}
          modelChoices={modelChoices}
          generationMode={generationMode}
          promptText={promptText}
          onAccountNeeded={onAccountNeeded}
          onAddFiles={addFiles}
          onInsertReference={handleInsertReference}
          onGenerationModeChange={setGenerationMode}
          onSend={handleToolbarSend}
          onStartListening={startListening}
          onStop={onStop}
          onStopListening={stopListening}
          pendingInputAction={pendingInputAction}
          showStop={Boolean(showStop)}
          willQueueFollowUp={willQueueFollowUp}
        />
      </PromptBarComposer>

      {hasOpenedPicker ? (
        <ContentLibraryPicker
          isLoading={isContentLibraryLoading}
          isOpen={isContentPickerOpen}
          items={contentLibraryItems}
          knowledgeSection={knowledgeSection}
          onOpenChange={setIsContentPickerOpen}
          onSelect={handleSelectContentReference}
          selectedIds={selectedContentIds}
        />
      ) : null}
    </div>
  );
}
