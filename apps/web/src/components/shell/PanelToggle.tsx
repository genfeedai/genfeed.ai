'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import { Button } from '@ui/primitives/button';
import {
  SHELL_CHROME_FOCUS_CLASS,
  TOPBAR_ICON_BUTTON_CLASS,
} from '@ui-constants/shell-chrome.constant';
import type { ReactNode } from 'react';

type PanelToggleProps = {
  readonly ariaControls: string;
  readonly ariaKeyShortcuts?: string;
  /** Overlaid on the icon, e.g. the unread dot. */
  readonly badge?: ReactNode;
  readonly icon: ReactNode;
  readonly isDisabled?: boolean;
  readonly isPressed: boolean;
  readonly label: string;
  readonly onToggle: () => void;
  readonly testId: string;
};

/**
 * One topbar control per side-panel view. It discloses the panel (`aria-expanded`)
 * and shows the view open; it is not a choice group.
 */
export default function PanelToggle({
  ariaControls,
  ariaKeyShortcuts,
  badge,
  icon,
  isDisabled = false,
  isPressed,
  label,
  onToggle,
  testId,
}: PanelToggleProps) {
  return (
    // ui-guard-allow:selection-button -- discloses a panel (aria-expanded) and shows it open; not a choice group
    <Button
      aria-controls={isDisabled ? undefined : ariaControls}
      aria-expanded={isPressed}
      aria-keyshortcuts={ariaKeyShortcuts}
      ariaLabel={label}
      className={cn(
        'relative',
        TOPBAR_ICON_BUTTON_CLASS,
        SHELL_CHROME_FOCUS_CLASS,
      )}
      data-active={isPressed ? 'true' : 'false'}
      data-testid={testId}
      isDisabled={isDisabled}
      onClick={onToggle}
      size={ButtonSize.ICON}
      tooltip={label}
      type="button"
      variant={isPressed ? ButtonVariant.SECONDARY : ButtonVariant.GHOST}
      withWrapper={isDisabled}
      wrapperClassName="cursor-default"
    >
      {icon}
      {badge}
    </Button>
  );
}
