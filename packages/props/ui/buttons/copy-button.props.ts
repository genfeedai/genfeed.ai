import type { ButtonSize, ButtonVariant } from '@genfeedai/contracts';

export interface CopyButtonProps {
  /** What lands on the clipboard. A function is read at click time, for text that is costly to build. */
  value: string | (() => string);
  /**
   * Accessible name and tooltip before the copy, such as "Copy install command".
   * With `showLabel` it is the button's visible text.
   */
  label: string;
  /** Accessible name, tooltip and visible text after a successful copy. */
  copiedLabel?: string;
  /** Accessible name before the copy, when `label` alone does not say what is copied. */
  ariaLabel?: string;
  /** Shows `label` as text beside the icon, for a copy that needs to be spelled out. */
  showLabel?: boolean;
  isDisabled?: boolean;
  /** The caller already shows the outcome (an inline message): no toast. */
  isSilent?: boolean;
  /** Replaces the "Copied to clipboard" toast. */
  successMessage?: string;
  /** Replaces the "Copy to clipboard failed" toast. */
  errorMessage?: string;
  withWrapper?: boolean;
  'data-testid'?: string;
  className?: string;
  size?: ButtonSize;
  tooltipPosition?: 'top' | 'bottom' | 'left' | 'right';
  variant?: ButtonVariant;
  /** Runs after the text reached the clipboard. */
  onCopied?: () => void;
  /** Runs when the clipboard write failed. */
  onCopyFailed?: () => void;
}
