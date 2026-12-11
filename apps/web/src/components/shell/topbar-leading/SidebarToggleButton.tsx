'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import {
  SHELL_CHROME_FOCUS_CLASS,
  TOPBAR_ICON_BUTTON_CLASS,
} from '@ui-constants/shell-chrome.constant';
import {
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
} from 'lucide-react';
import { useTranslations } from 'next-intl';

type SidebarToggleButtonProps = {
  className?: string;
  /** Names the control when the page toggles a panel instead of the menu. */
  labels?: { collapse: string; expand: string };
  isCollapsed: boolean;
  onToggle: () => void;
  /** The edge the toggled panel sits on. The module menu is on the left. */
  side?: 'left' | 'right';
  testId?: string;
};

/**
 * Opens and closes the module menu, or a panel the page registered. It sits
 * at the start of the top bar.
 */
export default function SidebarToggleButton({
  className,
  isCollapsed,
  labels,
  onToggle,
  side = 'left',
  testId = 'topbar-sidebar-toggle',
}: SidebarToggleButtonProps) {
  const translate = useTranslations('common.sidebar');
  const label = isCollapsed
    ? (labels?.expand ?? translate('expand'))
    : (labels?.collapse ?? translate('collapse'));
  const Icon =
    side === 'right'
      ? isCollapsed
        ? PanelRightOpen
        : PanelRightClose
      : isCollapsed
        ? PanelLeftOpen
        : PanelLeftClose;

  return (
    <Button
      ariaLabel={label}
      aria-expanded={!isCollapsed}
      className={cn(
        TOPBAR_ICON_BUTTON_CLASS,
        SHELL_CHROME_FOCUS_CLASS,
        className,
      )}
      data-testid={testId}
      onClick={onToggle}
      size={ButtonSize.ICON}
      tooltip={label}
      variant={ButtonVariant.GHOST}
      withWrapper={false}
    >
      <Icon aria-hidden="true" className="size-4" />
    </Button>
  );
}
