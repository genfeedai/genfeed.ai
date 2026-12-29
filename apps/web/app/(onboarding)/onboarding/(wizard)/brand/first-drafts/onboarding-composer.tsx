'use client';

import { AgentInputRequestOverlay } from '@genfeedai/agent/components/AgentInputRequestOverlay';
import { AGENT_CONVERSATION_COMPOSER_FOOTER_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import PromptBarComposer from '@ui/prompt-bars/components/shell/PromptBarComposer';
import PromptBarSendButton from '@ui/prompt-bars/components/toolbar/PromptBarSendButton';
import PromptBarToolbar from '@ui/prompt-bars/components/toolbar/PromptBarToolbar';
import type { OnboardingComposerProps } from '@/features/onboarding/props/first-drafts.props';

/**
 * Docked bottom prompt bar for the one-thread-focus onboarding conversation.
 * Reuses the real `AgentInputRequestOverlay` (composer-docked drawer with 1-9
 * shortcuts) tucked behind `PromptBarComposer`, `PromptBarToolbar`, and
 * `PromptBarSendButton`.
 */
export default function OnboardingComposer({
  allowEmptySubmit = false,
  ariaLabel,
  inputRequest,
  isBusy,
  isInline = false,
  isSubmitDisabled = false,
  maxLength,
  onChange,
  onOptionSubmit,
  onSubmit,
  placeholder,
  submitLabel,
  submitTestId,
  value,
}: OnboardingComposerProps) {
  const isOverLimit = maxLength !== undefined && value.length > maxLength;
  const canSubmit =
    !isBusy &&
    !isSubmitDisabled &&
    !isOverLimit &&
    (allowEmptySubmit || value.trim().length > 0);

  const triggerSubmit = () => {
    if (!canSubmit) return;
    onSubmit(value.trim());
  };

  return (
    <div
      className={cn(
        'w-full shrink-0',
        !isInline && AGENT_CONVERSATION_COMPOSER_FOOTER_CLASS,
      )}
    >
      {inputRequest && onOptionSubmit ? (
        <AgentInputRequestOverlay
          isSubmitting={isBusy}
          onSubmit={onOptionSubmit}
          request={inputRequest}
          variant="composer"
        />
      ) : null}

      <PromptBarComposer
        className="relative z-10"
        data-testid="onboarding-composer"
      >
        <textarea
          aria-label={ariaLabel}
          className="min-h-6 max-h-28 w-full resize-none bg-transparent text-sm leading-5 text-foreground outline-none placeholder:text-gray-800 disabled:opacity-50"
          disabled={isBusy}
          maxLength={maxLength}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              triggerSubmit();
            }
          }}
          placeholder={placeholder}
          rows={1}
          value={value}
        />

        <PromptBarToolbar
          trailing={
            <div className="flex items-center gap-2">
              {maxLength !== undefined ? (
                <span className="text-xs tabular-nums text-muted-foreground">
                  {value.length}/{maxLength}
                </span>
              ) : null}
              <PromptBarSendButton
                ariaLabel={submitLabel}
                isDisabled={!canSubmit}
                isLoading={isBusy}
                onClick={triggerSubmit}
                testId={submitTestId}
                tooltip={submitLabel}
              />
            </div>
          }
        />
      </PromptBarComposer>
    </div>
  );
}
