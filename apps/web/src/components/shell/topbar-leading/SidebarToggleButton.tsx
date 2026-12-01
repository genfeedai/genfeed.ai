'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';

type SidebarToggleButtonProps = {
  className?: string;
  isCollapsed: boolean;
  onToggle: () => void;
};

/** Opens and closes the module menu. It sits at the start of the top bar. */
export default function SidebarToggleButton({
  className,
  isCollapsed,
  onToggle,
}: SidebarToggleButtonProps) {
  const translate = useTranslations('common.sidebar');
  const label = isCollapsed ? translate('expand') : translate('collapse');
  const Icon = isCollapsed ? PanelLeftOpen : PanelLeftClose;

  return (
    <Button
      ariaLabel={label}
      aria-expanded={!isCollapsed}
      className={cn('size-8 shrink-0', SHELL_CHROME_FOCUS_CLASS, className)}
      data-testid="topbar-sidebar-toggle"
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
