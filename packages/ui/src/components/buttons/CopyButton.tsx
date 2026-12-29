'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { ClipboardService } from '@genfeedai/services/core/clipboard.service';
import type { CopyButtonProps } from '@props/ui/buttons/copy-button.props';
import { Button } from '@ui/primitives/button';
import { Check, Copy } from 'lucide-react';
import { useRef, useState } from 'react';

const COPIED_RESET_MS = 2000;

/**
 * The one copy-to-clipboard control: a button that writes through
 * `ClipboardService` (Clipboard API, `execCommand` fallback, toast) and shows
 * a check for two seconds after a successful copy. Icon-only unless
 * `showLabel` is set. The click does not reach a clickable row or node around
 * it.
 */
export function CopyButton({
  value,
  label,
  copiedLabel = 'Copied',
  ariaLabel,
  showLabel = false,
  isDisabled,
  isSilent,
  successMessage,
  errorMessage,
  withWrapper,
  'data-testid': testId,
  className,
  size = showLabel ? ButtonSize.DEFAULT : ButtonSize.ICON,
  tooltipPosition,
  variant = ButtonVariant.GHOST,
  onCopied,
  onCopyFailed,
}: CopyButtonProps) {
  const [isCopied, setIsCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  async function handleCopy(event: React.MouseEvent): Promise<void> {
    event.stopPropagation();
    const text = typeof value === 'function' ? value() : value;
    const clipboard = ClipboardService.getInstance();
    const didCopy =
      isSilent || successMessage || errorMessage
        ? await clipboard.copyToClipboard(text, {
            errorMessage,
            isSilent,
            successMessage,
          })
        : await clipboard.copyToClipboard(text);

    clearTimeout(resetTimer.current);
    setIsCopied(didCopy);

    if (!didCopy) {
      onCopyFailed?.();
      return;
    }

    resetTimer.current = setTimeout(() => setIsCopied(false), COPIED_RESET_MS);
    onCopied?.();
  }

  const name = isCopied ? copiedLabel : label;
  const accessibleName = isCopied ? copiedLabel : (ariaLabel ?? label);
  const iconClass = size === ButtonSize.XS ? 'size-3.5' : 'size-4';
  // The icons swap inside an element of their own. Beside the label, React would
  // insert the new one before a text node that browser translation has moved,
  // which throws and takes the page down.
  const icon = (
    <span aria-hidden="true" className="contents">
      {isCopied ? (
        <Check className={`${iconClass} text-success`} />
      ) : (
        <Copy className={iconClass} />
      )}
    </span>
  );
  // Visible text already names the button; an icon needs a name and a tooltip.
  const content = showLabel
    ? {
        'aria-label': ariaLabel ? accessibleName : undefined,
        icon,
        label: name,
      }
    : {
        'aria-label': accessibleName,
        children: icon,
        tooltip: name,
        tooltipPosition,
      };

  return (
    <Button
      {...content}
      className={className}
      data-testid={testId}
      isDisabled={isDisabled}
      onClick={handleCopy}
      size={size}
      type="button"
      variant={variant}
      withWrapper={withWrapper}
    />
  );
}
