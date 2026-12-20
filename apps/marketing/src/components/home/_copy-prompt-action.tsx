'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { HomeCopyPromptActionProps } from '@props/website/home-copy-prompt-action.props';
import { CopyButton } from '@ui/buttons/CopyButton';

/**
 * The hero's second action, for someone who already works in an agent: it copies
 * the prompt that connects Genfeed and starts there. Only a copy that reached
 * the clipboard is counted.
 *
 * The prompt and labels arrive as strings from the server page, for the same
 * reason as `HomeStartAction`.
 */
export default function HomeCopyPromptAction({
  copy,
  prompt,
  trackingName,
}: HomeCopyPromptActionProps): React.ReactElement {
  return (
    <CopyButton
      copiedLabel={copy.copied}
      errorMessage={copy.errorMessage}
      label={copy.label}
      onCopied={() =>
        window.dispatchEvent(
          new CustomEvent('genfeed:marketing:button-click', {
            detail: {
              trackingData: { action: 'connect_agent_copy_prompt' },
              trackingName,
            },
          }),
        )
      }
      showLabel
      size={ButtonSize.PUBLIC}
      successMessage={copy.successMessage}
      value={prompt}
      variant={ButtonVariant.SECONDARY}
      withWrapper={false}
    />
  );
}
