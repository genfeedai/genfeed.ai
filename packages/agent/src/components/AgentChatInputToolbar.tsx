import type { PendingInputComposerAction } from '@genfeedai/agent/components/agent-input-request-overlay.types';
import type { ConversationComposerGenerationMode } from '@genfeedai/agent/models/conversation-composer.model';
import {
  AgentGenerationMode,
  ButtonSize,
  ButtonVariant,
  inferAgentMediaGenerationModeFromPrompt,
} from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import PromptBarReferenceControls from '@ui/prompt-bars/components/toolbar/PromptBarReferenceControls';
import PromptBarSendButton from '@ui/prompt-bars/components/toolbar/PromptBarSendButton';
import PromptBarSubmitSlot from '@ui/prompt-bars/components/toolbar/PromptBarSubmitSlot';
import PromptBarToolbar from '@ui/prompt-bars/components/toolbar/PromptBarToolbar';
import { ChevronLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { memo, type ReactElement, type ReactNode, useEffect } from 'react';

export interface AgentChatInputToolbarProps {
  canSendMessage: boolean;
  /** Voice Control is on and the browser can record, regardless of field state. */
  canUseVoiceInput: boolean;
  disabled: boolean | undefined;
  hasEditor: boolean;
  /** Hides the Library reference picker. */
  isAgentControlsHidden?: boolean;
  /** No text and no ready attachments: the mic owns the submit slot. */
  isEmptyComposer: boolean;
  isListening: boolean;
  /** Sent before the editor was there; it goes out once it is. */
  isSendWaiting?: boolean;
  isTranscribing: boolean;
  isUploading: boolean;
  /** The control for what this conversation makes things with. */
  modelChoices?: ReactNode;
  generationMode: ConversationComposerGenerationMode;
  /** Live prompt text — drives Auto's keyword-based media inference. */
  promptText: string;
  /** Signed out: attaching and the Library lead to sign-in. */
  onAccountNeeded?: () => void;
  onAddFiles?: (files: File[]) => void;
  onInsertReference: () => void;
  onGenerationModeChange: (mode: ConversationComposerGenerationMode) => void;
  onSend: () => void;
  onStartListening: () => void;
  onStop: (() => void | Promise<void>) | undefined;
  onStopListening: () => void;
  pendingInputAction?: PendingInputComposerAction | null;
  showStop: boolean;
  /** Send will enqueue instead of starting a new turn. */
  willQueueFollowUp?: boolean;
}

function AgentChatInputToolbarInner({
  canSendMessage,
  canUseVoiceInput,
  disabled,
  hasEditor,
  isAgentControlsHidden = false,
  isEmptyComposer,
  isListening,
  isSendWaiting = false,
  isTranscribing,
  isUploading,
  modelChoices,
  generationMode,
  promptText,
  onAccountNeeded,
  onAddFiles,
  onInsertReference,
  onGenerationModeChange,
  onSend,
  onStartListening,
  onStop,
  onStopListening,
  pendingInputAction = null,
  showStop,
  willQueueFollowUp = false,
}: AgentChatInputToolbarProps): ReactElement {
  const translateInputRequest = useTranslations('agent.inputRequest');
  // The Agent infers output type from the prompt itself (#4672). Approvals
  // follow the organization and brand settings, so the bar has no control for it.
  // use-effect-audit: ignore reports the generation mode inferred from the prompt to the parent
  useEffect(() => {
    if (isAgentControlsHidden) {
      return;
    }
    onGenerationModeChange(
      inferAgentMediaGenerationModeFromPrompt(promptText) ??
        AgentGenerationMode.AUTO,
    );
  }, [isAgentControlsHidden, onGenerationModeChange, promptText]);

  const pendingSubmitControl = pendingInputAction ? (
    <div className="flex items-center gap-1.5">
      {pendingInputAction.isMultiQuestion ? (
        <Button
          ariaLabel={translateInputRequest('previous')}
          icon={<ChevronLeft aria-hidden="true" className="size-4" />}
          isDisabled={
            disabled ||
            pendingInputAction.isSubmitting ||
            pendingInputAction.questionIndex === 0
          }
          onClick={pendingInputAction.onPrevious}
          size={ButtonSize.ICON}
          tooltip={translateInputRequest('previous')}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        />
      ) : null}
      <Button
        isDisabled={
          disabled ||
          pendingInputAction.isSubmitting ||
          isUploading ||
          (!pendingInputAction.canAdvance && !canSendMessage)
        }
        onClick={() => {
          if (pendingInputAction.isMultiQuestion || !canSendMessage) {
            pendingInputAction.onSubmit();
            return;
          }
          onSend();
        }}
        size={ButtonSize.SM}
        variant={ButtonVariant.DEFAULT}
        withWrapper={false}
      >
        {pendingInputAction.isLastQuestion
          ? translateInputRequest('submit')
          : translateInputRequest('next')}
      </Button>
    </div>
  ) : null;

  const send =
    pendingSubmitControl ??
    (showStop && !canSendMessage ? null : (
      <PromptBarSendButton
        ariaLabel={
          willQueueFollowUp
            ? 'Queue follow-up'
            : generationMode === AgentGenerationMode.IMAGE
              ? 'Generate image'
              : generationMode === AgentGenerationMode.VIDEO
                ? 'Generate video'
                : 'Send message'
        }
        isDisabled={disabled || !canSendMessage || isUploading}
        isLoading={isSendWaiting}
        onClick={onSend}
        tooltip={willQueueFollowUp ? 'Queue follow-up (Enter)' : 'Send (Enter)'}
      />
    ));

  return (
    <PromptBarToolbar
      reference={
        isAgentControlsHidden ? null : (
          <PromptBarReferenceControls
            isAttachmentDisabled={disabled}
            isLibraryDisabled={disabled || !hasEditor}
            onAddFiles={onAddFiles}
            onAttach={onAccountNeeded}
            onOpenLibrary={onAccountNeeded ?? onInsertReference}
          />
        )
      }
      trailing={
        <>
          {isAgentControlsHidden || pendingInputAction ? null : modelChoices}
          <PromptBarSubmitSlot
            isDisabled={disabled}
            isEmpty={isEmptyComposer && !pendingInputAction}
            isListening={isListening}
            isTranscribing={isTranscribing}
            isVoiceAvailable={canUseVoiceInput}
            onStartListening={onStartListening}
            onStop={
              onStop
                ? () => {
                    void onStop();
                  }
                : undefined
            }
            onStopListening={onStopListening}
            send={send}
            showStop={showStop}
            stopLabel="Stop agent"
          />
        </>
      }
    />
  );
}

export const AgentChatInputToolbar = memo(AgentChatInputToolbarInner);
